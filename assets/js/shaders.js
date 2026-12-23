/** GLSL sources for the sky renderer (WebGL2 / GLSL ES 3.00). */

export const VERTEX = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

/** Bakes tileable noise into one slice of a 3D texture: r = billows, g/b = erosion, a = smooth. */
export const NOISE = `#version 300 es
precision highp float;
uniform float uSlice;
uniform float uSize;
out vec4 outColor;

vec3 hash3(vec3 p) {
  uvec3 q = uvec3(ivec3(p) + 4096) * uvec3(1597334673u, 3812015801u, 2798796415u);
  uint n = q.x ^ q.y ^ q.z;
  uvec3 r = n * uvec3(1597334673u, 3812015801u, 2798796415u);
  r ^= r >> 15u;
  return vec3(r) / 4294967295.0;
}

float worley(vec3 p, float freq) {
  p *= freq;
  vec3 id = floor(p), f = fract(p);
  float d = 1.0;
  for (int x = -1; x <= 1; x++)
  for (int y = -1; y <= 1; y++)
  for (int z = -1; z <= 1; z++) {
    vec3 o = vec3(x, y, z);
    vec3 r = o + hash3(mod(id + o, freq)) - f;
    d = min(d, dot(r, r));
  }
  return 1.0 - sqrt(d);
}

float gradient(vec3 p, float freq) {
  p *= freq;
  vec3 i = floor(p), f = fract(p);
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float v[8];
  for (int k = 0; k < 8; k++) {
    vec3 o = vec3(k & 1, (k >> 1) & 1, (k >> 2) & 1);
    v[k] = dot(hash3(mod(i + o, freq)) * 2.0 - 1.0, f - o);
  }
  return mix(
    mix(mix(v[0], v[1], u.x), mix(v[2], v[3], u.x), u.y),
    mix(mix(v[4], v[5], u.x), mix(v[6], v[7], u.x), u.y), u.z);
}

float worleyFbm(vec3 p, float freq) {
  return worley(p, freq) * 0.625 + worley(p, freq * 2.0) * 0.25 + worley(p, freq * 4.0) * 0.125;
}

void main() {
  vec3 p = vec3(gl_FragCoord.xy, uSlice + 0.5) / uSize;
  float smooth4 = gradient(p, 4.0) + gradient(p, 8.0) * 0.5 + gradient(p, 16.0) * 0.25;
  float billow = worleyFbm(p, 4.0);
  float perlin = clamp(smooth4 * 0.6 + 0.5, 0.0, 1.0);
  outColor = vec4(
    clamp(mix(perlin, billow, 0.62), 0.0, 1.0),
    worleyFbm(p, 6.0),
    worleyFbm(p, 12.0),
    clamp((gradient(p, 3.0) + gradient(p, 6.0) * 0.4) * 0.75 + 0.5, 0.0, 1.0));
}`;

/**
 * Raymarches the cloud deck at low resolution. The volume is split at the depth
 * of the title: everything nearer goes to outFront, everything behind to outBack.
 */
