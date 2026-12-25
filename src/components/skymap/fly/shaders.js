// GLSL for the galaxy fly-through. All positions are in thousands of
// light-years (kly) relative to the camera. Depth is never used: scales run from
// a fraction of a light-year to hundreds of millions, so vertex shaders pin z.

export const MAP_WIDTH = 138.7 // kly spanned by the face-on map (5600 px, Sun at 1078 px)

export const QUAD_VS = `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`

const COMMON = `
precision highp float;
precision highp sampler3D;
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
float sech2(float x) { float e = exp(-abs(x)); float s = 2.0 * e / (1.0 + e * e); return s * s; }
`

// Volume rendering of the Milky Way: NASA's face-on map gives the surface
// brightness; a vertical profile turns it into a disc with a thick central
// bar, and a thinner dust layer absorbs the light behind it.
export const GALAXY_FS = COMMON + `
varying vec2 vUv;
uniform sampler2D uMap; uniform sampler2D uData; uniform sampler3D uNoise;
uniform vec3 uCam; uniform mat3 uRot; uniform vec2 uTan; uniform vec2 uShift; uniform float uPix; uniform float uFrame;
const float W = ${MAP_WIDTH.toFixed(1)};
const float RMAX = 64.0;
const float YMAX = 5.5;
void main() {
  vec3 d = normalize(uRot * vec3((vUv * 2.0 - 1.0) * uTan + uShift, -1.0));
  // cylinder |y| < YMAX, r < RMAX
  float a = dot(d.xz, d.xz), b = dot(uCam.xz, d.xz), c = dot(uCam.xz, uCam.xz) - RMAX * RMAX;
  float disc = b * b - a * c;
  if (disc < 0.0) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
  float sq = sqrt(disc);
  float t0 = (-b - sq) / max(a, 1e-6), t1 = (-b + sq) / max(a, 1e-6);
  float iy = 1.0 / (abs(d.y) < 1e-5 ? 1e-5 : d.y);
  float ya = (-YMAX - uCam.y) * iy, yb = (YMAX - uCam.y) * iy;
  t0 = max(max(t0, min(ya, yb)), 0.0); t1 = min(t1, max(ya, yb));
  if (t1 <= t0) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }

  vec3 L = vec3(0.0), T = vec3(1.0);
  float j = fract(ign(gl_FragCoord.xy) + uFrame * 0.61803);
  float t = t0, dt = 0.0;
  for (int i = 0; i < STEPS; i++) {
    float y0 = abs(uCam.y + d.y * t);
    dt = 0.07 + 0.26 * y0 + 0.05 * (t - t0);
    float ts = t + dt * j;
    if (ts > t1) break;
    vec3 p = uCam + d * ts;
    float r = length(p.xz);
    vec2 uv = vec2(0.5 - p.x / W, 0.5 + p.z / W);
    float lod = clamp(log2(max(dt * 0.45 * (1.0 - abs(d.y) * 0.8), ts * uPix) / 0.0677), 0.0, 8.0);
    vec3 col = textureLod(uMap, uv, lod).rgb;
    vec3 dat = textureLod(uData, uv, lod).rgb;
    col = max(col - 0.012, 0.0);
    float cl = dot(col, vec3(0.3, 0.59, 0.11));
    col *= col * (0.10 + 1.95 * cl); // deepen the space between the arms
    // widen thin layers to the step size so none is stepped over
    float sm = 0.45 * dt * abs(d.y);
    float bulge = exp(-r * r / 60.0);
    float h = sqrt(pow(0.42 + 1.75 * bulge, 2.0) + sm * sm);
    float hd = sqrt(0.0196 + sm * sm);
    float disk = sech2(p.y / h) / (2.0 * h);
    float thin = sech2(p.y / hd) / (2.0 * hd);
    float n = textureLod(uNoise, p * 0.23, 0.0).r * 0.6 + textureLod(uNoise, p * 0.83, 0.0).r * 0.4;
    float clump = smoothstep(0.36, 0.66, n);
    // nearby, the haze would resolve into separate stars; keep only its structure
    float nearby = 1.0 - smoothstep(1.0, 21.0, ts);
    col *= mix(1.0, 0.03 + 0.42 * clump * clump, nearby);
    float smoothDust = 0.75 * exp(-r / 17.0) * smoothstep(62.0, 40.0, r) * (0.25 + 1.5 * clump);
    float kap = (dat.r * 1.5 * (0.45 + clump) + smoothDust) * thin;
    vec3 em = col * disk
      + vec3(1.0, 0.20, 0.32) * dat.g * 0.6 * thin * (0.4 + clump) * smoothstep(3.0, 16.0, ts)
      + vec3(0.42, 0.62, 1.0) * dat.b * dat.b * 0.22 * thin;
    vec3 ext = vec3(0.62, 0.86, 1.2) * kap;
    vec3 st = exp(-ext * dt);
    L += T * em * dt * (0.5 + 0.5 * st);
    T *= st;
    t += dt;
    if (max(T.r, max(T.g, T.b)) < 0.01) break;
  }
  gl_FragColor = vec4(L, dot(T, vec3(0.3333)));
}`

