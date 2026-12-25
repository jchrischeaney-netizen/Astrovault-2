"""Downloads the observatory images listed in sources.json, and the survey cuts, into raw/ and dss/."""
import json, os, subprocess
from reg import SRC, DSS, B
for d in ('raw', 'dss', 'out'): os.makedirs(B + d, exist_ok=True)
def get(url, path):
    if not os.path.exists(B + path): print(path); subprocess.run(['curl', '-fsSL', '-m', '300', '-o', B + path, url], check=True)
def hips(ra, dec, arcmin, n): return ('https://alasky.cds.unistra.fr/hips-image-services/hips2fits?hips=CDS%2FP%2FDSS2%2Fcolor'
    f'&width={n}&height={n}&fov={arcmin / 60}&projection=TAN&coordsys=icrs&ra={ra}&dec={dec}&format=jpg')
for s in SRC.values(): get(s['link'], s['file'])
for k, (ra, dec, f) in DSS.items(): get(hips(ra, dec, f, 2000), f'raw/{k}.jpg')
get(hips(303.03, 38.355, 24, 640), 'dss/ref6888b.jpg')