export const CLOUDS = `#version 300 es
precision highp float;
precision highp sampler3D;
uniform sampler3D uNoise;
uniform sampler2D uPrevFront;
uniform sampler2D uPrevBack;
uniform vec2 uRes;
uniform vec2 uLook;
uniform float uTime, uFrame, uDeck, uTravel, uPitch, uNight, uAurora, uBlend, uSteps;
layout(location = 0) out vec4 outFront;
layout(location = 1) out vec4 outBack;

const float FOCAL = 1.15;
const float SPLIT = 5.2;
const float FAR = 46.0;

float deckTop(vec2 xz) {
  float n = texture(uNoise, vec3(xz * 0.017, 0.37)).a;
  // Isolated cumulus towers, kept away from the camera so they never block the title.
  float tower = smoothstep(0.52, 0.74, texture(uNoise, vec3(xz * 0.0125 + 0.23, 0.81)).a);
  float distant = smoothstep(7.0, 15.0, uTravel - xz.y);
  return uDeck + (n - 0.5) * 2.2 + tower * distant * mix(4.6, 1.2, uNight);
}

/** Signed density: negative values say roughly how far away the next cloud surface is. */
float density(vec3 p, bool fine) {
  vec3 q = p + vec3(uTime * 0.05, 0.0, -uTravel);
  float above = deckTop(q.xz) - p.y;
  if (above < -1.9) return above;
  float billow = texture(uNoise, q * vec3(0.085, 0.10, 0.085)).r;
  float lump = texture(uNoise, q * 0.21 + 0.37).r;
  float d = above * 0.95 + (billow - 0.5) * 3.6 + (lump - 0.5) * 1.5;
  if (fine && d > -0.05 && d < 1.3) {
    vec3 w = q + vec3(0.0, -uTime * 0.03, 0.0);
    float e = texture(uNoise, w * 0.47).g * 0.62 + texture(uNoise, w * 1.13).b * 0.38;
    d -= (1.0 - e) * 1.05 * (1.0 - clamp(d, 0.0, 1.0) * 0.7);
  }
  return d;
}

float phase(float c, float g) {
  float g2 = g * g;
  return (1.0 - g2) / pow(1.0 + g2 - 2.0 * g * c, 1.5);
}

vec3 auroraLight(vec3 rd, float jitter) {
  if (rd.y < 0.01) return vec3(0.0);
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 22; i++) {
    float k = (float(i) + jitter) / 22.0;
    float t = (0.75 + k * 0.85) / (rd.y + 0.16);
    vec2 p = rd.xz * t;
    float warp = texture(uNoise, vec3(p * 0.09, uTime * 0.004)).a - 0.5;
    float n = texture(uNoise, vec3(p.x * 0.085 + warp * 0.22, p.y * 0.052 + 0.31, uTime * 0.006)).a;
    float band = smoothstep(0.085, 0.0, abs(n - 0.5));
    float rays = 0.15 + 1.7 * smoothstep(0.3, 0.75, texture(uNoise, vec3(p.x * 0.95 + warp, p.y * 0.3, uTime * 0.02)).a);
    vec3 tint = mix(vec3(0.08, 0.92, 0.66), vec3(0.42, 0.28, 0.95), smoothstep(0.1, 0.85, k));
    sum += tint * band * rays * exp(-k * 2.6) * smoothstep(0.0, 0.08, k);
  }
  sum *= 0.13 * smoothstep(0.02, 0.22, rd.y);
  // Soft ceiling, so white type stays readable even in front of the brightest curtain.
  return (1.0 - exp(-sum * 1.5)) * 0.56;
}

void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec2 p = uv - 0.5;
  p.x *= uRes.x / uRes.y;
  vec3 rd = normalize(vec3(p.x + uLook.x, p.y + uPitch + uLook.y, -FOCAL));

  float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float jitter = fract(ign + uFrame * 0.61803399);

  vec3 sun = normalize(mix(vec3(-0.62, 0.55, -0.1), vec3(0.35, 0.6, -0.5), uNight));
  float c = dot(rd, sun);
  float ph = mix(phase(c, -0.15), phase(c, 0.55), 0.4);

  vec3 key = mix(vec3(3.1, 3.0, 2.9), vec3(0.15, 0.23, 0.42), uNight);
  vec3 skyFill = mix(vec3(0.50, 0.72, 1.12), vec3(0.018, 0.036, 0.095), uNight);
  vec3 lowFill = mix(vec3(0.22, 0.42, 0.92), vec3(0.006, 0.013, 0.042), uNight);
  vec3 haze = mix(vec3(0.30, 0.56, 0.96), vec3(0.05, 0.11, 0.24), uNight);
  vec3 glow = vec3(0.02, 0.16, 0.13) * uAurora;

  vec4 front = vec4(0.0), back = vec4(0.0);
  float tFront = 1.0, tBack = 1.0;
  float ceiling = uDeck + 7.0;

  float t = 0.5;
  float grow = 3.4 / uSteps;
  t += t * grow * jitter;

  for (float i = 0.0; i < uSteps; i++) {
    vec3 pos = rd * t;
    if (t > FAR || (rd.y > 0.0 && pos.y > ceiling)) break;
    float base = max(0.035, t * grow);
    float raw = density(pos, true);
    // Stride through clear air, take fine steps close to and inside the clouds.
    float dt = raw < 0.0 ? base * (1.0 + min(-raw, 1.6) * 1.8) : base * 0.62;
    if (raw > 0.0) {
      float d = min(raw * 1.6, 1.0);
      float depth = 0.0, ls = 0.11;
      vec3 lp = pos;
      for (int j = 0; j < 5; j++) {
        lp += sun * ls * (0.75 + 0.5 * jitter);
        depth += clamp(density(lp, j < 2), 0.0, 1.0) * ls;
        ls *= 1.75;
      }
      float direct = exp(-depth * 3.4) * 0.8 + exp(-depth * 0.8) * 0.2;
      float powder = 1.0 - 0.4 * exp(-d * 4.0);
      float lift = clamp((pos.y - uDeck) * 0.42 + 0.55, 0.0, 1.0);
      vec3 lit = key * direct * powder * ph + mix(lowFill, skyFill + glow, lift) * (0.55 + 0.45 * exp(-depth));
      lit = 1.0 - exp(-lit * mix(1.35, 1.0, uNight));
      float far = max(0.0, t - SPLIT * 0.75);
      lit = mix(lit, haze, 1.0 - exp(-far * mix(0.075, 0.04, uNight)));
      float a = 1.0 - exp(-d * dt * 11.0);
      a *= smoothstep(0.5, 1.6, t) * (1.0 - smoothstep(FAR * 0.55, FAR, t));
      if (t < SPLIT) {
        front.rgb += lit * a * tFront;
        tFront *= 1.0 - a;
        if (tFront < 0.01) break;
      } else {
        back.rgb += lit * a * tBack;
        tBack *= 1.0 - a;
        if (tBack < 0.01) break;
      }
    }
    t += dt;
  }
  front.a = 1.0 - tFront;
  back.a = 1.0 - tBack;
  if (uAurora > 0.001) back.rgb += auroraLight(rd, jitter) * uAurora * tBack;

  outFront = mix(texture(uPrevFront, uv), front, uBlend);
  outBack = mix(texture(uPrevBack, uv), back, uBlend);
}`;