// Tone-maps the galaxy and, close to home, cross-fades to the real Gaia sky.
export const COMPOSITE_FS = COMMON + `
varying vec2 vUv;
uniform sampler2D uGal; uniform sampler2D uGaia; uniform mat3 uRot; uniform vec2 uTan; uniform vec2 uShift;
uniform float uNear; uniform float uGlow; uniform vec2 uTexel; uniform float uHas;
void main() {
  vec3 g = vec3(0.0);
  if (uHas > 0.5) {
    // small tent filter hides the ray-march dither
    g = texture2D(uGal, vUv).rgb * 0.25;
    g += (texture2D(uGal, vUv + vec2(uTexel.x, 0.0)).rgb + texture2D(uGal, vUv - vec2(uTexel.x, 0.0)).rgb
        + texture2D(uGal, vUv + vec2(0.0, uTexel.y)).rgb + texture2D(uGal, vUv - vec2(0.0, uTexel.y)).rgb) * 0.125;
    g += (texture2D(uGal, vUv + uTexel).rgb + texture2D(uGal, vUv - uTexel).rgb
        + texture2D(uGal, vUv + vec2(uTexel.x, -uTexel.y)).rgb + texture2D(uGal, vUv + vec2(-uTexel.x, uTexel.y)).rgb) * 0.0625;
  }
  g *= uGlow * 1.7;
  float gl = dot(g, vec3(0.3, 0.59, 0.11));
  g *= 1.0 / (1.0 + gl * 0.95);              // compress brightness, keep colour
  g = mix(vec3(dot(g, vec3(0.3, 0.59, 0.11))), g, 1.12);
  g = sqrt(max(g, 0.0));
  if (uNear > 0.001) {
    vec3 d = normalize(uRot * vec3((vUv * 2.0 - 1.0) * uTan + uShift, -1.0));
    float l = atan(-d.z, d.x), b = asin(clamp(d.y, -1.0, 1.0));
    vec3 s = textureLod(uGaia, vec2(0.5 - l / 6.2831853, 0.5 + b / 3.14159265), 0.0).rgb;
    s = max(s - vec3(0.085, 0.095, 0.10), 0.0);
    s = pow(s, vec3(1.42)) * 1.75;
    g = mix(g, s * sqrt(uGlow), uNear);
  }
  g += (ign(gl_FragCoord.xy) - 0.5) / 255.0;
  gl_FragColor = vec4(max(g, vec3(0.008, 0.010, 0.020)), 1.0);
}`

