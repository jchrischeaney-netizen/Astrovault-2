import json,re,numpy as np,cv2,os
SRC={d['id']:d for d in json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'sources.json')))}
B=os.path.join(os.path.dirname(os.path.abspath(__file__)),'')
def sx(s,h=False):
    n=[float(x) for x in re.findall(r'[\d.]+',s)]; v=n[0]+n[1]/60+(n[2] if len(n)>2 else 0)/3600
    return (-v if s.strip().startswith('-') else v)*(15 if h else 1)
# target centre (ra,dec deg) and span in arcmin
T={'M42':(83.8186,-5.3897,30),'M1':(83.6331,22.0145,8),'NGC 2246':(97.98,4.95,90),'NGC 6992':(313.9,31.45,95),'NGC 6960':(311.4,30.75,85),'NGC 6979':(312.6,31.55,70),'IC 443':(94.3,22.6,58),'NGC 7000':(314.0,44.3,190),'NGC 6888':(303.03,38.355,24),'NGC 7023':(315.4,68.17,22),'M45':(56.75,24.12,68),'M78':(86.69,0.08,33),'NGC 2024':(85.35,-2.15,78),'NGC 7293':(337.411,-20.837,25),'M27':(299.9016,22.7212,14),'NGC 2392':(112.2949,20.9118,1.2),'IC 1805':(38.2,61.47,155),
'M31':(10.6847,41.269,200),'M33':(23.4621,30.6602,70),'M81':(148.8882,69.0653,26),'M64':(194.1821,21.6827,13),'M51':(202.4696,47.1952,14),'M106':(184.7396,47.3040,24),'M100':(185.7288,15.8223,10),'M104':(189.9976,-11.6231,11),'NGC 3628':(170.0709,13.5895,18),'NGC 5907':(228.9740,56.3288,15),'NGC 891':(35.6392,42.3491,16),'NGC 7331':(339.2671,34.4159,13)}
USE={'NGC 6992':'LOOP','NGC 6960':'LOOP','NGC 6979':'LOOP','IC 443':'dss-ic443','IC 1805':'dss-ic1805'}
DSS={'dss-ic443':(94.3,22.6,60),'dss-ic1805':(38.2,61.47,162),'dss-flame':(85.35,-2.2,96),'dss-n7000':(314.0,44.3,204),'dss-m31':(10.6847,41.269,216)}
def off(ra0,d0,ra,d):
    r=np.radians; a=r(ra-ra0); d0=r(d0); d=r(d); c=np.sin(d0)*np.sin(d)+np.cos(d0)*np.cos(d)*np.cos(a)
    return -np.degrees(np.cos(d)*np.sin(a)/c)*60, np.degrees((np.cos(d0)*np.sin(d)-np.sin(d0)*np.cos(d)*np.cos(a))/c)*60
def cut(tid,n,src=None,center=None,span=None):
    src=src or USE.get(tid,tid); ra,dec,sp=T[tid]; 
    if center: ra,dec=center
    sp=span or sp
    im=cv2.imread(B+(f'raw/{src}.jpg' if src in DSS else SRC[src]['file']),cv2.IMREAD_COLOR)[:,:,::-1]
    if src in DSS: r0,d0,f=DSS[src]; th=0; ppm=im.shape[1]/f
    else:
        s=SRC[src]; r0,d0=sx(s['ra'],True),sx(s['dec']); o=re.search(r'([\d.]+)° (\w+)',s['orient']); th=np.radians(float(o[1])*(1 if o[2]=='left' else -1)); ppm=im.shape[1]/float(s['fov'].split(' x ')[0])
    dx,dy=off(r0,d0,ra,dec)  # target centre relative to image centre: west,north
    k=sp/n; f=k*ppm
    if f>1.6: im=cv2.GaussianBlur(im,(0,0),f*0.42)
    W=np.array([np.cos(th),-np.sin(th)])*ppm; N=np.array([-np.sin(th),-np.cos(th)])*ppm
    c=np.array([im.shape[1]/2,im.shape[0]/2])+dx*W+dy*N
    A=np.column_stack([W*k,-N*k]); t=c-A@np.array([n/2,n/2])
    M=np.column_stack([A,t]).astype(np.float64)
    return cv2.warpAffine(im,M,(n,n),flags=cv2.INTER_LINEAR|cv2.WARP_INVERSE_MAP,borderValue=(0,0,0))
