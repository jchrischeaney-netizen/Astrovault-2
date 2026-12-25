"""Real galaxies around the Milky Way, for the Explore view.

Input:  OpenNGC's NGC.csv (CC BY-SA 4.0, github.com/mattiaverga/OpenNGC), the face-on
        maps made by scripts/models, and the app's own distance list.
Output: src/assets/galaxy/galaxies.bin and galaxy-atlas.webp

    python3 scripts/build-galaxy-field.py path/to/NGC.csv

Distances: the app's list where it has one, otherwise the measured velocity (corrected to the
Local Group's frame) divided by 70 km/s/Mpc. In five rich clusters the galaxies' own motions swamp
that, so members are put at the cluster's distance with a realistic spread.
Record (26 bytes): x y z radius [f32 kly] | long axis xyz, second axis xyz [i8] | tile, brightness [u8] | number [u16]
"""
import csv, json, math, os, re, struct, subprocess, sys, zlib
import numpy as np, cv2
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
MPC = 3261.56  # kly
E2G = np.array([[-0.0548755604, -0.8734370902, -0.4838350155], [0.4941094279, -0.4448296300, 0.7469822445], [-0.8676661490, -0.1980763734, 0.4559837762]])
unit = lambda ra, de: np.array([math.cos(de) * math.cos(ra), math.cos(de) * math.sin(ra), math.sin(de)])
scene = lambda v: (lambda g: np.array([g[0], g[2], -g[1]]))(E2G @ v)
dists = json.loads(subprocess.run(['node', '--input-type=module', '-e', f"import {{DISTANCES_LY as d}} from '{os.path.abspath(ROOT)}/src/data/objectDistances.js';console.log(JSON.stringify(d))"], capture_output=True, text=True, check=True).stdout)
# name, ra, dec, radius (deg), velocity range, distance (Mpc), depth (Mpc)
CLUSTERS = [('Virgo', 187.7, 12.4, 7, -800, 2700, 16.5, 1.4), ('Fornax', 54.6, -35.45, 4, 500, 2500, 19.5, .7), ('Coma', 194.95, 27.98, 1.8, 4500, 9500, 99, 2.2),
            ('Perseus', 49.95, 41.51, 2.2, 3000, 8000, 73, 2), ('Centaurus', 192.2, -41.3, 2.2, 1700, 5300, 45, 1.6)]