const POINT_FS = `
precision highp float;
varying vec3 vColor; varying float vA; varying float vS;
void main() {
  float d = length(gl_PointCoord * 2.0 - 1.0);
  if (d > 1.0) discard;
  float a = vS < 3.0 ? 1.0 - d * d : exp(-d * d * 9.0) + 0.16 * exp(-d * 3.2) * (1.0 - d);
  gl_FragColor = vec4(vColor * a * vA, 1.0);
}`
export const STAR_FS = POINT_FS

// Star clusters and bright stars sampled from the map
export const MAPSTAR_VS = `
attribute vec4 tint;
uniform float uPxRad; uniform float uDpr; uniform float uGlow;
varying vec3 vColor; varying float vA; varying float vS;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv; gl_Position.z = 0.0;
  float D = max(length(mv.xyz), 1e-4);
  float s = (0.05 + 0.10 * tint.a) * uPxRad / D;
  float show = clamp(s, 1.1, 3.6);
  vA = min(1.0, s * s / (show * show) + 0.03) * (0.15 + 0.75 * tint.a) * min(1.0, uGlow);
  vA *= smoothstep(0.02, 0.35, D);
  vColor = tint.rgb * tint.rgb;
  vS = show * uDpr;
  gl_PointSize = vS;
}`

// Real stars: brightness follows from absolute magnitude and actual distance
export const REALSTAR_VS = `
attribute vec3 color; attribute float absMag;
uniform float uDpr; uniform float uScale;
varying vec3 vColor; varying float vA; varying float vS;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv; gl_Position.z = 0.0;
  float ly = max(length(mv.xyz) * 1000.0, 0.05);
  float m = absMag + 5.0 * log(ly / 32.616) / 2.302585;
  float s = clamp(1.3 + (6.2 - m) * 0.95, 1.2, 15.0) * uScale;
  vA = clamp((7.6 - m) * 0.30, 0.0, 1.0);
  vColor = color; vS = s * uDpr;
  gl_PointSize = vA > 0.0 ? vS : 0.0;
}`

// A box of stars that wraps around the camera, for a sense of motion
export const DRIFT_VS = `
attribute vec4 tint;
uniform vec3 uOffset; uniform float uBox; uniform float uDpr; uniform float uAlpha;
varying vec3 vColor; varying float vA; varying float vS;
void main() {
  vec3 q = fract(position - uOffset) - 0.5;
  float r = length(q) * 2.0;
  vec4 mv = modelViewMatrix * vec4(q * uBox, 1.0);
  gl_Position = projectionMatrix * mv; gl_Position.z = 0.0;
  float s = clamp(0.22 * tint.a / max(r, 0.02), 1.0, 4.5);
  vA = uAlpha * (1.0 - smoothstep(0.55, 1.0, r)) * clamp(tint.a * 0.35 / max(r, 0.05), 0.08, 1.0);
  vColor = tint.rgb; vS = s * uDpr;
  gl_PointSize = vS;
}`

export const FAR_VS = `
attribute vec4 tint; uniform float uDpr; uniform float uAlpha;
varying vec3 vColor; varying float vA; varying float vS;
void main() {
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0); gl_Position.z = 0.0;
  vS = (0.9 + tint.a * 1.3) * uDpr; vA = uAlpha * (0.15 + 0.5 * tint.a); vColor = tint.rgb;
  gl_PointSize = vS;
}`

// Small stand-in for an object that is too far away to need its 3D form
export const SPRITE_VS = `
uniform vec2 uCenter; uniform vec2 uHalf;
varying vec2 vP;
void main() { vP = position.xy; gl_Position = vec4(uCenter + position.xy * uHalf, 0.0, 1.0); }`
export const SPRITE_FS = `
precision highp float;
varying vec2 vP;
uniform sampler2D uTex; uniform vec3 uColor; uniform float uAlpha; uniform float uTexOn; uniform vec2 uAspect; uniform float uHot; uniform float uZoom;
void main() {
  float r = length(vP);
  if (r > 1.0) discard;
  float mask = 1.0 - smoothstep(0.45, 0.98, r);
  vec3 c = texture2D(uTex, vP * uZoom / uAspect * 0.5 + 0.5).rgb * uTexOn;
  vec3 glow = uColor * (exp(-r * r * 12.0) * mix(0.9, 0.06, uTexOn) + 0.09 * mask);
  float ring = smoothstep(0.035, 0.0, abs(r - 0.93)) * uHot;
  // slightly opaque, so photos stay readable against the bright disc
  gl_FragColor = vec4(c * mask + glow + uColor * ring * 0.8, mask * 0.72) * uAlpha;
}`

