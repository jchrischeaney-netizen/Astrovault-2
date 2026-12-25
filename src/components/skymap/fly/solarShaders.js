// GLSL for the Sun, planets, moons and rings. Every body is one screen-aligned quad
// whose pixels trace a ray to an ellipsoid. Lengths are in units of the body's radius
// and directions are in its own axes: x prime meridian, y 90° east, z north pole.
export const BODY_VS = `
uniform vec4 uBox; varying vec2 vN;
void main() { vN = uBox.xy + position.xy * uBox.zw; gl_Position = vec4(vN, 0.0, 1.0); }`

const HEAD = `
precision highp float; precision highp sampler3D;
varying vec2 vN;
uniform mat3 uRot; uniform vec2 uTan; uniform vec2 uShift; uniform float uPix; uniform float uAlpha; uniform float uTime;
uniform mat3 uAxes; uniform vec3 uEye; uniform sampler3D uNoise;
float n3(vec3 p) { p = mat3(0.36, 0.48, -0.8, -0.8, 0.6, 0.0, 0.48, 0.64, 0.6) * p; return textureLod(uNoise, p, 0.0).r; }
vec3 ray() { return normalize(normalize(uRot * vec3(vN * uTan + uShift, -1.0)) * uAxes); }
`

export const PLANET_FS = HEAD + `
uniform vec3 uShape; uniform vec3 uSun; uniform float uSunR; uniform sampler2D uTex; uniform float uTexW; uniform float uHas; uniform vec3 uCol;
uniform vec4 uAir; uniform float uAirH; uniform vec4 uOcc[3]; uniform float uBump; uniform vec3 uShine;
#ifdef EARTH
uniform sampler2D uNight; uniform sampler2D uCloud; uniform float uCloudTurn; uniform float uExtra;
#endif
#ifdef RINGS
uniform sampler2D uRing; uniform vec2 uRingR; uniform float uRingGain;
vec4 ringAt(float r) { return r < uRingR.x || r > uRingR.y ? vec4(0.0) : texture2D(uRing, vec2((r - uRingR.x) / (uRingR.y - uRingR.x), 0.5)); }
#endif
const float PI = 3.14159265;
vec2 uvOf(vec3 q) { return vec2(0.5 + atan(q.y, q.x) / (2.0 * PI), 0.5 + asin(clamp(q.z, -1.0, 1.0)) / PI); }
// share of the Sun's disc still visible past the bodies that can block it
float eclipse(vec3 p) {
  float f = 1.0;
  for (int i = 0; i < 3; i++) {
    if (uOcc[i].w <= 0.0) continue;
    vec3 w = uOcc[i].xyz - p; float al = dot(w, uSun);
    if (al <= 0.0) continue;
    float pr = length(w - uSun * al), s = max(al * uSunR, 1e-4), R = uOcc[i].w;
    f *= 1.0 - min(1.0, (R * R) / (s * s)) * (1.0 - smoothstep(abs(R - s), R + s, pr));
  }
  return f;
}
void main() {
  vec3 d = ray(), o = uEye / uShape, v = d / uShape;
  float a = dot(v, v), tc = -dot(o, v) / a;
  vec3 q = o + v * tc;                       // closest approach to the centre
  float lq = length(q), h = lq - 1.0, dist = max(tc, 0.0);
  float px = uPix * dist * 1.2;
  float cov = tc > 0.0 ? 1.0 - smoothstep(-px, px, h) : 0.0;
  vec3 col = vec3(0.0); float alpha = cov, tHit = 1e9;
  if (cov > 0.0) {
    float t = tc - sqrt(max(1.0 - lq * lq, 0.0) / a);
    tHit = t;
    vec3 u = normalize(o + v * t), p = u * uShape, n = normalize(u / uShape);
    float mu = clamp(-dot(n, d), 0.0, 1.0), foot = uPix * t / max(mu, 0.18);
    float lod = clamp(log2(max(foot * uTexW / (2.0 * PI), 1e-3)), 0.0, 9.0);
    vec2 uv = uvOf(u);
#ifdef GAS
    // slow turbulence along the cloud bands
    vec3 fl = vec3(u.xy * 3.0, u.z * 14.0);
    float k = smoothstep(0.03, 0.004, foot);
    uv += k * vec2(n3(fl * 0.37 + uTime * 0.002) - 0.5, (n3(fl * 0.61 + 0.4 - uTime * 0.002) - 0.5) * 0.35) * 0.012;
#endif
    vec3 al = mix(uCol, textureLod(uTex, uv, lod).rgb, uHas);
    float grain = (n3(u * 5.3) - 0.5) * smoothstep(0.03, 0.01, foot) + (n3(u * 17.0) - 0.5) * smoothstep(0.012, 0.004, foot) + (n3(u * 53.0) - 0.5) * smoothstep(0.004, 0.0013, foot);
#ifdef ROCK
    al *= 1.0 + grain * 0.16;
    // relief: brightness changes in the map stand in for slopes
    float e = max(1.5 / uTexW, foot / (2.0 * PI)), cl = max(sqrt(1.0 - u.z * u.z), 0.12);
    vec3 L = vec3(0.3, 0.6, 0.1);
    float gx = dot(textureLod(uTex, uv + vec2(e, 0.0), lod).rgb - textureLod(uTex, uv - vec2(e, 0.0), lod).rgb, L);
    float gy = dot(textureLod(uTex, uv + vec2(0.0, e * 2.0), lod).rgb - textureLod(uTex, uv - vec2(0.0, e * 2.0), lod).rgb, L);
    vec3 east = normalize(vec3(-u.y, u.x, 1e-5)), north = cross(u, east);
    vec3 g2 = vec3(n3(u * 11.0) - n3(u * 11.0 + 0.09), n3(u * 11.0 + 0.3) - n3(u * 11.0 + 0.39), n3(u * 11.0 + 0.7) - n3(u * 11.0 + 0.79)) * smoothstep(0.02, 0.004, foot);
    n = normalize(n - (east * gx + north * gy) * uBump * uHas * smoothstep(1.0, 0.75, abs(u.z)) + g2 * 0.22);
#endif
    float m0 = dot(n, uSun), flat0 = dot(normalize(u / uShape), uSun);
    float shade = eclipse(p);
#ifdef RINGS
    float ts = -p.z / (abs(uSun.z) < 1e-4 ? 1e-4 : uSun.z);
    if (ts > 0.0) shade *= 1.0 - 0.82 * ringAt(length(p.xy + uSun.xy * ts)).a;
#endif
    float day = smoothstep(-0.02 - uSunR, 0.05 + uSunR, flat0);
    al *= al;
    vec3 lit;
#ifdef ROCK
    float mm = max(m0, 0.0);
    lit = al * day * shade * (0.95 * mm / (mm + mu + 0.10) + 1.0 * mm) * 1.28;
#else
    float soft = smoothstep(-0.10 - uAir.w * 0.12, 1.0, m0);
    lit = al * day * shade * pow(soft, 1.25) * 1.75 * (0.55 + 0.45 * pow(mu, 0.55));
#endif
#ifdef EARTH
    float sea = smoothstep(0.02, 0.10, al.b - al.r * 0.9) * (1.0 - smoothstep(0.10, 0.35, al.g));
    vec3 hv = normalize(uSun - d);
    vec2 cu = uv + vec2(uCloudTurn, 0.0);
    float cloud = textureLod(uCloud, cu, lod).r * uExtra, cs = textureLod(uCloud, cu - vec2(dot(uSun, vec3(-u.y, u.x, 0.0)), uSun.z) * 0.0025, lod + 0.5).r * uExtra;
    lit = al * day * shade * max(m0, 0.0) * 2.5 * (1.0 - 0.55 * cs);
    lit += sea * day * shade * (1.0 - cloud) * vec3(1.0, 0.88, 0.70) * (pow(max(dot(n, hv), 0.0), 160.0) * 0.75 + pow(max(dot(n, hv), 0.0), 22.0) * 0.06);
    lit = mix(lit, vec3(1.0, 0.99, 0.97) * day * shade * (max(m0, 0.0) * 1.6 + 0.02), smoothstep(0.05, 0.85, cloud) * 0.94);
    vec3 warm = vec3(1.0, 0.55, 0.28) * smoothstep(0.20, 0.0, abs(flat0 - 0.03)) * 0.20 * day; lit += warm * (0.3 + cloud);
    vec3 nt = textureLod(uNight, uv, lod).rgb * uExtra;
    lit += nt * nt * vec3(1.0, 0.80, 0.52) * 2.2 * (1.0 - smoothstep(-0.12, 0.05, flat0)) * (1.0 - cloud * 0.75);
#endif
    lit += al * (uShine + 0.0035);
    // air seen edge-on brightens towards the limb
    float limb = pow(1.0 - mu, 3.2) * uAir.w;
    lit = mix(lit, uAir.rgb * uAir.rgb * smoothstep(-0.18, 0.35, flat0) * shade * 1.5, clamp(limb, 0.0, 0.92));
    col = sqrt(1.0 - exp(-lit * 1.35)) * cov;
  }
  // the thin glow of air just outside the disc
  if (uAir.w > 0.0 && tc > 0.0 && h > -px) {
    float g = exp(-max(h, 0.0) / uAirH) * uAir.w * smoothstep(-0.25, 0.4, dot(q / lq, uSun)) * (1.0 - cov);
    col += uAir.rgb * g; alpha = max(alpha, g * 0.6);
  }
#ifdef RINGS
  float tr = -uEye.z / (abs(d.z) < 1e-6 ? 1e-6 : d.z);
  if (tr > 0.0) {
    vec3 r3 = uEye + d * tr; float rr = length(r3.xy);
    vec4 R = ringAt(rr);
    if (R.a > 0.002) {
      // the planet's shadow across the rings
      vec3 so = r3 / uShape, sv = uSun / uShape; float sa = dot(sv, sv), sc = -dot(so, sv) / sa;
      float sh = sc > 0.0 ? smoothstep(-0.012, 0.012, length(so + sv * sc) - 1.0) : 1.0;
      float same = step(0.0, uEye.z * uSun.z), tilt = clamp(abs(uSun.z) * 3.0, 0.35, 1.0);
      // lit side shines; from behind, only thin parts let light through
      float br = mix(0.55 * (1.0 - R.a) + 0.10, 1.0, same) * tilt * uRingGain;
      float fwd = pow(max(dot(d, uSun), 0.0), 8.0) * (1.0 - R.a) * 0.9;
      float opa = smoothstep(0.0, 0.006, abs(uEye.z) / length(uEye)) * clamp(R.a / mix(1.0, max(abs(d.z), 0.12), 0.55), 0.0, 1.0);
      vec3 rc = sqrt(R.rgb * R.rgb * (br + fwd) * (0.03 + 0.97 * sh) * 1.25) * opa;
      if (tr < tHit) { col = col * (1.0 - opa) + rc; alpha = alpha * (1.0 - opa) + opa; }
      else { col += rc * (1.0 - alpha); alpha += opa * (1.0 - alpha); }
    }
  }
#endif
  gl_FragColor = vec4(col, alpha) * uAlpha;
}`

