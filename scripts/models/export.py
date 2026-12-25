import json,cv2,numpy as np,os,glob,sys
sys.argv=['x','9']; from reg import T,SRC,B; import gas
R=B+'../../'; A=R+'src/assets/models/'; os.makedirs(A,exist_ok=True)
for f in glob.glob(A+'zz-*'): os.remove(f)
dsscr='Digitized Sky Survey, STScI/NASA, colored by CDS (ODbL)'
cred=lambda s: SRC[s]['credit'].replace(' ,',',').replace('( ','(').replace(' )',')').replace(' / ','/').strip() if s in SRC else dsscr
out={}
for t,o in gas.G.items():
    k=t.replace(' ',''); im=cv2.imread(f'out/{k}.png'); n=im.shape[0]; ra,dec,span=T[t]
    cv2.imwrite(f'{A}{k.lower()}.webp',im,[cv2.IMWRITE_WEBP_QUALITY,80])
    st=[s for s in json.load(open(f'out/{k}.stars.json')) if np.hypot(s[0]-n/2,s[1]-n/2)<n*.46]
    fl=np.array([s[2]*s[3]**1.3 for s in st]) if st else np.zeros(0); idx=np.argsort(-fl)[:420]; top=fl[idx[0]] if len(idx) else 1; L=[]
    for i in idx:
        s=st[i]; c=np.array(s[4:7]); c=c/max(c.max(),1); c=.35*c+.65*c**1.6
        L+= [round((s[0]-n/2)*span/n,3),round((n/2-s[1])*span/n,3),round(float(np.clip((fl[i]/top)**.45,.12,1)),2),*[int(v*255) for v in c]]
    src=o.get('src') or {'IC 443':'dss-ic443','IC 1805':'dss-ic1805'}.get(t,t)
    out[t]=dict(file=k.lower(),ra=ra,dec=dec,span=span,credit=cred(src),stars=L)
for j in range(3):
    for t,m in json.load(open(f'gal{j}.json')).items():
        k=t.replace(' ',''); im=cv2.imread(f'out/face-{k}.png'); cv2.imwrite(f'{A}{k.lower()}.webp',im,[cv2.IMWRITE_WEBP_QUALITY,84])
        out[t]=dict(file=k.lower(),ra=m['ra'],dec=m['dec'],bulge=m['bulge'],credit=cred('dss' if t=='M31' else t))
cv2.imwrite(A+'m86.webp',np.zeros((64,128,3),np.uint8)); out['M86']=dict(file='m86',ra=186.5492,dec=12.9460,bulge=[1,.86,.66])
json.dump(out,open(R+'src/data/skymap/models.json','w'),separators=(',',':'),ensure_ascii=False)
for t in out: print(t,os.path.getsize(A+out[t]['file']+'.webp')//1024,'K',out[t].get('credit','')[:60])