out, stats = [], {}
for r in csv.DictReader(open(sys.argv[1]), delimiter=';'):
    if r['Type'] not in ('G', 'GPair', 'GTrpl', 'GGroup') or not r['MajAx'] or not r['RA']: continue
    h, m, s = map(float, r['RA'].split(':')); ra = math.radians((h + m / 60 + s / 3600) * 15)
    q = r['Dec']; d, m, s = map(float, q.strip('+-').split(':')); de = math.radians((d + m / 60 + s / 3600) * (-1 if q[0] == '-' else 1))
    u = unit(ra, de); g = E2G @ u; rnd = np.random.default_rng(zlib.crc32(r['Name'].encode()))
    mm = re.match(r'(NGC|IC)0*(\d+)', r['Name']); num = int(mm[2]) + (20000 if mm[1] == 'IC' else 0)
    names = [f"{mm[1]} {mm[2]}"] + ([f"M{int(r['M'])}"] if r['M'] else [])
    known = next((dists[n] for n in names if dists.get(n)), None); how = 'list'
    if known: D = known / 1000
    else:
        if not r['RadVel']: continue
        v = float(r['RadVel']); vlg = v + 300 * g[1]; how = 'velocity'
        D = vlg / 70 * MPC
        for c in CLUSTERS:
            if math.degrees(math.acos(min(1, u @ unit(math.radians(c[1]), math.radians(c[2]))))) < c[3] and c[4] < v < c[5]:
                D = (c[6] + rnd.normal() * c[7]) * MPC; how = c[0]
        if D < 1.6 * MPC or D > 260 * MPC: continue   # too close for velocity to mean distance / too far
    maj = float(r['MajAx']); ax = float(r['MinAx']) / maj if r['MinAx'] else .7
    R = D * math.tan(math.radians(maj / 120)) * 1.1
    if R > 260: continue
    t = r['Hubble'] or ''; ell = t.startswith('E')
    pa = math.radians(float(r['PosAng'])) if r['PosAng'] else rnd.random() * math.pi
    n_ = np.array([-math.sin(de) * math.cos(ra), -math.sin(de) * math.sin(ra), math.cos(de)]); e_ = np.array([-math.sin(ra), math.cos(ra), 0])
    long = n_ * math.cos(pa) + e_ * math.sin(pa); short = -n_ * math.sin(pa) + e_ * math.cos(pa)
    ci = math.sqrt(max(0, min(1, (ax * ax - .03) / .97))); si = math.sqrt(1 - ci * ci) * (1 if rnd.random() < .5 else -1)
    sec = short * ax if ell else short * ci + u * si
    tile = 6 if ell else 7 if t.startswith('S0') else {'a': 3, 'b': 2}.get((re.sub(r'[SAB]*', '', t) or 'c')[0], 0)
    if tile == 0: tile = int(rnd.integers(0, 2)) if 'd' not in t and 'm' not in t.lower() and 'I' not in t else 4
    if tile == 2 and rnd.random() < .4: tile = 5
    sb = float(r['SurfBr']) if r['SurfBr'] else 23.3
    p = scene(u) * D; stats[how] = stats.get(how, 0) + 1
    out.append(struct.pack('<4f6b2BH', *p, R, *[int(round(x * 127)) for x in (*scene(long), *scene(sec))], tile, int(np.clip(150 * 10 ** (-.16 * (sb - 23.3)), 50, 255)), num))
open(f'{ROOT}/src/assets/galaxy/galaxies.bin', 'wb').write(b''.join(out)); print(len(out), stats, len(out) * len(out[0]) // 1024, 'KB')
# picture atlas: real face-on maps with their bulges put back, plus smooth ellipticals and discs
N = 256; A = np.zeros((N * 2, N * 4, 3), np.float32); M = json.load(open(f'{ROOT}/src/data/skymap/models.json'))
Y, X = np.mgrid[0:N, 0:N]; rr = np.hypot(X - N / 2 + .5, Y - N / 2 + .5) / (N / 2)
for i, (f, b) in enumerate([('m51', .06), ('m100', .06), ('m106', .07), ('m81', .1), ('m33', .03), ('ngc7331', .08)]):
    im = cv2.imread(f'{ROOT}/src/assets/models/{f}.webp').astype(np.float32)[:, :, ::-1] / 255; h = im.shape[0]
    lit, dust = im[:, :h], im[:, h:, :1]; lit = cv2.resize(lit * (1 - .45 * dust), (N, N), interpolation=cv2.INTER_AREA)
    bul = np.exp(-rr / b)[..., None] * np.array([1, .86, .66]) * 1.1 + np.exp(-rr / .3)[..., None] * np.array([.2, .16, .12])
    A[(i // 4) * N:(i // 4 + 1) * N, (i % 4) * N:(i % 4 + 1) * N] = np.sqrt(np.clip(lit ** 2 + bul ** 2, 0, 1)) * np.clip((1 - rr) / .12, 0, 1)[..., None]
A[N:, 2 * N:3 * N] = np.clip(1.15 * np.exp(-(rr * 5.5) ** .62), 0, 1)[..., None] * np.array([1, .87, .68]) * np.clip((1 - rr) / .3, 0, 1)[..., None]
A[N:, 3 * N:] = np.clip(1.0 * np.exp(-rr / .07) + .5 * np.exp(-rr / .28), 0, 1)[..., None] * np.array([1, .88, .7]) * np.clip((1 - rr) / .2, 0, 1)[..., None]
cv2.imwrite(f'{ROOT}/src/assets/galaxy/galaxy-atlas.webp', (np.clip(A, 0, 1) * 255).astype(np.uint8)[:, :, ::-1], [cv2.IMWRITE_WEBP_QUALITY, 86])