/** One texel per glyph cell: how strongly the code layer is exposed there. Decays over time. */
export const REVEAL = `#version 300 es
precision highp float;
uniform sampler2D uPrev;
uniform vec2 uFrom, uTo;
uniform float uRadius, uStrength, uDecay;
out vec4 outColor;

void main() {
  float v = texelFetch(uPrev, ivec2(gl_FragCoord.xy), 0).r - uDecay;
  vec2 p = gl_FragCoord.xy;
  vec2 ab = uTo - uFrom;
  float h = clamp(dot(p - uFrom, ab) / max(dot(ab, ab), 1e-4), 0.0, 1.0);
  float d = length(p - uFrom - ab * h) / uRadius;
  v = max(v, uStrength * (1.0 - smoothstep(0.25, 1.0, d)));
  outColor = vec4(clamp(v, 0.0, 1.0), 0.0, 0.0, 1.0);
}`;

/** Full resolution: sky, stars, back clouds, title, front clouds, code layer, fog. */
export const COMPOSITE = `#version 300 es
precision highp float;
precision highp sampler3D;
uniform sampler3D uNoise;
uniform sampler2D uFront, uBack, uTitle, uGlyphs, uReveal;
uniform vec2 uSize;
uniform vec4 uTitleRect;
uniform float uDpr, uTime, uCell, uGlyphCount, uCodeEnd;
uniform float uFogIn, uFogOut, uNightLine, uFogEdge;
out vec4 outColor;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

vec3 daySky(float y) {
  vec3 c = mix(vec3(0.020, 0.165, 0.620), vec3(0.075, 0.345, 0.870), smoothstep(0.0, 0.5, y));
  return mix(c, vec3(0.42, 0.70, 1.0), smoothstep(0.45, 0.95, y));
}

vec3 nightSky(float y) {
  vec3 c = mix(vec3(0.004, 0.008, 0.035), vec3(0.016, 0.040, 0.120), smoothstep(0.0, 0.55, y));
  return mix(c, vec3(0.05, 0.12, 0.27), smoothstep(0.5, 0.85, y));
}

float stars(vec2 px) {
  float sum = 0.0;
  for (int i = 0; i < 2; i++) {
    float size = i == 0 ? 46.0 : 19.0;
    vec2 g = px / size + float(i) * 17.3;
    vec2 id = floor(g);
    float h = hash(id);
    if (h < 0.55) continue;
    vec2 c = vec2(hash(id + 3.1), hash(id + 7.7)) * 0.7 + 0.15;
    float r = (i == 0 ? 1.25 : 0.6) * (0.5 + hash(id + 1.9) * 0.6);
    float d = length((fract(g) - c) * size);
    float twinkle = 0.65 + 0.35 * sin(uTime * (0.6 + h * 1.8) + h * 90.0);
    sum += smoothstep(r + 0.7, r - 0.5, d) * twinkle * (i == 0 ? 1.0 : 0.5);
  }
  return sum;
}

float glyph(vec2 px, vec2 cell, float level) {
  float n = floor(clamp(level, 0.0, 0.999) * uGlyphCount);
  vec2 f = fract(px / uCell);
  return texture(uGlyphs, vec2((n + f.x) / uGlyphCount, f.y)).r;
}

float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }

void main() {
  vec2 px = vec2(gl_FragCoord.x, uSize.y * uDpr - gl_FragCoord.y) / uDpr;
  vec2 uv = vec2(px.x, uSize.y - px.y) / uSize;
  float y = px.y / uSize.y;

  float night = step(uNightLine, y);
  vec3 sky = mix(daySky(y), nightSky(y), night);

  vec2 cell = floor(px / uCell);
  float exposure = texelFetch(uReveal, ivec2(cell), 0).r;
  // The code layer belongs to the opening section and scatters out just below it.
  exposure *= smoothstep(uCodeEnd + 130.0, uCodeEnd, cell.y * uCell);
  float code = step(hash(cell + 0.5) * 0.8 + 0.12, exposure);

  vec2 center = (cell + 0.5) * uCell / uSize;
  center.y = 1.0 - center.y;
  vec4 front = texture(uFront, center), back = texture(uBack, center);
  bool coded = code > 0.5 && front.a + back.a > 0.12;
  if (coded) {
    float flicker = (hash(cell + floor(uTime * 5.0 + hash(cell) * 5.0)) - 0.5) * 0.16;
    float gain = mix(1.0, 2.6, night);
    vec3 ink = mix(vec3(1.0), vec3(0.62, 0.95, 0.92), night);
    float fl = front.a * (luma(front.rgb / max(front.a, 0.001)) * gain * 1.5 - 0.42 * (1.0 - night) + flicker);
    float bl = back.a * (luma(back.rgb / max(back.a, 0.001)) * gain * 1.35 - 0.42 * (1.0 - night) + flicker);
    sky = mix(sky, mix(vec3(0.015, 0.10, 0.46), vec3(0.004, 0.014, 0.05), night), 0.8);
    float hidden = smoothstep(0.35, 0.6, front.a);
    front = vec4(ink, 1.0) * glyph(px, cell, fl) * step(0.06, front.a);
    back = vec4(ink * 0.8, 1.0) * glyph(px, cell, bl) * step(0.06, back.a) * 0.75 * (1.0 - hidden);
  } else {
    front = texture(uFront, uv);
    back = texture(uBack, uv);
  }

  // The valley behind the title lies in blue shade, which keeps the white letters readable on any cloud.
  float titleTop = uTitleRect.y - uTitleRect.w * 0.2;
  float titleEnd = uTitleRect.y + uTitleRect.w * 0.85;
  float away = max(max(titleTop - px.y, px.y - titleEnd), 0.0);
  float shade = smoothstep(uTitleRect.w * 0.95, 0.0, away) * (1.0 - night);
  if (!coded) back.rgb *= mix(vec3(1.0), vec3(0.17, 0.43, 0.94), shade * 0.94);

  vec3 col = sky;
  if (night > 0.5) col += vec3(0.78, 0.88, 1.0) * stars(px) * smoothstep(0.9, 0.4, y);
  col = col * (1.0 - back.a) + back.rgb;

  vec2 q = (px - uTitleRect.xy) / uTitleRect.zw;
  if (q.x > 0.0 && q.x < 1.0 && q.y > 0.0 && q.y < 1.0) {
    float mask = texture(uTitle, q).a;
    col = mix(col, vec3(1.0), mask);
  }
  col = col * (1.0 - front.a) + front.rgb;

  vec2 drift = px / 1500.0 + vec2(uTime * 0.004, 0.0);
  vec2 warp = vec2(texture(uNoise, vec3(drift, 0.1)).a, texture(uNoise, vec3(drift, 0.6)).a) - 0.5;
  vec2 m = px / 1300.0 + warp * 0.12;
  float n = texture(uNoise, vec3(m, uTime * 0.006)).a * 0.56
    + texture(uNoise, vec3(m * 2.1 + 0.4, uTime * 0.009 + 0.3)).a * 0.29
    + texture(uNoise, vec3(m * 4.7, uTime * 0.012 + 0.7)).a * 0.15;
  n = smoothstep(0.30, 0.70, n);
  float edge = uFogEdge * 0.5;
  float enter = smoothstep(0.0, edge, y - uFogIn - (1.0 - n) * edge);
  float leave = smoothstep(0.0, edge, y - uFogOut - (1.0 - n) * edge);
  float fog = enter * (1.0 - leave);
  vec3 mist = mix(vec3(0.835, 0.905, 0.985), vec3(0.985, 0.992, 1.0), smoothstep(0.15, 0.8, n));
  if (code > 0.5) mist = mix(mist, vec3(0.10, 0.35, 0.90), glyph(px, cell, n * 0.9) * 0.26);
  // Thin fog over the night sky picks up moonlight instead of turning grey.
  mist = mix(mist, vec3(0.16, 0.33, 0.72), leave * night * smoothstep(1.0, 0.35, fog));
  col = mix(col, mist, fog);

  col += (hash(gl_FragCoord.xy + fract(uTime)) - 0.5) / 160.0;
  outColor = vec4(col, 1.0);
}`;