export const SUN_FS = HEAD + `
void main() {
  vec3 d = ray(); float tc = -dot(uEye, d);
  vec3 q = uEye + d * tc; float lq = length(q), h = lq - 1.0, px = uPix * max(tc, 0.0) * 1.2;
  if (tc < 0.0) discard;
  float cov = 1.0 - smoothstep(-px, px, h);
  vec3 col = vec3(0.0); float t = uTime;
  if (cov > 0.0) {
    vec3 u = normalize(uEye + d * (tc - sqrt(max(1.0 - lq * lq, 0.0))));
    float mu = clamp(-dot(u, d), 0.0, 1.0), foot = uPix * tc;
    vec3 w = u + (vec3(n3(u * 0.7 + t * 0.0012), n3(u * 0.7 + 0.3), n3(u * 0.7 + 0.6 - t * 0.001)) - 0.5) * 0.25;
    float big = n3(w * 0.55 + t * 0.0007), mid = n3(w * 1.7 - t * 0.0016), sm = n3(w * 5.1 + t * 0.003);
    float gr = n3(u * 14.0 + t * 0.006) * smoothstep(0.02, 0.006, foot) + 0.5 * (1.0 - smoothstep(0.02, 0.006, foot));
    float fine = n3(u * 43.0 - t * 0.008) * smoothstep(0.006, 0.0015, foot) + 0.5 * (1.0 - smoothstep(0.006, 0.0015, foot));
    float f = big * 0.42 + mid * 0.30 + sm * 0.16 + gr * 0.17 + fine * 0.10;
    float belt = smoothstep(0.62, 0.30, abs(abs(u.z) - 0.30) * 1.6);
    float fil = pow(1.0 - abs(mid * 2.0 - 1.0), 6.0) * belt;           // bright magnetic threads
    // spots: small dark cores with greyer edges, in a few active groups near the equator
    float grp = smoothstep(0.60, 0.70, n3(u * 1.15 + 0.17)) * belt, sp = n3(u * 9.0 + 0.4) * 0.7 + n3(u * 21.0) * 0.3;
    float spot = smoothstep(0.655, 0.70, sp) * grp, pen = smoothstep(0.60, 0.645, sp) * grp;
    float I = mix(0.42, 1.0, pow(mu, 0.55)) * (0.55 + 0.95 * f) + fil * 0.16;
    I *= 1.0 - 0.40 * pen - 0.42 * spot;
    col = mix(vec3(0.72, 0.13, 0.01), vec3(1.0, 0.50, 0.08), smoothstep(0.25, 0.75, I));
    col = mix(col, vec3(1.0, 0.86, 0.46), smoothstep(0.70, 1.12, I));
    col = mix(col, vec3(1.0, 0.98, 0.90), smoothstep(1.05, 1.5, I));
    col += vec3(1.0, 0.36, 0.05) * pow(1.0 - mu, 5.0) * 0.55;
    col *= cov;
  }
  // corona: streamers that follow the direction from the centre
  vec3 e = q / max(lq, 1e-4); float hh = max(h, 0.0);
  float st = n3(e * 0.95 + t * 0.0006) * 0.6 + n3(e * 2.7 - t * 0.001) * 0.4;
  float fade = smoothstep(6.0, 2.4, lq);
  float cor = (exp(-hh * 9.0) * 0.75 + exp(-hh * 2.2) * 0.42 * smoothstep(0.25, 0.8, st) + 0.10 * exp(-hh * 0.9)) * fade;
  float loopy = smoothstep(0.60, 0.78, n3(e * 3.9 + vec3(0.0, 0.0, hh * 5.0) + t * 0.002)) * exp(-hh * 26.0);
  vec3 out3 = mix(vec3(1.0, 0.80, 0.50), vec3(1.0, 0.45, 0.14), exp(-hh * 5.0)) * cor + vec3(1.0, 0.28, 0.10) * loopy * 0.9;
  col += out3 * (1.0 - cov);
  gl_FragColor = vec4(col, max(cov, min(cor, 0.6))) * uAlpha;
}`

