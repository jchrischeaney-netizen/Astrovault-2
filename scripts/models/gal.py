import sys,json; from stars import *; from gas import destar2
D={'M31':(95,77,38,308,.045),'M33':(33,56,23,293,.02),'M81':(12.5,59,157,67,.075),'M64':(5,60,115,25,.075),'M51':(5.4,22,173,263,.045),'M106':(9,68,150,240,.05),'M100':(3.7,30,153,243,.045),'NGC 7331':(5.2,76,168,258,.06),
 'M104':(4.3,84,90,180,.13),'NGC 3628':(7,87,104,14,.07),'NGC 5907':(6.2,86.5,155,65,.035),'NGC 891':(6.6,89,22,292,.06)}
C={'M31':(10.6847,41.2688),'M33':(23.4621,30.6602),'M81':(148.8882,69.0653),'M64':(194.1821,21.6827),'M51':(202.4696,47.1952),'M106':(184.7396,47.3040),'M100':(185.7288,15.8223),'NGC 7331':(339.2671,34.4159),'M104':(189.9976,-11.6231),'NGC 3628':(170.0709,13.5895),'NGC 5907':(228.9740,56.3288),'NGC 891':(35.6392,42.3491)}
F=1.25; m=900
def az(a,rr,p,nb=90):
    q=np.minimum((rr*nb/F).astype(int),nb-1); return np.array([np.percentile(a[q==i],p,axis=0) if (q==i).any() else np.zeros(a.shape[2:]) for i in range(nb)]),q