// ── A photo as a volume ──
// The photo fixes what the object looks like from Earth (+z side). Depth is
// inferred: relief from noise, thickness from brightness, and an overall form by
// object type (shell, tilted disc, ball or cloud).
export const VOLUME_VS = `
varying vec3 vL; uniform vec3 uHalf3;
void main() {
  vL = position * uHalf3;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position.z = 0.0;
}`
export const VOLUME_FS = COMMON + `
varying vec3 vL;
uniform sampler2D uTex; uniform sampler3D uNoise; uniform vec3 uEye; uniform vec3 uHalf3;
uniform vec2 uCentre; uniform vec2 uTilt; uniform float uExtent; uniform int uForm; uniform float uAlpha; uniform float uSeed; uniform float uFrame; uniform float uTexSize; uniform float uDist; uniform float uRim; uniform vec2 uAspect; uniform float uGain;
float g(float x, float w) { x /= w; return exp(-x * x) / (1.7725 * w); }
void main() {
  vec3 d = normalize(vL - uEye);
  vec3 inv = 1.0 / (abs(d) + 1e-6) * sign(d + 1e-9);
  vec3 a = (-uHalf3 - uEye) * inv, b = (uHalf3 - uEye) * inv;
  vec3 mn = min(a, b), mx = max(a, b);
  float t0 = max(max(mn.x, max(mn.y, mn.z)), 0.0), t1 = min(mx.x, min(mx.y, mx.z));
  if (t1 <= t0) discard;
  float dt = (t1 - t0) / float(VSTEPS);
  float t = t0 + dt * fract(ign(gl_FragCoord.xy) + uFrame * 0.61803);
  float face = pow(abs(d.z), 6.0);
  float side = 1.0 - face;
  vec3 L = vec3(0.0); float T = 1.0;
  float lod = max(0.0, log2(dt * side * uTexSize * 0.35));
  for (int i = 0; i < VSTEPS; i++) {
    vec3 p = uEye + d * t;
    vec3 q = p + uSeed;
    vec3 warp = vec3(textureLod(uNoise, q * 0.45, 0.0).r, textureLod(uNoise, q * 0.45 + 0.37, 0.0).r, 0.0) - vec3(0.5, 0.5, 0.0);
    float fine = textureLod(uNoise, q * 0.8, 0.0).r * 0.62 + textureLod(uNoise, q * 2.3, 0.0).r * 0.38;
    // project the photo from where the camera arrives, so that view matches it exactly
    vec2 xy = p.xy * uDist / max(uDist - p.z, 0.2);
    vec2 flat2 = xy;
    if (uForm < 2) xy += warp.xy * 0.38 * side;
    float r3 = 0.0;
    if (uForm == 3) {            // a ball looks alike from every side: go by true radius
      vec2 q2 = p.xy - uCentre;
      r3 = length(vec3(q2, p.z));
      xy = mix(xy, uCentre + normalize(q2 + 1e-4) * r3, smoothstep(0.0, 0.7, side));
    }
    vec2 n2 = xy / uAspect;
    vec4 s = textureLod(uTex, n2 * 0.5 + 0.5, lod);
    vec2 n4 = n2 * n2 * n2 * n2;
    float mask = smoothstep(1.0, 0.60, pow(n4.x + n4.y, 0.25)); // rounded, so the photo's frame never shows
    float th, prof;
    vec2 rel = xy - uCentre;
    float rr = length(rel);
    if (uForm == 1) {            // expanding shell
      float R = uRim * 1.04;
      float zs = sqrt(max(0.0, R * R - rr * rr)) * 0.95;
      th = 0.06 + 0.05 * s.a;
      prof = 0.5 * (g(p.z - zs, th) + g(p.z + zs, th));
      prof = mix(prof, g(p.z, 0.08 + 0.6 * zs), 0.2);
    } else if (uForm == 2) {     // tilted disc galaxy
      th = 0.022 + 0.05 * s.a * s.a * s.a * smoothstep(uExtent * 0.6, 0.0, rr);
      float wide = 0.8 * dt * abs(d.z - dot(d.xy, uTilt)); // never thinner than a step
      prof = g(p.z - dot(p.xy - uCentre, uTilt), max(th * sqrt(1.0 + dot(uTilt, uTilt)), wide));
    } else if (uForm == 3) {     // ball (globular clusters, ellipticals)
      prof = mix(g(p.z, 0.07 + 0.62 * rr), 0.40 / (r3 + 0.10), smoothstep(0.0, 0.7, side));
    } else {                     // gas cloud
      float rl = textureLod(uNoise, vec3(flat2 * 0.33, 0.13) + uSeed, 0.0).r - 0.5;
      float rl2 = textureLod(uNoise, vec3(flat2 * 0.95, 0.71) + uSeed, 0.0).r - 0.5;
      float z0 = (rl * 1.7 + rl2 * 0.45) * uHalf3.z * 0.62;
      th = 0.05 + 0.25 * s.a;
      prof = g(p.z - z0, th);
    }
    float tex = smoothstep(0.30, 0.66, fine) * 1.75;
    float m = uForm >= 2 ? 1.0 : mix(1.0, tex, 0.30 + 0.62 * side);
    float endz = smoothstep(1.0, 0.8, abs(p.z) / uHalf3.z);
    float w = prof * mask * m * endz * uGain;
    vec3 rgb = max(s.rgb - 0.05, 0.0) * 1.053;
    vec3 em = rgb * rgb * w;
    float ab = s.a * s.a * w * (uForm == 2 ? 0.9 : 1.5);
    float st = exp(-ab * dt);
    L += T * em * dt;
    T *= st;
    t += dt;
  }
  vec3 c = sqrt(min((1.0 - exp(-L * 1.45)) * 1.28, 1.0));
  gl_FragColor = vec4(c, 1.0 - T) * uAlpha;
}`
export const BLIT_FS = `
precision highp float;
varying vec2 vUv; uniform sampler2D uTex; uniform vec2 uTexel;
void main() {
  vec4 c = texture2D(uTex, vUv) * 0.5;
  c += (texture2D(uTex, vUv + uTexel * vec2(0.5, 0.5)) + texture2D(uTex, vUv - uTexel * vec2(0.5, 0.5))
      + texture2D(uTex, vUv + uTexel * vec2(0.5, -0.5)) + texture2D(uTex, vUv + uTexel * vec2(-0.5, 0.5))) * 0.125;
  gl_FragColor = c;
}`

