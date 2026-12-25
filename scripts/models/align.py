import json,sys,os,subprocess,numpy as np,cv2,re,concurrent.futures as cf
import reg; from reg import *
from numpy.fft import rfft2,irfft2
T.update({'LOOP':(312.75,30.67,200),'HORSE':(85.3,-2.35,70)})
n=640
def ref(t):
    p=f'dss/ref-{t.replace(" ","")}.jpg'; ra,dec,s=T[t]
    if not os.path.exists(p): subprocess.run(['curl','-s','-m','50','-o',p,f'https://alasky.cds.unistra.fr/hips-image-services/hips2fits?hips=CDS%2FP%2FDSS2%2Fcolor&width={n}&height={n}&fov={s/60}&projection=TAN&coordsys=icrs&ra={ra}&dec={dec}&format=jpg'])
    return cv2.imread(p)[:,:,::-1]
def hp(im):
    g=np.log1p(im.astype(np.float32).max(2)); v=(im.max(2)>4).astype(np.float32)
    b=cv2.GaussianBlur(g,(0,0),9); d=cv2.GaussianBlur(g,(0,0),1.1)-b
    v=cv2.erode(v,np.ones((9,9))) if v.mean()<.98 else v
    s=np.sqrt(cv2.GaussianBlur(d*d,(0,0),25))+.05
    return np.clip(d/s,-3,3)*v
def one(t):
    r=hp(ref(t)); ra,dec,s=T[t]; m=3 # search canvas is 3x the field
    im=cut(t,n*m,src=t,span=s*m); a=hp(im)
    pad=np.zeros((n*m,n*m),np.float32); pad[:n,:n]=r-r.mean()
    c=irfft2(rfft2(a)*np.conj(rfft2(pad)),(n*m,n*m))
    # normalise by how much of the picture lies under the field
    c[n*2:,:]=-1e9; c[:,n*2:]=-1e9
    y,x=np.unravel_index(c.argmax(),c.shape); pk=c.max(); q=c.copy(); q[max(0,y-9):y+10,max(0,x-9):x+10]=-1e9; ratio=pk/q.max()
    k=s/n; dx,dy=(x-n)*k,-(y-n)*k  # arcmin west,north to add to the cut centre
    # affine refinement
    win=im[y:y+n,x:x+n]; W=np.eye(2,3,dtype=np.float32); cc=0
    try: cc,W=cv2.findTransformECC(r,hp(win),W,cv2.MOTION_AFFINE,(3,60,1e-5),None,5)
    except cv2.error as e: cc=-1
    return t,dict(dx=float(dx),dy=float(dy),ratio=round(float(ratio),2),cc=round(float(cc),3),W=W.tolist(),n=n,span=s)
def main():
    ids=[t for t in T if t in SRC]+['HORSE']; ids=list(dict.fromkeys(ids)); part=int(sys.argv[1]) if len(sys.argv)>1 else None
    if part is not None: ids=ids[part::3]
    out={}
    with cf.ThreadPoolExecutor(2) as ex:
        for t,d in ex.map(one,ids):
            W=np.array(d['W']); print(f"{t:9} shift {d['dx']:7.2f} {d['dy']:7.2f}' peak {d['ratio']} ecc {d['cc']} scale {np.sqrt(abs(np.linalg.det(W[:,:2]))):.4f} rot {np.degrees(np.arctan2(W[1,0],W[0,0])):.2f}"); out[t]=d
    json.dump(out,open(f'align{part}.json','w'))
if __name__=="__main__": main()