// The dazzle of the Sun from afar, and dots for worlds too small to see
export const GLARE_FS = `
precision highp float; varying vec2 vN; uniform vec4 uBox; uniform vec3 uTint; uniform float uAlpha; uniform float uCore; uniform float uStar;
void main() {
  vec2 p = (vN - uBox.xy) / uBox.zw; float r = length(p);
  if (r > 1.0) discard;
  float edge = 1.0 - r; edge *= edge;
  float core = smoothstep(uCore * 1.25, uCore * 0.75, r);
  float g = uCore * uCore / (r * r + uCore * uCore) * 0.75 * edge;
  float ang = atan(p.y, p.x);
  float ray = pow(abs(cos(ang * 3.0 + 0.4)), 60.0) * 0.22 * uStar * exp(-r * 5.0) * edge;
  vec3 c = mix(uTint, vec3(1.0), 0.55 * core + 0.4 * exp(-r / uCore * 0.7)) * (core + g + ray);
  gl_FragColor = vec4(c, core * 0.85) * uAlpha;
}`

// your own photo of the Sun, Moon or a planet, lined up with the real disc
export const PHOTO_FS = `
precision highp float; varying vec2 vN; uniform vec4 uBox; uniform sampler2D uTex; uniform vec4 uDisc; uniform float uSpan; uniform float uAlpha; uniform float uSolid;
void main() {
  vec2 p = (vN - uBox.xy) / uBox.zw; float r = length(p);
  if (r > 1.0) discard;
  vec2 uv = uDisc.xy + p * uSpan * uDisc.zw;      // disc centre and radius in the photo
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) discard;
  vec3 c = max(texture2D(uTex, uv).rgb - 0.035, 0.0) * 1.036;
  float m = 1.0 - smoothstep(0.86, 1.0, r), inside = 1.0 - smoothstep(0.96, 1.02, r * uSpan);
  gl_FragColor = vec4(c * m, max(inside, max(c.r, c.g)) * m * uSolid) * uAlpha;
}`