export const OBJSTAR_VS = `
attribute vec4 tint;
uniform float uDpr; uniform float uPx; uniform float uAlpha;
varying vec3 vColor; varying float vA; varying float vS;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv; gl_Position.z = 0.0;
  float s = clamp((0.8 + 5.0 * tint.a + 16.0 * tint.a * tint.a) * uPx / 260.0, 1.0, 38.0);
  vA = uAlpha * clamp(0.25 + tint.a * 1.1, 0.0, 1.0); vColor = tint.rgb; vS = s * uDpr;
  gl_PointSize = vS;
}`

export const LINE_VS = `
attribute vec4 tint; varying vec4 vT;
void main() { vT = tint; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position.z = 0.0; }`
export const LINE_FS = `precision highp float; varying vec4 vT; void main() { gl_FragColor = vec4(vT.rgb * vT.a, 1.0); }`

// ── Detailed models ──
// Gas: each point is a small soft blob of light. They add up in linear light, so
// seen from Earth the sum reproduces the observatory image.
export const GAS_VS = `
attribute vec4 tint;
uniform float uPxRad; uniform float uScale; uniform float uMax; uniform float uAlpha; uniform float uSoft;
varying vec3 vC;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv; gl_Position.z = 0.0;
  // threads are flagged by a negative radius: they stay crisp, the haze around them blends
  float soft = tint.a < 0.0 ? 1.0 + (uSoft - 1.0) * 0.45 : 1.25 * uSoft * uSoft;
  float s = abs(tint.a) * uScale / max(length(mv.xyz), 1e-9) * uPxRad;
  float show = max(s * (uSoft > 1.0 ? mix(1.0, soft, min((uSoft - 1.0) * 4.0, 1.0)) : 1.0), 0.7);
  float size = show * 5.2;
  vC = tint.rgb * (s * s) / (show * show) * uAlpha * (1.0 - smoothstep(uMax * 0.6, uMax * 2.2, size));
  gl_PointSize = min(size, uMax * 2.2);
}`
export const GAS_FS = `
precision highp float;
varying vec3 vC;
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(q, q);
  if (r2 > 1.0) discard;
  gl_FragColor = vec4(vC * (exp(-r2 * 3.38) - 0.034), 0.0);
}`
export const GASBLIT_FS = `
precision highp float;
varying vec2 vUv; uniform sampler2D uTex; uniform float uExposure;
void main() {
  vec3 L = max(texture2D(uTex, vUv).rgb, 0.0) * uExposure;
  float m = max(L.r, max(L.g, L.b));
  float k = (1.0 - exp(-m * 1.35)) / max(m, 1e-5);
  vec3 c = L * k;
  c = mix(c, vec3(max(c.r, max(c.g, c.b))), 0.55 * smoothstep(1.2, 6.0, m)); // hottest parts go white
  gl_FragColor = vec4(sqrt(c), 1.0 - exp(-m * 0.9));
}`

