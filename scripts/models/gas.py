import sys,json; from stars import *; import concurrent.futures as cf
def destar2(im,big=0,maxr=10,grow=.55,thr=16,sat=None,rounds=2,known=()):
    """remove point-like stars; larger ones only when bright, round and nearly white"""
    im=im.astype(np.float32); out=[]
    H=im.shape[0]
    for (x,y,r) in known: # hand-listed brilliant stars: x,y as fractions, r in px at this size
        m=np.zeros(im.shape[:2],np.uint8); cx,cy=int(x*H),int(y*H); c=im[cy,cx]; cv2.circle(m,(cx,cy),int(r*H),1,-1); im=fill(im,m>0); out.append((cx,cy,255,r*H,*np.maximum(c,200)))
    for rd in range(rounds):
      for R in [s for s in (2,4,7,11,17,26) if s<=maxr]:
        g=im.max(2)*.5+im.mean(2)*.5; s=max(.5,R/7)
        k=cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(2*R+1,2*R+1)); G=cv2.GaussianBlur(g,(0,0),s); top=G-cv2.morphologyEx(G,cv2.MORPH_OPEN,k)
        th=thr*(1+max(0,R-4)/5)
        n,lab,st,cen=cv2.connectedComponentsWithStats((top>th).astype(np.uint8),connectivity=8)
        x,y,w,h,ar=st.T; mx=np.maximum(w,h); el=mx/np.maximum(1,np.minimum(w,h)); fr=ar/(w*h); pk=np.zeros(n); np.maximum.at(pk,lab.ravel(),top.ravel())
        lim=1.9 if R<=4 else 1.45
        ok=(ar>=2)&(mx<=2.3*R)&((el<lim)|(ar<6))&(fr>(.45 if R<=4 else .62))&(pk>th*(1.3 if R<=4 else 1.8)); ok[0]=False
        col=np.zeros((n,3)); [np.maximum.at(col[:,c],lab.ravel(),im[...,c].ravel()) for c in range(3)]
        if sat is not None: ok&=(1-col.min(1)/np.maximum(col.max(1),1))<sat
        if R>4: ok&=(col.max(1)>225)&((1-col.min(1)/np.maximum(col.max(1),1))<.5)
        if not ok.any(): continue
        for i in np.flatnonzero(ok): out.append((cen[i][0],cen[i][1],pk[i],np.sqrt(ar[i]),*col[i]))
        e=max(1,int(round(R*grow))); m=cv2.dilate(ok[lab].astype(np.uint8),cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(2*e+1,2*e+1)))>0
        im=fill(im,m)
    return im,out
def c6888(n):
    """published mirror-reversed: mapped from three shared stars, then refined against the survey"""
    from align import hp
    im=cv2.imread(B+SRC['NGC 6888']['file'])[:,:,::-1]; q=640/738
    P=np.float32([(1145-772,365),(917-772,300),(1105-772,205)])*q; Q=np.float32([(433,425),(407,330),(368,408)])/.09
    M=cv2.getAffineTransform(P,Q); r=hp(cv2.imread(B+'dss/ref6888b.jpg')[:,:,::-1])
    bl=cv2.GaussianBlur(im,(0,0),1.1); W=np.eye(2,3,dtype=np.float32)
    for g in (9,3): cc,W=cv2.findTransformECC(r,hp(cv2.warpAffine(bl,M,(640,640),flags=cv2.INTER_LINEAR|cv2.WARP_INVERSE_MAP)),W,cv2.MOTION_AFFINE,(3,80,1e-6),None,g)
    M3=np.vstack([M,[0,0,1]])@np.vstack([W,[0,0,1]])@np.diag([640/n,640/n,1.]); print('6888 match',round(cc,3),'scale',np.sqrt(abs(np.linalg.det(M3[:2,:2])))*n/24/(im.shape[1]/60.73))
    return cv2.warpAffine(im,M3[:2],(n,n),flags=cv2.INTER_LINEAR|cv2.WARP_INVERSE_MAP)