// Orbits: ribbons a set number of pixels wide
export const ORBIT_VS = `
attribute vec3 from; attribute vec3 to; attribute vec4 tint;
uniform vec2 uView; uniform float uWide; uniform float uAlpha; varying vec4 vT; varying float vS;
void main() {
  vec4 a = viewMatrix * vec4(from, 0.0), b = viewMatrix * vec4(to, 0.0);
  float nz = -1e-9; vT = tint * vec4(1.0, 1.0, 1.0, uAlpha); vS = position.y;
  if (a.z > nz && b.z > nz) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  if (a.z > nz) a.xyz = mix(b.xyz, a.xyz, (nz - b.z) / (a.z - b.z));
  if (b.z > nz) b.xyz = mix(a.xyz, b.xyz, (nz - a.z) / (b.z - a.z));
  vec4 ca = projectionMatrix * vec4(a.xyz, 1.0), cb = projectionMatrix * vec4(b.xyz, 1.0);
  vec2 sa = ca.xy / ca.w * uView, sb = cb.xy / cb.w * uView, dir = sb - sa; float l = length(dir);
  dir = l > 1e-5 ? dir / l : vec2(1.0, 0.0);
  vec2 s = (position.x < 0.0 ? sa : sb) + vec2(-dir.y, dir.x) * position.y * uWide;
  gl_Position = vec4(s / uView, 0.0, 1.0);
}`
export const ORBIT_FS = `precision highp float; varying vec4 vT; varying float vS; void main() { float a = vT.a * (1.0 - smoothstep(0.35, 1.0, abs(vS))); gl_FragColor = vec4(vT.rgb * a, a * 0.2); }`