// Galaxies: a disc seen face-on in the map (left half: light, right half: dust),
// given its real thickness, a central bulge and dust that blocks light.
// Units: disc radius = 1; y is height above the disc.
export const DISC_FS = COMMON + `
varying vec3 vL;
uniform sampler2D uTex; uniform sampler3D uNoise; uniform vec3 uEye; uniform vec3 uHalf3; uniform float uAlpha; uniform float uFrame;
uniform vec3 uBulgeCol; uniform vec4 uBulge; uniform vec2 uHeight; uniform float uDust; uniform float uTexel; uniform float uPix;
void main() {
  vec3 d = normalize(vL - uEye);
  vec3 inv = 1.0 / (abs(d) + 1e-6) * sign(d + 1e-9);
  vec3 a = (-uHalf3 - uEye) * inv, b = (uHalf3 - uEye) * inv;
  vec3 mn = min(a, b), mx = max(a, b);
  float t0 = max(max(mn.x, max(mn.y, mn.z)), 0.0), t1 = min(mx.x, min(mx.y, mx.z));
  if (t1 <= t0) discard;
  float j = fract(ign(gl_FragCoord.xy) + uFrame * 0.61803);
  vec3 L = vec3(0.0), T = vec3(1.0);
  float t = t0, least = (t1 - t0) / float(DSTEPS);
  for (int i = 0; i < DSTEPS * 2; i++) {
    float y0 = abs(uEye.y + d.y * t);
    float dt = max(0.25 * least, min(least * 3.0, 0.004 + 0.22 * y0 / max(abs(d.y), 0.15)));
    float ts = t + dt * j;
    if (ts > t1) break;
    vec3 p = uEye + d * ts;
    float r = length(p.xz);
    vec2 uv = clamp(p.xz / uHalf3.xz * 0.5 + 0.5, 0.002, 0.998);
    float lod = clamp(log2(max(dt * sqrt(1.0 - d.y * d.y) * 0.4, ts * uPix) / uTexel), 0.0, 6.0);
    vec3 col = textureLod(uTex, vec2(uv.x * 0.5, uv.y), lod).rgb;
    float dust = textureLod(uTex, vec2(uv.x * 0.5 + 0.5, uv.y), lod).r;
    col *= col;
    float sm = 0.5 * dt * abs(d.y);
    float n = textureLod(uNoise, p * vec3(3.1, 9.0, 3.1), 0.0).r * 0.6 + textureLod(uNoise, p * vec3(9.7, 21.0, 9.7), 0.0).r * 0.4;
    // finer texture appears as you close in, where the map runs out of pixels
    float foot = max(dt * 0.5, ts * uPix);
    float n2 = textureLod(uNoise, p * vec3(33.0, 60.0, 33.0), 0.0).r - 0.5, n3 = textureLod(uNoise, p * vec3(104.0, 160.0, 104.0), 0.0).r - 0.5;
    n += 0.55 * n2 * smoothstep(0.02, 0.006, foot) + 0.45 * n3 * smoothstep(0.007, 0.002, foot);
    float clump = smoothstep(0.30, 0.70, n);
    float h = sqrt(uHeight.x * uHeight.x + sm * sm), hd = sqrt(uHeight.y * uHeight.y + sm * sm);
    float disk = sech2(p.y / h) / (2.0 * h), thin = sech2(p.y / hd) / (2.0 * hd);
    float fade = smoothstep(1.0, 0.86, r / uHalf3.x);
    float m = sqrt(r * r + p.y * p.y / (uBulge.y * uBulge.y));
    vec3 bul = uBulgeCol * uBulge.z * exp(-m / uBulge.x) / (2.0 * uBulge.x);
    float rim = smoothstep(1.0, 0.45, abs(p.y) / uHalf3.y) * smoothstep(1.0, 0.6, r / uHalf3.x); // no hard edge to the glow
    vec3 em = col * disk * fade * (0.62 + 0.76 * clump) + (bul + uBulgeCol * uBulge.w * exp(-m * 2.6)) * rim;
    vec3 kap = vec3(0.66, 0.90, 1.22) * dust * uDust * thin * fade * (0.45 + 1.1 * clump);
    vec3 st = exp(-kap * dt);
    L += T * em * dt * (0.5 + 0.5 * st);
    T *= st;
    t += dt;
  }
  float m = max(L.r, max(L.g, L.b));
  vec3 c = sqrt(L * (1.0 - exp(-m * 1.5)) / max(m, 1e-5));
  gl_FragColor = vec4(c, clamp(1.0 - dot(T, vec3(0.3333)) + min(m, 0.6), 0.0, 1.0)) * uAlpha;
}`

