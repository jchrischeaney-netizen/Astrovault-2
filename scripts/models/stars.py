import numpy as np,cv2,json
from reg import *
AL=json.load(open(B+'align.json'))
def cuta(t,n,src=None,span=None,center=None):
    """north-up cut of target t (centre/span from T), using the survey-locked position of image src"""
    src=src or USE.get(t,t); ra,dec,sp=T[t]; sp=span or sp
    if center: ra,dec=center
    if src in DSS: return cut(t,n,src=src,span=sp,center=center)
    if AL[src].get('flip'): SRC[src]['orient']='North is 90.2° left'
    a=AL[src]; ra0,dec0=TS[src]; dx,dy=off(ra0,dec0,ra,dec); W=np.array(a['W']); k=a['span']/a['n']; k2=sp/n
    # our pixel -> reference-frame pixel -> (affine) -> source cut pixel (offset by dx,dy arcmin)
    S=SRC[src]; im=cv2.imread(B+S['file'])[:,:,::-1]
    o=re.search(r'([\d.]+)° (\w+)',S['orient']); th=np.radians(float(o[1])*(1 if o[2]=='left' else -1)); ppm=im.shape[1]/float(S['fov'].split(' x ')[0])
    r0,d0=sx(S['ra'],True),sx(S['dec']); ox,oy=off(r0,d0,ra0,dec0)
    def f(X,Y):
        w=(X-n/2)*k2+dx; nn=-(Y-n/2)*k2+dy
        p=np.array([w/k+a['n']/2,-nn/k+a['n']/2,1]); q=W@p
        w=(q[0]-a['n']/2)*k+a['dx']+ox; nn=-(q[1]-a['n']/2)*k+a['dy']+oy
        return np.array([im.shape[1]/2,im.shape[0]/2])+ppm*(w*np.array([np.cos(th),-np.sin(th)])+nn*np.array([-np.sin(th),-np.cos(th)]))
    c,ex,ey=f(0,0),f(1,0),f(0,1); M=np.column_stack([ex-c,ey-c,c]); s=k2*ppm
    if s>1.6: im=cv2.GaussianBlur(im,(0,0),s*.42)
    return cv2.warpAffine(im,M,(n,n),flags=cv2.INTER_LINEAR|cv2.WARP_INVERSE_MAP)
TS={k:v[:2] for k,v in T.items()}; TS['LOOP']=(312.75,30.67); TS['HORSE']=(85.3,-2.35)
def fill(im,mask):
    """smoothly fill masked pixels from their surroundings (push-pull pyramid)"""
    a=im.astype(np.float32); w=(~mask).astype(np.float32); A=[a*w[...,None]]; Wt=[w]
    while min(Wt[-1].shape)>4: A.append(cv2.pyrDown(A[-1])); Wt.append(cv2.pyrDown(Wt[-1]))
    r=A[-1]/np.maximum(Wt[-1],1e-3)[...,None]
    for i in range(len(A)-2,-1,-1):
        h,wd=Wt[i].shape; up=cv2.resize(r,(wd,h),interpolation=cv2.INTER_LINEAR); q=np.clip(Wt[i]*1.0,0,1)[...,None]
        r=A[i]/np.maximum(Wt[i],1e-3)[...,None]*q+up*(1-q)
    m=cv2.GaussianBlur(mask.astype(np.float32),(0,0),1.0)[...,None]; m=np.where(mask[...,None],1,m)
    return a*(1-m)+r*m
def destar(im,scales=(3,6,12,24),thr=16,maxelong=1.9,grow=1.6,sat=None,rounds=2):
    im=im.astype(np.float32); stars=[]
    for rd in range(rounds):
      for R in scales:
        g=im.max(2)*.5+im.mean(2)*.5
        k=cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(2*R+1,2*R+1))
        op=cv2.morphologyEx(cv2.GaussianBlur(g,(0,0),max(.6,R/8)),cv2.MORPH_OPEN,k); top=g-op
        th=thr*(1 if rd==0 else .75)*(1+R/40)
        n,lab,st,cen=cv2.connectedComponentsWithStats((top>th).astype(np.uint8),connectivity=8)
        x,y,w,h,ar=st.T; el=np.maximum(w,h)/np.maximum(1,np.minimum(w,h)); fillr=ar/(w*h)
        pk=np.zeros(n); np.maximum.at(pk,lab.ravel(),top.ravel())
        ok=(ar>=2)&(np.maximum(w,h)<=2.4*R)&((el<maxelong)|(ar<7))&(fillr>.45)&(pk>th*1.35); ok[0]=False
        if sat is not None: # real stars are less colourful than the gas
            mx=np.zeros((n,3)); 
            for c in range(3): np.maximum.at(mx[:,c],lab.ravel(),im[...,c].ravel())
            ok&=(1-mx.min(1)/np.maximum(mx.max(1),1))<sat
        if not ok.any(): continue
        m=ok[lab]; 
        for i in np.flatnonzero(ok): 
            c=im[int(cen[i][1]),int(cen[i][0])]; stars.append((cen[i][0],cen[i][1],pk[i],np.sqrt(ar[i]),*c))
        e=max(1,int(round(R*.32*grow))); m=cv2.dilate(m.astype(np.uint8),cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(2*e+1,2*e+1)))>0
        im=fill(im,m)
    return im,stars