def face(t):
    R,inc,pa,near,rb=D[t]; i,p,s=map(np.radians,(inc,pa,near)); n=1800; span=2*F*R*1.02
    T[t]=(*C[t],span); im=cuta(t,n,src='dss-m31' if t=='M31' else None,span=span); raw=im
    cl,_=destar2(im,maxr=11,thr=16,sat=.42 if t not in('M31','M64') else None); cl=cl.astype(np.float32)
    v,u=np.mgrid[0:m,0:m]; a=(u+.5)/m*2*F-F; q=(v+.5)/m*2*F-F
    M=(-np.sin(p),np.cos(p)); S=(-np.sin(s),np.cos(s)); w=a*M[0]+q*np.cos(i)*S[0]; nn=a*M[1]+q*np.cos(i)*S[1]
    k=R*n/span; f=cv2.remap(cl,(w*k+n/2).astype(np.float32),(n/2-nn*k).astype(np.float32),cv2.INTER_LINEAR)
    rr=np.hypot(a,q); 
    # sky level from outside the disc
    X,Y=np.meshgrid(np.arange(n)-n/2,n/2-np.arange(n)); W=X/k; N=Y/k; A=W*M[0]+N*M[1]; Q=(W*S[0]+N*S[1])/np.cos(i); out=(np.hypot(A,Q)>1.15)&(im.max(2)>1)&(np.hypot(W,N)<F)
    sky=np.median(cl[out],axis=0) if out.sum()>500 else np.zeros(3); f=np.clip(f-sky*1.05,0,None)/255; print(t,'sky',sky.round())
    lin=f**2*max(np.cos(i),.42)**.5  # inclined discs look brighter than they would face-on
    # take the bulge out: it is drawn separately, in 3D
    P,ix=az(lin,rr,45); c=np.arange(90)*F/90; disc=P.copy(); j=(c<rb*3.4); j0=min(89,int(rb*3.4*90/F)+1); disc[j]=P[j0]*np.exp((c[j0]-c[j])[:,None]*1.1); ratio=np.where(j[:,None],np.clip(disc/np.maximum(P,1e-5),0,1),1); ratio=cv2.GaussianBlur(ratio.astype(np.float32),(1,9),0)
    peak=np.maximum(P[:3].mean(0),1e-4); lin=lin*ratio[ix]
    if inc>70: # a steep tilt smears detail across the disc: average it along the rings the disc really has
        for ch in range(3):
            pol=cv2.warpPolar(lin[...,ch].astype(np.float32),(m//2,1440),(m/2,m/2),m/2,cv2.INTER_LINEAR); w=np.vstack([pol]*3)
            sm=cv2.GaussianBlur(w,(1,0),0,sigmaX=.8,sigmaY=62)[1440:2880] if False else cv2.GaussianBlur(w,(0,0),sigmaX=1.0,sigmaY=62)[1440:2880]
            rough=np.clip(pol/np.maximum(cv2.GaussianBlur(w,(0,0),sigmaX=14,sigmaY=30)[1440:2880],1e-4),.55,1.7)
            lin[...,ch]=cv2.warpPolar((sm*(.45+.55*rough)).astype(np.float32),(m,m),(m/2,m/2),m/2,cv2.INTER_LINEAR|cv2.WARP_INVERSE_MAP)
        c0=np.clip(rr/.2,0,1)[...,None]; lin=lin*(.25+.75*c0)
    # dust: places darker and redder than their surroundings
    lin=np.clip(lin,0,None); L=np.sqrt(lin.mean(2)); b=cv2.GaussianBlur(L,(0,0),m*.018); dust=np.clip((b-cv2.GaussianBlur(L,(0,0),1.5))/np.maximum(b,.05)*2.6,0,1)*np.clip(b*5,0,1)
    fade=np.clip((F-rr)/.2,0,1); g=np.sqrt(np.clip(lin,0,1)); g*=min(1.7,.95/np.percentile(g[rr<.9],99.6))
    return raw,g*fade[...,None],dust*fade,peak
def edge(t):
    R,inc,pa,near,rb=D[t]; p=np.radians(pa); n=1400; span=2*F*R; T[t]=(*C[t],span); im=cuta(t,n,span=span); cl,_=destar2(im,maxr=11,thr=16); k=n/span*R
    # brightness and colour along the long axis, both sides averaged, summed over the thickness
    a=np.linspace(-1.2,1.2,481); h=np.linspace(-.12,.12,41); A,H=np.meshgrid(a,h); x=(-A*np.sin(p)+H*np.cos(p))*k+n/2; y=n/2-(A*np.cos(p)+H*np.sin(p))*k
    v=cv2.remap(cl.astype(np.float32),x.astype(np.float32),y.astype(np.float32),cv2.INTER_LINEAR); prof=np.percentile(v,80,axis=0); prof=(prof+prof[::-1])[240:]/510; prof=cv2.GaussianBlur(prof.astype(np.float32),(1,15),0); prof=np.clip(prof-prof[-12:].mean(0),0,None)
    V,U=np.mgrid[0:m,0:m]; X=(U+.5)/m*2*F-F; Y=(V+.5)/m*2*F-F; rr=np.hypot(X,Y); th=np.arctan2(Y,X); rs=np.random.default_rng(len(t)*7+int(R*10))
    def nz(s,ax=None):
        g=rs.random((s,s)).astype(np.float32); return cv2.resize(g,(m,m),interpolation=cv2.INTER_CUBIC)
    fb=sum(nz(s)*w for s,w in((9,.35),(22,.27),(55,.2),(130,.18)))
    warp=(nz(7)-.5)*1.1; pitch=3.4 if t!='M104' else 6.5
    ph=pitch*np.log(rr+.06)*2+warp; arm=(.5+.5*np.cos(2*th-ph))**1.7*.62+(.5+.5*np.cos(4*th-ph*1.6+1.3))**2*.38; lane=(.5+.5*np.cos(2*th-ph+.75))**3
    base=np.stack([np.interp(rr,np.linspace(0,1.2,241),prof[:,c]) for c in range(3)],-1)**2; smooth=np.exp(-rr*3.4)[...,None]*np.array([1.,.82,.6])
    arms=.35 if t=='M104' else 1; clump=np.clip((fb-.28)*2.6,0,1.6); lin=smooth*.6+.62*np.exp(-rr*2.1)[...,None]*np.array([.62,.80,1.08])*((arm*clump*1.5+.07)[...,None]*arms+(1-arms)*np.array([1.45,1.05,.66])*.34)
    hii=np.clip((nz(170)-.86)*9,0,1)*arm*(rr>.18)*np.exp(-rr*1.6)*arms; lin=lin+hii[...,None]*np.array([.75,.2,.3])*.7
    lin*=np.interp(rr,[0,.95,1.12],[1,1,0])[...,None]
    dust=(lane*.8+.28)*np.clip(fb*1.5-.15,0,1)*np.interp(rr,[0,.12,.3,.95,1.08],[.1,.4,1,.9,0])
    if t=='M104': dust=np.exp(-((rr-.86)/.085)**2)*(.75+.5*fb)+.16*lane*(rr<.85)*(rr>.3)
    lin*=1-.45*np.clip(dust,0,1)[...,None]
    return im,np.sqrt(np.clip(lin,0,1)),np.clip(dust,0,1),np.array([1,.8,.58])**1.0
meta={}
for t in list(D)[int(sys.argv[1])::3]:
    raw,g,d,pk=(edge if t in('M104','NGC 3628','NGC 5907','NGC 891') else face)(t)
    o=np.hstack([g,np.dstack([d]*3)]); f=t.replace(' ',''); cv2.imwrite(f'out/face-{f}.png',(np.clip(o,0,1)*255).astype(np.uint8)[:,:,::-1]); cv2.imwrite(f'out/fraw-{f}.jpg',cv2.resize(raw,(500,500),interpolation=cv2.INTER_AREA)[:,:,::-1])
    meta[t]=dict(ra=C[t][0],dec=C[t][1],bulge=[round(float(x),3) for x in np.sqrt(pk/pk.max())]); print(t,meta[t]['bulge'],pk.round(3),flush=True)
json.dump(meta,open(f'gal{sys.argv[1]}.json','w'))