// Individual stars of a cluster
export const MEMBER_VS = `
attribute vec4 tint;
uniform float uDpr; uniform float uPx; uniform float uAlpha; uniform float uGrow;
varying vec3 vColor; varying float vA; varying float vS;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv; gl_Position.z = 0.0;
  float a = tint.a, k = sqrt(uPx / 300.0) * mix(1.0, uGrow, a * a);
  float s = (0.9 + 1.4 * a + 6.5 * a * a * a) * k;
  float show = clamp(s, 1.0, 26.0 * uGrow);
  vA = uAlpha * min(1.0, s * s / (show * show)) * clamp(0.10 + 1.25 * a, 0.0, 1.0);
  vColor = tint.rgb; vS = show * uDpr;
  gl_PointSize = vS;
}`

// Catalogued galaxies: each is a disc (or ball) with its measured size and tilt,
// drawn as the ellipse it presents from here, never thinner than a real disc is.
export const FIELD_VS = `
attribute vec4 place; attribute vec3 axisA; attribute vec3 axisB; attribute vec2 look;
uniform vec3 uCam; uniform float uPxRad; uniform float uAlpha; uniform float uMin;
varying vec2 vQ; varying float vTile; varying float vA; varying vec2 vC; varying float vPx;
void main() {
  vec3 c = place.xyz - uCam;
  float D = max(length(c), 1e-3), R = place.w;
  vec3 v = c / D;
  vec3 a = normalize(axisA), n = normalize(cross(a, axisB)), b = cross(n, a);
  float ball = look.x == 6.0 ? 1.0 : 0.0;
  vec3 m = cross(n, v); float ml = length(m);
  m = ml < 1e-3 ? a : m / ml;
  float thin = mix(max(abs(dot(n, v)), look.x == 7.0 ? 0.24 : 0.13), max(length(axisB), 0.5), ball);
  if (ball > 0.5) m = normalize(a - v * dot(a, v) + 1e-4);
  vec3 q = normalize(cross(v, m));
  float s = R / D * uPxRad;                        // radius in pixels
  float show = max(s, uMin);
  float k = R * show / s;
  vec3 p = c + (m * position.x + q * position.y * mix(thin, 1.0, clamp(uMin * 0.8 / s, 0.0, 1.0))) * k;
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * p, 1.0); gl_Position.z = 0.0;
  // position on the disc itself, so arms keep their real orientation
  vec3 e = cross(n, m);
  float flip = dot(e, q) < 0.0 ? -1.0 : 1.0;
  vec3 w = m * position.x + e * position.y * flip;
  vQ = ball > 0.5 ? position.xy : vec2(dot(w, a), dot(w, b));
  vC = position.xy; vTile = look.x; vPx = s;
  vA = uAlpha * look.y * min(1.0, 0.42 + 0.58 * s * s / (show * show)) * (1.0 - smoothstep(260.0, 900.0, s));
  if (R <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`