// Asteroids and Kuiper belt objects: typical orbits, moving at the right speed
export const BELT_VS = `
attribute vec4 orb; attribute vec4 orb2;
uniform vec3 uCam; uniform mat3 uEcl; uniform float uYears; uniform float uDpr; uniform float uAlpha; uniform float uPxRad;
varying vec3 vColor; varying float vA; varying float vS;
void main() {
  float a = orb.x, e = orb.y, inc = orb.z, node = orb.w, w = orb2.x;
  float M = orb2.y + mod(uYears / pow(a, 1.5), 1.0) * 6.2831853;
  float nu = M + 2.0 * e * sin(M) + 1.25 * e * e * sin(2.0 * M), r = a * (1.0 - e * e) / (1.0 + e * cos(nu)), th = nu + w;
  vec3 p = r * vec3(cos(node) * cos(th) - sin(node) * sin(th) * cos(inc), sin(node) * cos(th) + cos(node) * sin(th) * cos(inc), sin(th) * sin(inc));
  vec3 c = uEcl * p - uCam; float D = length(c);
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * c, 1.0); gl_Position.z = 0.0;
  vA = uAlpha * orb2.w * smoothstep(0.0, 0.15, D); vS = (1.0 + 0.9 * orb2.z) * uDpr;
  vColor = mix(vec3(0.80, 0.70, 0.58), vec3(0.62, 0.74, 0.95), step(20.0, a));
  gl_PointSize = vS;
}`