G={ # n, options
 'M42':dict(maxr=7,thr=30,bg=2,fade=(.86,1.0)),
 'M1':dict(maxr=4,thr=46,bg=6,ell=(3.9,3.0,125)),
 'NGC 2246':dict(maxr=7,thr=24,bg=1,fade=(.72,.98)),
 'NGC 6992':dict(src='LOOP',maxr=7,sat=.6,bg=55,thr=9,rounds=3,specks=900,fade=(.8,1)),
 'NGC 6960':dict(known=[(.493,.530,.034)],src='LOOP',maxr=17,sat=.6,bg=55,thr=9,rounds=3,specks=900,fade=(.8,1)),
 'NGC 6979':dict(src='LOOP',maxr=7,sat=.6,bg=55,thr=9,rounds=3,specks=900,fade=(.8,1)),
 'NGC 6888':dict(known=[(.501,.499,.016),(.194,.408,.011),(.447,.281,.013)],maxr=17,bg=50,thr=9,rounds=3,specks=1500,ell=(9.6,6.6,38)),
 'NGC 7023':dict(maxr=11,bg=20,thr=14,fade=(.6,.95)),
 'M45':dict(mode='blue',kg=1.55,grow=1.25,maxr=26,bg=20,thr=9,rounds=3,known=[(.404,.506,.05),(.736,.276,.045),(.63,.65,.042),(.929,.503,.045),(.86,.19,.036),(.714,.118,.034),(.686,.143,.03),(.941,.351,.034),(.761,.317,.022)],fade=(.8,1)),
 'M78':dict(maxr=17,bg=26,thr=16,fade=(.75,.98)),
 'NGC 7293':dict(maxr=26,bg=22,thr=14,fade=(.8,1)),
 'M27':dict(halo=95,maxr=17,bg=48,flat=1,specks=2500,lev=20,thr=9,rounds=4,grow=.8,fade=(.7,.98)),
 'NGC 2392':dict(maxr=0,bg=8),
 'NGC 7000':dict(mode='h',src='dss-n7000',k=.8,maxr=7,thr=9,bg=22,tint=(1,.30,.30),fade=(.78,1)),
 'IC 443':dict(mode='red',maxr=11,thr=9,bg=40,specks=1500,tint=(1,.36,.22),fade=(.75,.95)),
 'IC 1805':dict(mode='h',k=.75,maxr=7,thr=9,bg=18,tint=(1,.30,.30),fade=(.8,1)),
 'NGC 2024':dict(mode='h',src='dss-flame',k=.8,maxr=11,thr=10,bg=16,tint=(1,.36,.26),fade=(.8,1),dark=[(.615,.333,.066),(.455,.592,.035)]),
}
def gas(t,n=1400):
    o=dict(G[t]); src=o.get('src'); im=c6888(n) if t=='NGC 6888' else cuta(t,n,src=src) if (src or USE.get(t,t)) not in DSS else cut(t,n,src=src)
    valid=cv2.erode((im.max(2)>1).astype(np.uint8),np.ones((3,3))); valid=cv2.morphologyEx(valid,cv2.MORPH_CLOSE,np.ones((25,25))); valid=cv2.copyMakeBorder(valid,1,1,1,1,cv2.BORDER_CONSTANT,value=0); dist=cv2.distanceTransform(valid,cv2.DIST_L2,5)[1:-1,1:-1]
    raw=im
    kn=o.get('known',())
    if o.get('mode') in('h','red'):
        cl,st=destar2(im,maxr=o['maxr'],thr=o['thr'],known=kn)
        L=np.clip(cl[...,0]-(o.get('k',0) if o['mode']=='h' else 0)*cl[...,2],0,255); L=cv2.GaussianBlur(L,(0,0),.7)
        b=np.percentile(L[dist>30],o['bg']); L=np.clip(L-b,0,None); L/=np.percentile(L[dist>30],99.7); L=np.clip(L,0,1.15)
        c=np.array(o['tint'],np.float32); out=255*np.clip(L[...,None]*(c+(1-c)*np.clip(L-.55,0,1)[...,None]*.8),0,1)
    else:
        cl,st=destar2(im,maxr=o['maxr'],thr=o['thr'],sat=o.get('sat'),known=[(x,y,r*o.get('kg',1)) for x,y,r in kn],rounds=o.get('rounds',2),grow=o.get('grow',.55)) if o['maxr'] else (im.astype(np.float32),[])
        b=np.percentile(cl[dist>30],o['bg'],axis=0); out=np.clip(cl-(b*.6+b.min()*.4),0,None)*255/(255-b.mean()); out*=min(1.6,245/np.percentile(out.max(2),99.8))
    if o.get('mode')=='blue': # Pleiades: starlight scattered by dust is bluer than the stars, whose glare is grey
        h=np.zeros((n,n),np.uint8)
        for x,y,rr in kn: cv2.circle(h,(int(x*n),int(y*n)),int(rr*n*1.25),1,-1)
        e=im.astype(np.float32); L=np.clip(e[...,2]-.93*e[...,0],0,None); L=cv2.morphologyEx(L,cv2.MORPH_OPEN,np.ones((5,5))); L=cv2.medianBlur(np.clip(L,0,255).astype(np.uint8),9).astype(np.float32)
        dk=cv2.morphologyEx(L,cv2.MORPH_CLOSE,cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(71,71)))-cv2.GaussianBlur(L,(0,0),1.5); h=h|cv2.dilate((dk>np.maximum(9,L*.45)).astype(np.uint8),np.ones((13,13))); ok=(1-cv2.dilate(h,np.ones((5,5)))).astype(np.float32); num=np.zeros_like(L); den=np.zeros_like(L)+1e-6
        for sg in (8,16,32,64): w=1/sg**2.5; num+=w*cv2.GaussianBlur(L*ok,(0,0),sg); den+=w*cv2.GaussianBlur(ok,(0,0),sg)
        a_=cv2.GaussianBlur(h.astype(np.float32),(0,0),7); L=L*(1-a_)+num/den*a_*1.12; L=cv2.GaussianBlur(L,(0,0),1.6); L=np.clip(L+1.5*(L-cv2.GaussianBlur(L,(0,0),26)),0,None)
        L=np.clip(L-np.percentile(L[dist>30],o['bg']),0,None); L/=np.percentile(L[dist>30],99.6); L=np.clip(L,0,1); out=255*L[...,None]*(np.array([.16,.44,1.])*(1-L[...,None]*.4)+L[...,None]*.4*np.array([.6,.82,1.]))
    if o.get('flat'): # bring out structure that the display stretch washed out
        lm=out.max(2); big=cv2.GaussianBlur(lm,(0,0),n*.05); d=lm-cv2.GaussianBlur(lm,(0,0),n*.012); q=np.clip((big*.62+(lm-big)*1.1+d*1.3)/np.maximum(lm,1),0,1.4); m_=out.mean(2,keepdims=True); out=np.clip(m_+(out-m_)*1.7,0,255)*q[...,None]
    if o.get('halo'): # faint outskirts: an opening removes what is left of the dense star field
        hb=np.clip((cv2.GaussianBlur(cv2.medianBlur(np.clip(cl,0,255).astype(np.uint8),21).min(2).astype(np.float32),(0,0),10)-o['halo'])/25,0,1)[...,None]
        op=cv2.GaussianBlur(cv2.morphologyEx(out.astype(np.float32),cv2.MORPH_OPEN,cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(17,17))),(0,0),2.5); out=out*hb+op*1.15*(1-hb)
    if o.get('specks'): # drop isolated leftovers of stars
        g_=cv2.GaussianBlur(out.max(2).astype(np.float32),(0,0),1.5); c_,lab,st_,_x=cv2.connectedComponentsWithStats((g_>o.get('lev',12)).astype(np.uint8),connectivity=8); kp=st_[:,4]>o['specks']; kp[0]=False
        kf=cv2.GaussianBlur(cv2.dilate(kp[lab].astype(np.uint8),np.ones((9,9))).astype(np.float32),(0,0),4); out=out*kf[...,None]
    Y,X=np.mgrid[0:n,0:n]; r=np.hypot(X-n/2,Y-n/2)/(n/2)
    f=np.clip(dist/(n*.06),0,1); f=f*f*(3-2*f)
    for (x,y,rr) in o.get('dark',()): d=np.hypot(X/n-x,Y/n-y)/rr; q=np.clip((d-.75)/.5,0,1); f=f*q*q*(3-2*q)
    if o.get('ell'):
        A,Bm,pa=o['ell']; k=T[t][2]/n; w=(X-n/2)*k; nn=(n/2-Y)*k; p=np.radians(pa); e=np.hypot((-w*np.sin(p)+nn*np.cos(p))/A,(w*np.cos(p)+nn*np.sin(p))/Bm); q=np.clip((1.22-e)/.2,0,1); f=f*q*q*(3-2*q)
    if o.get('fade'): a,z=o['fade']; q=np.clip((z-r)/(z-a),0,1); f=f*q*q*(3-2*q)
    return raw,np.clip(out*f[...,None],0,255).astype(np.uint8),st
if __name__=='__main__':
    ts=[t for t in G if not sys.argv[2:] or t in sys.argv[2:]]
    ts=ts[int(sys.argv[1])::3] if sys.argv[1]!='-' else ts
    for t in ts:
        a,b,s=gas(t); cv2.imwrite(f'out/{t.replace(" ","")}.png',b[:,:,::-1]); cv2.imwrite(f'out/raw-{t.replace(" ","")}.jpg',cv2.resize(a,(700,700),interpolation=cv2.INTER_AREA)[:,:,::-1]); json.dump([[float(v) for v in q] for q in s],open(f'out/{t.replace(" ","")}.stars.json','w')); print(t,len(s),flush=True)
