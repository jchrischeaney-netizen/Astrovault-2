"""Builds the image and star files used by the galaxy fly-through (src/assets/galaxy).

  pip install pillow numpy scipy
  python3 scripts/build-galaxy-assets.py <mw-plot images dir> <hygdata_v41.csv>

Sources
 - MW_bg_unannotate.jpg: face-on Milky Way, NASA/JPL-Caltech/R. Hurt (SSC/Caltech).
   Galactic centre at the image centre; the Sun is 1078 px to its right at 5600 px.
 - MW_edgeon_edr3_unannotate.jpg: Gaia EDR3 all-sky colour map, ESA/Gaia/DPAC (CC BY-SA 3.0 IGO)
   (both are bundled in the mw-plot package on PyPI)
 - HYG star database v4.1 (CC BY-SA 4.0), github.com/astronexus/HYG-Database

Writes mw-color.webp (smooth starlight), mw-data.webp (R dust lanes, G star-forming
nebulae, B young stars), mw-stars.bin, gaia-sky.webp and stars3d.bin.
"""
import csv, sys
import numpy as np
from PIL import Image
from scipy import ndimage as nd
Image.MAX_IMAGE_PIXELS=None
src=sys.argv[1].rstrip('/')+'/'; hyg=sys.argv[2]; out_dir='src/assets/galaxy/'
im=Image.open(src+'MW_bg_unannotate.jpg').convert('RGB')
a=np.asarray(im.resize((2800,2800),Image.LANCZOS)).astype(np.float32)/255
lum=a@np.array([.3,.59,.11],np.float32)
N=a.shape[0]; yy,xx=np.mgrid[0:N,0:N]; r=np.hypot(xx-N/2,yy-N/2)/(N/138.7) # kly
# smooth layer: star speckles removed with a median
med=np.stack([nd.median_filter(a[...,c],size=7) for c in range(3)],-1)
blur=np.stack([nd.gaussian_filter(med[...,c],22) for c in range(3)],-1)
blum=blur@np.array([.3,.59,.11],np.float32); mlum=med@np.array([.3,.59,.11],np.float32)
# dust: darker than surroundings and browner than surroundings
brown=(med[...,0]-med[...,2])-(blur[...,0]-blur[...,2])
dark=(blum-mlum)/(blum+.05)
dust=np.clip(brown*5+dark*1.6-.06,0,1)*np.clip(1-(mlum-blum)*8,0,1)
dust=np.clip(nd.gaussian_filter(dust,1.0)*1.3,0,1)
# HII: pink, red well above green and blue at least as strong as green
pink=np.clip((a[...,0]-a[...,1])*2.2,0,1)*np.clip((a[...,2]-a[...,1]*.92)*6,0,1)*np.clip((lum-.3)*4,0,1)
pink=np.clip(nd.gaussian_filter(pink,1.2)*1.6,0,1)
# young stars: speckle density
res=np.clip(lum-mlum-.02,0,1)
young=np.clip(nd.gaussian_filter(res,7)*14,0,1)
Image.fromarray((np.clip(med,0,1)*255).astype(np.uint8)).resize((2048,2048),Image.LANCZOS).save(out_dir+'mw-color.webp',quality=86,method=6)
edge=np.clip((64-r)/6,0,1)[...,None] # drop artefacts at the image border
data=np.stack([dust,pink,young],-1)*edge
Image.fromarray((data*255).astype(np.uint8)).resize((2048,2048),Image.LANCZOS).save(out_dir+'mw-data.webp',quality=80,method=6)
# star-cluster points drawn from the speckles in the full map
rng=np.random.default_rng(1)
p=(res**1.1+pink*.05); p[r>66]=0; p/=p.sum()
n=90000
idx=rng.choice(p.size,n,p=p.ravel(),replace=False); y,x=np.unravel_index(idx,p.shape)
c=a[y,x]; c=c/np.maximum(c.max(1,keepdims=True),.01)
b=np.clip(res[y,x]*2.2+.12,0,1)
out=np.zeros(n,dtype=[('u','<u2'),('v','<u2'),('r','u1'),('g','u1'),('b','u1'),('l','u1')])
out['u']=((x+rng.random(n))/N*65535).astype(np.uint16); out['v']=((y+rng.random(n))/N*65535).astype(np.uint16)
out['r'],out['g'],out['b']=(c*255).astype(np.uint8).T; out['l']=(b*255).astype(np.uint8)
out.tofile(out_dir+'mw-stars.bin')

# ── Real sky and real stars ──
Image.open(src+'MW_edgeon_edr3_unannotate.jpg').convert('RGB').resize((4096,2048),Image.LANCZOS).save(out_dir+'gaia-sky.webp',quality=82,method=6)
rows=[r for r in csv.DictReader(open(hyg)) if r['mag'] and float(r['mag'])<6.8 and r['id']!='0']
o=[]
for r in rows:
    dist=float(r['dist'])            # parsecs, 100000 = unknown
    if dist<=0 or dist>=99999: dist=400.0
    o.append((float(r['ra'])*15,float(r['dec']),dist*3.26156,float(r['mag']),float(r['ci'] or .6)))
o.sort(key=lambda t:t[3]); a=np.array(o,'<f4'); print('stars',a.shape)
rec=np.zeros(len(a),dtype=[('ra','<u2'),('dec','<i2'),('d','<f4'),('m','<i2'),('c','<i2')])
rec['ra']=a[:,0]/360*65535; rec['dec']=a[:,1]/90*32767; rec['d']=a[:,2]; rec['m']=a[:,3]*1000; rec['c']=a[:,4]*1000
rec.tofile(out_dir+'stars3d.bin')
