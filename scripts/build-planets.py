"""Planet, moon and ring maps for the Explore view → src/assets/planets/*.webp

    python3 scripts/build-planets.py path/to/nasa-3d-resources path/to/maps

Output maps are equirectangular with 0° longitude in the middle, north up. `maps` holds
  <name>.jpg   Solar System Scope textures (CC BY 4.0, solarsystemscope.com/textures):
               8k_moon 8k_mercury 8k_mars 8k_jupiter 8k_saturn 8k_earth_daymap 2k_earth_nightmap
               2k_earth_clouds 2k_venus_atmosphere 2k_uranus 2k_neptune, 2k_saturn_ring_alpha as ring.png
  u-<moon>.npy USGS Astrogeology mosaics (public domain, planetarymaps.usgs.gov/mosaic), read
               with rasterio and averaged to 4096×2048, bands first
Phobos, Deimos, Mimas, Titan and Uranus's moons are from github.com/nasa/NASA-3D-Resources
("free and without copyright"). Areas no spacecraft has photographed (the north of Triton
and of Uranus's moons, the far south of Pluto and Charon, parts of Mimas) are filled with
similar texture. Uranus's rings are drawn from their measured radii.
"""
import cv2, numpy as np, os, sys
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'src/assets/planets'); os.makedirs(ROOT, exist_ok=True)
N = sys.argv[1] + '/Images and Textures/'; X = sys.argv[2]
def save(n, im, q=82):
    cv2.imwrite(f'{ROOT}/{n}.webp', np.clip(im, 0, 255).astype(np.uint8), [cv2.IMWRITE_WEBP_QUALITY, q]); print(n, im.shape, os.path.getsize(f'{ROOT}/{n}.webp') // 1024, 'KB')
def nasa(n): 
    im = cv2.imread(N + f'{n}/{n}.jpg'); assert im is not None, n; return im.astype(np.float32)
def size(im, w): return cv2.resize(im, (w, w // 2), interpolation=cv2.INTER_AREA if im.shape[1] > w else cv2.INTER_CUBIC)
def seam(im, k=24):
    # make the left and right edges meet
    w = im.shape[1]; d = (im[:, :1] - im[:, -1:]) / 2; r = np.linspace(1, 0, k)[None, :, None]; im = im.copy()
    im[:, :k] -= d * r; im[:, -k:] += d * r[:, ::-1]; return im
def tint(im, hexcol, mean, contrast=1.0, blend=1.0):
    # grey mission mosaic → the moon's real average colour and brightness
    g = im.mean(2); m = np.median(g[g > 12]); g = np.clip(mean + (g - m) * contrast, 6, 255)
    c = np.array([int(hexcol[i:i + 2], 16) for i in (5, 3, 1)], np.float32); c /= c.mean(); return (g[..., None] * c) * blend + im * (1 - blend)
def fill(im, lo=10, hi=None, seed=3):
    # places no spacecraft has photographed: continue with texture of the same kind, a little smoother
    g = im.max(2); bad = (g <= lo) | ((g >= hi) if hi else False)
    bad = cv2.morphologyEx(bad.astype(np.uint8), cv2.MORPH_OPEN, np.ones((9, 9))); bad = cv2.dilate(bad, np.ones((11, 11)))
    if bad.mean() < .002: return im
    ok = bad == 0; h, w = g.shape; med = np.median(im[ok], axis=0); best = im.copy()
    hp = im - cv2.GaussianBlur(np.where(ok[..., None], im, med).astype(np.float32), (0, 0), 14); r = np.random.default_rng(seed); tex = np.zeros_like(im); wt = np.full((h, w, 1), 1e-3, np.float32)
    ys, xs = np.where(cv2.erode(ok.astype(np.uint8), np.ones((61, 61))) > 0); win = np.outer(np.hanning(60), np.hanning(60))[..., None].astype(np.float32)
    for y in range(-30, h, 22):
        for x in range(-30, w, 22):
            k = r.integers(len(ys)); p = hp[ys[k] - 30:ys[k] + 30, xs[k] - 30:xs[k] + 30]
            if p.shape[:2] != (60, 60): continue
            y0, x0, y1, x1 = max(y, 0), max(x, 0), min(y + 60, h), min(x + 60, w)
            if y1 <= y0 or x1 <= x0: continue
            tex[y0:y1, x0:x1] += (p * win)[y0 - y:y1 - y, x0 - x:x1 - x]; wt[y0:y1, x0:x1] += win[y0 - y:y1 - y, x0 - x:x1 - x]
    s = cv2.GaussianBlur(np.where(ok[..., None], im, 0).astype(np.float32), (0, 0), 60); sw = cv2.GaussianBlur(ok.astype(np.float32), (0, 0), 60)[..., None]; base = (s + med * .02) / (sw + .02)
    new = base + tex / np.sqrt(wt) * .75; m = cv2.GaussianBlur(bad.astype(np.float32), (0, 0), 7)[..., None]; return im * (1 - m) + new * m
def sss(n, w, sat=1.0, gain=1.0):
    im = size(cv2.imread(f'{X}/{n}.jpg').astype(np.float32), w); g = im.mean(2, keepdims=True); return seam((g + (im - g) * sat) * gain)
def usgs(n, w=2048, roll=False):
    a = np.load(f'{X}/u-{n}.npy').transpose(1, 2, 0)[..., ::-1]; a = np.dstack([a] * 3) if a.shape[2] == 1 else a
    a = size(a.astype(np.float32), w); return np.roll(a, w // 2, 1) if roll else a
def ramp(im, stops):
    # brightness → colour, for worlds whose dark terrain is also redder
    g = np.clip(im.mean(2), 0, 255); x = [p for p, _ in stops]; c = [[int(h[i:i + 2], 16) for i in (5, 3, 1)] for _, h in stops]; return np.dstack([np.interp(g, x, [q[k] for q in c]) for k in range(3)]).astype(np.float32)
def level(im, lo=1, hi=99.5, a=40, b=230):
    g = im.mean(2); v = g[g > 8]; p, q = np.percentile(v, [lo, hi]); return np.where(g[..., None] > 8, np.clip((im - p) / (q - p) * (b - a) + a, 14, 255), im)
save('moon', sss('8k_moon', 3072, .6, 1.12), 82); save('mercury', sss('8k_mercury', 2048, 1, 1.25) * np.array([.93, 1, 1.07])); save('mars', sss('8k_mars', 3072, .72, 1.16) * np.array([.92, 1.04, 1]), 80)
save('earth', sss('8k_earth_daymap', 3072, 1.05), 84); save('earth-night', np.clip(sss('2k_earth_nightmap', 2048) - np.array([26, 14, 12]), 0, 255) * 1.35); save('earth-clouds', sss('2k_earth_clouds', 2048), 78)
save('jupiter', sss('8k_jupiter', 3072, 1.22), 84); save('saturn', sss('8k_saturn', 2048, 1.05)); save('venus', sss('2k_venus_atmosphere', 2048, .72, 1.1))
save('uranus', sss('2k_uranus', 1024)); save('neptune', sss('2k_neptune', 2048, .72, 1.15) + np.array([14, 18, 4]))
save('io', seam(level(usgs('io'), .5, 99.8, 34, 246) * np.array([1.25, .97, .97]) * .55 + ramp(level(usgs('io'), .5, 99.8, 20, 250), [(0, '#1c1408'), (90, '#a06a22'), (150, '#dcb95a'), (205, '#f2e39c'), (255, '#fffbe6')]) * .45))
save('europa', seam(ramp(level(fill(usgs('europa', roll=True), 6), .5, 99.8, 30, 246), [(0, '#5a3a28'), (80, '#9a765a'), (130, '#c9b59c'), (180, '#e6ddcd'), (255, '#fdfbf6')])))
g = fill(level(usgs('ganymede', roll=True), .5, 99.8, 24, 238), 12); save('ganymede', seam(g.mean(2, keepdims=True) * np.array([.90, .97, 1.10]) * .85 + g * .15))
save('callisto', seam(ramp(level(fill(usgs('callisto', roll=True), 4), 1, 99.8, 46, 236), [(0, '#1c1612'), (70, '#5a4c40'), (130, '#94836f'), (255, '#f4ecdc')])))
for n, c, m, k in [('enceladus', '#eef3f8', 212, 1.15), ('tethys', '#dedcd8', 186, 1.05), ('dione', '#d4d0ca', 172, 1.0), ('rhea', '#cdc7bf', 168, 1.05)]: save(n, seam(tint(usgs(n), c, m, k)))
alb = np.roll(cv2.GaussianBlur(cv2.resize(nasa('Saturn - Iapetus'), (2048, 1024)).mean(2), (0, 0), 12), 28, 1) / 255; u = usgs('iapetus').mean(2); u = u - cv2.GaussianBlur(u, (0, 0), 40)
v = 48 + 165 * np.clip(alb, 0, 1) ** .8 + u * (.35 + .8 * alb); save('iapetus', seam(ramp(np.dstack([v] * 3), [(0, '#0c0806'), (50, '#3c2a1e'), (100, '#7b6652'), (180, '#cfc4b2'), (255, '#fffaf0')])))
save('triton', seam(tint(cv2.GaussianBlur(fill(usgs('triton'), 6), (0, 0), .8), '#ead6cd', 182, 1.05, .82)))
save('pluto', seam(ramp(level(fill(usgs('pluto', roll=True), 4), .5, 99.7, 34, 250), [(0, '#1e100a'), (60, '#5a3220'), (120, '#a87c58'), (175, '#d9bd98'), (220, '#f3e4cb'), (255, '#fffaf0')])))
save('charon', seam(tint(fill(level(usgs('charon'), .5, 99.7, 40, 235), 6), '#b8afa9', 138, .85)))
W = 1440; G = lambda n, *a, **k: seam(tint(fill(nasa(n), **k), *a))
save('phobos', size(G('Mars - Phobos', '#a89a8c', 105, .9), W)); save('deimos', size(G('Mars - Deimos', '#b8a996', 118, .7), W)); save('mimas', size(G('Saturn - Mimas', '#cdcbc8', 172, .8, lo=4, hi=234), W))
save('titan', seam(size(tint(nasa('Saturn - Titan'), '#e3a955', 176, .15), 512)))
for n, c, m in [('Ariel', '#cfcfcd', 168), ('Miranda', '#c6c8c9', 160), ('Oberon', '#b2a59c', 118), ('Titania', '#c2b7ae', 135), ('Umbriel', '#8f8f90', 92)]: save(n.lower(), size(G('Uranus - ' + n, c, m, .8, lo=8), W))
# rings, as one strip from the inner to the outer radius (RGBA)
def strip(r0, r1, n=2048): return np.linspace(r0, r1, n), np.zeros((n, 4), np.float32)
# Saturn: the strip runs from the C ring's inner edge (74,658 km, px 109) to the A ring's outer edge (136,780 km, px 1926)
ring = cv2.imread(f'{X}/ring.png', -1).astype(np.float32).mean(0); r, s = strip(1.11 * 60268, 2.35 * 60268); at = 109 + (r - 74658) / (136780 - 74658) * 1817
for k in range(4): s[:, k] = np.interp(at, np.arange(ring.shape[0]), ring[:, k], left=0, right=0)
on = np.clip((r - 74000) / 500, 0, 1) * np.clip((136900 - r) / 150, 0, 1); s[:, 3] = 255 * (s[:, 3] / 255) ** 1.25 * on * 1.08
lum = s[:, :3].mean(1, keepdims=True); s[:, :3] = np.clip((lum + (s[:, :3] - lum) * .5) * np.array([1.66, 1.92, 2.06]), 0, 255); s = np.clip(s, 0, 255)
save('saturn-rings', np.repeat(s[None], 4, 0), 98)
r, s = strip(1.60 * 25559, 2.02 * 25559)
for a, w, o in [(41837, 14, .3), (42234, 14, .35), (42570, 14, .3), (44718, 18, .45), (45661, 18, .4), (47176, 14, .3), (47627, 14, .5), (48300, 18, .5), (50024, 12, .1), (51149, 58, .85)]: s[:, 3] += np.exp(-((r - a) / (w + 6)) ** 2) * o * 255
s[:, :3] = 150; save('uranus-rings', np.repeat(s[None], 4, 0), 95)