export const FIELD_FS = `
precision highp float;
varying vec2 vQ; varying float vTile; varying float vA; varying vec2 vC; varying float vPx;
uniform sampler2D uAtlas;
void main() {
  if (dot(vC, vC) > 1.0) discard;
  vec2 cell = vec2(mod(vTile, 4.0), floor(vTile / 4.0));
  vec2 uv = clamp(vQ * 0.5 + 0.5, 0.01, 0.99);
  float lod = clamp(log2(128.0 / max(vPx, 1.0)), 0.0, 5.0);
  vec3 c = textureLod(uAtlas, vec2((cell.x + uv.x) * 0.25, 1.0 - (cell.y + uv.y) * 0.5), lod).rgb;
  if (vPx < 6.0) c = mix(vec3(0.92, 0.84, 0.74) * exp(-dot(vC, vC) * 3.0), c * 1.5, smoothstep(1.5, 6.0, vPx));
  c *= vA * 1.7;
  gl_FragColor = vec4(c, max(c.r, max(c.g, c.b)) * 0.4);
}`

// Stars, star-forming knots and globular clusters inside a galaxy model
export const GALSTAR_VS = `
attribute vec4 tint;
uniform float uDpr; uniform float uPxRad; uniform float uAlpha; uniform vec3 uEye; uniform float uCount;
varying vec3 vColor; varying float vA; varying float vS;
void main() {
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position.z = 0.0;
  vec3 e = uEye - position; float D = max(length(e), 1e-4);
  float s = (0.0012 + 0.0042 * tint.a * tint.a * tint.a) * uPxRad / D;
  float show = clamp(s, 0.9, 7.0);
  // looking along the disc its dust hides most of them
  float open = abs(e.y) / D, thin = step(abs(position.y), 0.06);
  float seen = mix(1.0, mix(0.14, 1.0, smoothstep(0.03, 0.4, open)), thin);
  vA = uAlpha * seen * clamp(s / show + 0.12, 0.0, 1.0) * (0.22 + 0.78 * tint.a) * smoothstep(0.004, 0.05, D);
  vColor = tint.rgb; vS = show * uDpr;
  gl_PointSize = vS;
}`
