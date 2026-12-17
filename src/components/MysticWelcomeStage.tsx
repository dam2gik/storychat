import React, { useEffect, useRef } from "react";
import { Plus, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";

interface MysticWelcomeStageProps {
  onCreateBook: () => void;
}

const BG_VERT = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

// Serene Classical Temple Sanctum (Stationary, Centered Warm Golden Soul Flame):
// - Camera rests quietly in the center aisle (no sliding treadmill motion).
// - Graceful classical fluted marble columns with Attic torus bases, smooth tapered shafts,
//   sculpted capitals, and clean semicircular stone arches framing the dark sanctum.
// - Single centered warm amber-gold flame light source with soft optical bloom.
// - Clicking triggers a golden spark burst that floods the surrounding columns & floor with warm light!
const BG_FRAG = `
precision highp float;

varying vec2 v_uv;
uniform vec2 u_res;
uniform float u_time;
uniform vec2 u_mouse;
uniform float u_hover;
uniform float u_ignition;   // 0.0 pitch-dark kindling ember -> 1.0 full warm flame
uniform float u_burst;      // 0..1 intense warm light surge when clicked/opened
uniform vec2 u_burstPos;    // click UV for subtle local flash

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.53);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 m = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p = m * p * 2.04 + vec2(3.1, 1.7);
    a *= 0.5;
  }
  return v;
}

float sdBox(vec3 p, vec3 b) {
  vec3 q = abs(p) - b;
  return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0);
}

float sdTorus(vec3 p, vec2 t) {
  vec2 q = vec2(length(p.xz) - t.x, p.y);
  return length(q) - t.y;
}

float sdCappedCylinder(vec3 p, float h, float r) {
  vec2 d = abs(vec2(length(p.xz), p.y)) - vec2(r, h);
  return min(max(d.x, d.y), 0.0) + length(max(d, 0.0));
}

// Single serene, warm golden-amber flame anchored cleanly at center
vec3 goldenSoulFlame(vec2 q, float size, float t, float power) {
  float distQ = length(q);
  if (distQ > size * 7.5) return vec3(0.0);
  vec2 p = q / max(size, 0.001);

  float rise = clamp(p.y + 0.42, 0.0, 3.0);
  p.x += sin(t * 2.0 + p.y * 2.1) * 0.065 * rise;

  vec2 nUv = vec2(p.x * 1.35, p.y * 0.96 - t * 1.55);
  float n1 = fbm(nUv);
  float n2 = fbm(nUv * 1.9 + vec2((n1 - 0.5) * 1.2, -t * 1.1));

  float widthTaper = mix(0.86, 2.55, smoothstep(-0.35, 1.85, p.y));
  vec2 fp = vec2(
    p.x * widthTaper + (n1 - 0.5) * (0.30 + rise * 0.46),
    (p.y - 0.25) * 0.58
  );
  float d = length(fp) - 0.42 - (n2 - 0.5) * (0.34 + rise * 0.26);

  float body = (1.0 - smoothstep(-0.22, 0.64, d)) * smoothstep(-0.76, -0.10, p.y);
  float tongues = (1.0 - smoothstep(-0.18, 0.36, d - (n2 - 0.45) * 0.32))
                * smoothstep(-0.24, 0.34, p.y)
                * (1.0 - smoothstep(0.55, 2.30, p.y));

  float orbDist = length(vec2(p.x * 1.06, (p.y + 0.04) * 1.0));
  float orbCore = exp(-orbDist * 2.9);
  float hotHeart = exp(-orbDist * 6.2);

  // Smooth optical light-source bloom & soft horizontal anamorphic streak
  float tightHalo = exp(-distQ / max(size * 1.35, 0.001));
  float wideBloom = exp(-distQ / max(size * 3.8, 0.001));
  float anamorphic = exp(-abs(q.y) / max(size * 0.14, 0.001)) * exp(-abs(q.x) / max(size * 3.0, 0.001));

  float flicker = 0.92 + 0.08 * (0.65 * sin(t * 4.4) + 0.35 * cos(t * 7.3 + 1.1));

  vec3 deepAmber   = vec3(0.80, 0.40, 0.10);
  vec3 lanternGold = vec3(1.00, 0.73, 0.28);
  vec3 softHoney   = vec3(1.00, 0.87, 0.56);
  vec3 warmCream   = vec3(1.00, 0.97, 0.89);

  vec3 c = vec3(0.0);
  c += deepAmber * wideBloom * 0.25;
  c += lanternGold * tightHalo * 0.34;
  c += mix(deepAmber, lanternGold, smoothstep(0.15, 0.85, n2)) * body * 0.86;
  c += mix(lanternGold, softHoney, 0.55) * tongues * 0.72;
  c += softHoney * orbCore * 0.94;
  c += warmCream * hotHeart * 1.25;
  c += mix(lanternGold, warmCream, 0.52) * anamorphic * 0.44;

  return c * flicker * power;
}

// Clean, Graceful Classical Temple Colonnade SDF (Lipschitz-safe, zero distorted artifacts):
// - Polished marble floor at y = -1.65
// - Symmetrical rows of slender fluted Corinthian/Ionic columns with Attic torus bases & capitals
// - Clean semicircular arches & coffered barrel vault overhead
vec2 mapScene(vec3 p) {
  float floorD = p.y + 1.65;

  // Even bay spacing with grand hero column pairs at z = 5.4, 9.8, 14.2, 18.6...
  float cellZ = 4.4;
  vec3 rp = p;
  rp.z = mod(p.z + 1.2, cellZ) - cellZ * 0.5;

  // Local column coordinates at |x| = 2.55, centered vertically around y = -0.05
  vec3 cp = vec3(abs(rp.x) - 2.55, rp.y, rp.z);

  // 1) Stepped Classical Plinth (crisp square marble pedestal)
  float plinthLow  = sdBox(cp - vec3(0.0, -1.56, 0.0), vec3(0.50, 0.09, 0.50)) - 0.015;
  float plinthHigh = sdBox(cp - vec3(0.0, -1.42, 0.0), vec3(0.43, 0.06, 0.43)) - 0.012;

  // 2) Graceful Attic Base (two smooth classical torus moldings + scotia neck)
  float baseTorus1 = sdTorus(cp - vec3(0.0, -1.32, 0.0), vec2(0.35, 0.055));
  float baseTorus2 = sdTorus(cp - vec3(0.0, -1.21, 0.0), vec2(0.32, 0.042));

  // 3) Slender Tapered Classical Shaft with subtle, crisp 16-flute Doric/Ionic grooves
  float hNorm = clamp((cp.y + 1.20) / 2.52, 0.0, 1.0);
  // Subtle classical entasis (graceful convex taper from 0.315 at base to 0.275 at capital)
  float shaftR = mix(0.315, 0.275, hNorm) + sin(hNorm * 3.14159) * 0.012;
  float ang = atan(cp.z, cp.x);
  // Shallow, smooth flutes that fade neatly to zero near base & top
  float fluteMask = smoothstep(0.02, 0.08, hNorm) * (1.0 - smoothstep(0.92, 0.98, hNorm));
  float flutes = -0.011 * pow(0.5 + 0.5 * cos(ang * 16.0), 1.6) * fluteMask;
  float shaft = sdCappedCylinder(cp - vec3(0.0, 0.06, 0.0), 1.28, shaftR + flutes);

  // 4) Elegant Classical Capital (astragal ring + flared bell echinus + crisp square abacus)
  float capRing   = sdTorus(cp - vec3(0.0, 1.32, 0.0), vec2(0.295, 0.035));
  float capNeck   = sdCappedCylinder(cp - vec3(0.0, 1.41, 0.0), 0.09, mix(0.28, 0.39, clamp((cp.y - 1.32) / 0.18, 0.0, 1.0)));
  float capAbacus = sdBox(cp - vec3(0.0, 1.54, 0.0), vec3(0.44, 0.065, 0.44)) - 0.015;

  float column = min(
    min(plinthLow, plinthHigh),
    min(min(baseTorus1, baseTorus2), min(shaft, min(capRing, min(capNeck, capAbacus))))
  );

  // 5) Classical Longitudinal Entablature (clean carved cornice beam resting on capitals)
  float beam = sdBox(vec3(abs(p.x) - 2.55, p.y - 1.72, 0.0), vec3(0.34, 0.14, 100.0)) - 0.015;
  float corniceLedge = sdBox(vec3(abs(p.x) - 2.55, p.y - 1.88, 0.0), vec3(0.44, 0.05, 100.0)) - 0.01;

  // 6) Clean Semicircular Transverse Stone Arch Ribs springing cleanly from the entablature
  float archR = length(vec2(p.x, max(p.y - 1.88, 0.0)));
  float transverseArch = max(
    max(abs(archR - 2.55) - 0.14, abs(rp.z) - 0.16),
    1.88 - p.y
  ) - 0.015;

  // 7) Smooth Grand Barrel-Vaulted Hall Shell (wide outer sanctuary walls + semicircular vault above)
  float outerWalls = 4.35 - abs(p.x);
  float vaultCeiling = 4.35 - length(vec2(p.x, max(p.y - 1.35, 0.0)));
  // Subtle recessed flat wall pilasters along the outer walls aligned with each column
  float wallPilaster = sdBox(vec3(abs(rp.x) - 4.25, rp.y, rp.z), vec3(0.18, 3.2, 0.36)) - 0.015;

  float archGeom = min(
    min(column, min(beam, corniceLedge)),
    min(transverseArch, min(min(outerWalls, vaultCeiling), wallPilaster))
  );

  if (floorD < archGeom) {
    return vec2(floorD, 1.0);
  }
  return vec2(archGeom, 2.0);
}

vec3 calcNormal(vec3 p) {
  vec2 e = vec2(0.003, -0.003);
  return normalize(
    e.xyy * mapScene(p + e.xyy).x +
    e.yyx * mapScene(p + e.yyx).x +
    e.yxy * mapScene(p + e.yxy).x +
    e.xxx * mapScene(p + e.xxx).x
  );
}

float calcAO(vec3 p, vec3 n) {
  float occ = 0.0;
  float sca = 1.0;
  for (int i = 0; i < 4; i++) {
    float h = 0.07 + 0.16 * float(i);
    float d = mapScene(p + n * h).x;
    occ += (h - d) * sca;
    sca *= 0.65;
  }
  return clamp(1.0 - 2.0 * occ, 0.08, 1.0);
}

void main() {
  vec2 uv = v_uv;
  float aspect = u_res.x / max(u_res.y, 1.0);
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0);
  vec2 m = (u_mouse - 0.5) * 2.0;

  float t = u_time;
  float kindle = clamp(u_ignition, 0.0, 1.0);
  // Below ~0.22: quiet smoldering ember in deep darkness; 0.22 -> 1.0: fire catches & illuminates the temple!
  float flameWake = smoothstep(0.18, 0.96, kindle);
  float hallWake = pow(smoothstep(0.20, 1.0, kindle), 1.35);
  float hoverGlow = u_hover * 0.28 * hallWake;
  float burstGlow = u_burst; // surges on manual click
  float awaken = hoverGlow + burstGlow * 1.45;
  float fireFlicker = 0.93 + 0.07 * sin(t * 4.4) * cos(t * 2.8 + 0.5);

  // Nearly stationary camera resting peacefully in the center of the classical colonnade
  vec3 ro = vec3(
    m.x * 0.055 * u_hover,
    -0.06 + sin(t * 0.45) * 0.018 + m.y * 0.035 * u_hover,
    sin(t * 0.25) * 0.06
  );
  vec3 target = vec3(
    -m.x * 0.035 * u_hover,
    0.12 - m.y * 0.025 * u_hover,
    8.5
  );

  vec3 fw = normalize(target - ro);
  vec3 rt = normalize(cross(vec3(0.0, 1.0, 0.0), fw));
  vec3 up = cross(fw, rt);
  vec3 rd = normalize(fw * 1.42 + rt * p.x + up * p.y);

  // Primary Light: Centered Golden Flame positioned cleanly between hero columns (z=5.4 & z=9.8)
  vec3 flame3DPos = vec3(0.0, 0.48 + sin(t * 0.9) * 0.03, 7.4);
  // Secondary distant warm altar light for clean architectural depth
  vec3 farLightPos = vec3(0.0, 0.30, 15.5);

  float dist = 0.0;
  float matId = 0.0;
  float glowAccum = 0.0;
  float maxDist = 26.0;

  for (int i = 0; i < 60; i++) {
    vec3 pos = ro + rd * dist;
    vec2 res = mapScene(pos);
    float d = res.x;

    vec3 toFlame = pos - flame3DPos;
    float fDist = length(toFlame * vec3(0.95, 1.05, 0.55));
    glowAccum += exp(-fDist * 0.58) * 0.019;

    if (d < 0.005) {
      matId = res.y;
      break;
    }
    dist += d * 0.85;
    if (dist > maxDist) break;
  }

  // Deep pitch-obsidian darkness that warms up only as the fire kindles & blooms
  vec3 pitchDark = vec3(0.005, 0.004, 0.004);
  vec3 warmFog = mix(vec3(0.018, 0.015, 0.012), vec3(0.055, 0.042, 0.024), clamp(awaken * 0.55, 0.0, 1.0));
  vec3 abyssFog = mix(pitchDark, warmFog, clamp(hallWake + burstGlow, 0.0, 1.0));
  vec3 col = abyssFog;

  float breath = ((0.88 + 0.12 * sin(t * 0.78)) * hallWake + hoverGlow * 0.35 + burstGlow * 1.45) * fireFlicker;

  // Strictly centered anchor directly above the headline (almost completely still)
  vec2 flameAnchor = vec2(0.0, 0.185);
  vec2 fromFlame = p - flameAnchor;
  float flameR = length(fromFlame);

  if (matId > 0.5 && dist < maxDist) {
    vec3 pos = ro + rd * dist;
    vec3 n = calcNormal(pos);
    float ao = calcAO(pos, n);

    // Subtle fine marble grain normal detail (very gentle so columns stay sleek & sculpted)
    float fineGrain = noise(pos.xz * 8.0 + pos.y * 4.0) - 0.5;
    n = normalize(n + vec3(fineGrain * 0.05, fineGrain * 0.03, -fineGrain * 0.05));

    vec3 lDir = normalize(flame3DPos - pos);
    float lDist = length(flame3DPos - pos);
    // Wider illumination reach when click-burst fires!
    float atten = 1.0 / (1.0 + lDist * lDist * mix(0.048, 0.022, burstGlow));
    float diff = max(dot(n, lDir), 0.0);
    vec3 h = normalize(lDir - rd);
    float spec = pow(max(dot(n, h), 0.0), matId < 1.5 ? 72.0 : 28.0);

    vec3 lDirFar = normalize(farLightPos - pos);
    float lDistFar = length(farLightPos - pos);
    float attenFar = 1.0 / (1.0 + lDistFar * lDistFar * 0.028);
    float diffFar = max(dot(n, lDirFar), 0.0);

    vec3 albedo = vec3(0.06, 0.054, 0.046);
    vec3 floorInlay = vec3(0.0);

    if (matId < 1.5) {
      // Polished dark marble temple floor with crisp square flagstones & golden central inlay
      vec2 tile = abs(fract(pos.xz * 0.52) - 0.5);
      float seam = smoothstep(0.478, 0.496, max(tile.x, tile.y));
      float marble = fbm(pos.xz * 0.75);
      albedo = mix(vec3(0.024, 0.021, 0.018), vec3(0.056, 0.048, 0.039), marble);
      albedo *= (1.0 - seam * 0.45);

      float runner = 1.0 - smoothstep(0.0, 0.035, abs(abs(pos.x) - 1.35));
      floorInlay = vec3(0.98, 0.72, 0.30) * runner * (0.20 + awaken * 0.45) * exp(-dist * 0.085) * fireFlicker;
    } else {
      // Silky dark carved marble with delicate golden-ochre veining
      float veinNoise = fbm(pos.xy * 1.4 + pos.z * 0.5);
      float marbleVein = pow(1.0 - abs(sin(pos.y * 2.2 + veinNoise * 5.0)), 6.0);
      albedo = mix(vec3(0.042, 0.038, 0.033), vec3(0.086, 0.076, 0.064), veinNoise);
      albedo = mix(albedo, vec3(0.14, 0.115, 0.082), marbleVein * 0.35);
    }

    vec3 warmGold = vec3(1.0, 0.75, 0.36);
    vec3 softAmber = vec3(0.84, 0.54, 0.22);

    vec3 lit = albedo * ((0.03 + 0.11 * hallWake + burstGlow * 0.22) * ao);
    lit += albedo * warmGold * diff * atten * 3.2 * breath * ao;
    lit += warmGold * spec * atten * (matId < 1.5 ? 1.65 : 0.45) * breath;
    lit += albedo * softAmber * diffFar * attenFar * (1.8 * hallWake + burstGlow * 2.4) * ao;
    lit += floorInlay * clamp(hallWake + burstGlow, 0.0, 1.0);

    // Silky golden rim-light tracing the clean fluted column silhouettes & arch curves
    float fresnel = pow(1.0 - max(dot(n, -rd), 0.0), 3.0);
    lit += warmGold * fresnel * (0.22 * hallWake + awaken * 0.32) * exp(-dist * 0.08);

    float fogFactor = 1.0 - exp(-dist * dist * mix(0.0085, 0.0048, burstGlow));
    col = mix(lit, abyssFog, clamp(fogFactor, 0.0, 1.0));
  }

  // Quiet warm floor haze
  float mistLayer = fbm(vec2(p.x * 1.8 + t * 0.03, p.y * 2.1 - t * 0.02));
  float lowMist = (1.0 - smoothstep(-0.55, 0.28, p.y)) * smoothstep(0.34, 0.84, mistLayer);
  col += vec3(0.15, 0.10, 0.05) * lowMist * (0.34 * hallWake + awaken * 0.30);

  // Soft warm volumetric rays radiating from the centered flame (emerge as fire catches!)
  float ang = atan(fromFlame.y, fromFlame.x);
  float rays = 0.5 + 0.5 * sin(ang * 6.0 + t * 0.14 + mistLayer * 1.4);
  rays *= 0.5 + 0.5 * sin(ang * 10.0 - t * 0.10);
  rays = pow(rays, 2.4) * exp(-flameR * (2.6 - burstGlow * 0.9)) * (0.18 * hallWake + hoverGlow * 0.20 + burstGlow * 0.52) * breath;
  col += vec3(1.0, 0.78, 0.38) * (glowAccum * 0.42 * breath + rays);

  // Local click spark illumination flash lighting up the air right around the click
  if (burstGlow > 0.005) {
    vec2 clickAspect = (u_burstPos - 0.5) * vec2(aspect, 1.0);
    float cd = length(p - clickAspect);
    float clickFlash = exp(-cd * 2.6) * burstGlow * 0.48;
    float centerSurge = exp(-flameR * 1.8) * burstGlow * 0.36;
    col += vec3(1.0, 0.84, 0.48) * (clickFlash + centerSurge);
  }

  // Quiet smoldering ember-coal glowing softly in deep darkness while waiting to ignite
  float emberPulse = 0.55 + 0.45 * sin(t * 5.2) * cos(t * 3.1);
  float emberStrength = smoothstep(0.0, 0.08, kindle + 0.03) * (1.0 - smoothstep(0.32, 0.72, kindle));
  float coalCore = exp(-flameR * 38.0) * (0.65 + 0.35 * emberPulse);
  float coalHalo = exp(-flameR * 12.0) * (0.28 + 0.22 * emberPulse) * (0.5 + kindle * 2.2);
  col += vec3(1.0, 0.62, 0.20) * coalCore * emberStrength * 1.15;
  col += vec3(0.85, 0.38, 0.08) * coalHalo * emberStrength * 0.65;

  // Single Centered Golden Soul Flame — stays dormant until ignition catches, then blooms smoothly!
  if (flameWake > 0.001 || burstGlow > 0.005) {
    float flameSize = mix(0.028, 0.096, flameWake) + hoverGlow * 0.015 + burstGlow * 0.038;
    float flamePower = (0.98 * flameWake) + hoverGlow * 0.35 + burstGlow * 0.85;
    col += goldenSoulFlame(fromFlame, flameSize, t, flamePower);
  }

  // Vignette opens warmly when the spark burst illuminates the hall
  float vig = 1.0 - smoothstep(0.18, 1.24 + burstGlow * 0.32, length(p * vec2(0.84, 0.96)));
  col *= mix(0.16 + burstGlow * 0.24, 1.0, vig);

  // Filmic tone curve + anti-banding dither
  col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
  col = pow(max(col, 0.0), vec3(0.96));
  float dither = (hash21(gl_FragCoord.xy + fract(t) * 97.0) - 0.5) / 255.0;
  col += dither;

  gl_FragColor = vec4(col, 1.0);
}
`;

// Ambient quiet golden embers rising gently around the central flame
const PARTICLE_VERT = `
attribute vec4 a_seed; // x, y, size, phase
uniform float u_time;
uniform vec2 u_res;
uniform float u_hover;
uniform float u_ignition;
uniform float u_burst;

varying float v_alpha;
varying float v_warmth;

void main() {
  float phase = a_seed.w * 6.2831853;
  float speed = 0.015 + fract(a_seed.w * 6.31) * 0.030;
  float depth = 0.35 + fract(a_seed.w * 4.17) * 0.65;

  float y = fract(a_seed.y + u_time * speed) * 2.1 - 1.05;
  float spread = (a_seed.x - 0.5) * 1.45;
  float sway = sin(u_time * (0.55 + speed * 3.5) + phase) * 0.038 * depth;
  float x = spread + sway;

  gl_Position = vec4(x, y, 0.0, 1.0);

  float dpr = clamp(u_res.x / 1100.0, 0.85, 1.65);
  gl_PointSize = a_seed.z * depth * dpr * (1.0 + u_hover * 0.14 + u_burst * 0.45);

  float edgeFade = smoothstep(-1.05, -0.45, y) * (1.0 - smoothstep(0.35, 1.05, y));
  float centerBias = exp(-x * x * 1.8);
  float flicker = 0.38 + 0.62 * pow(0.5 + 0.5 * sin(u_time * (1.2 + fract(a_seed.w * 9.7) * 2.0) + phase), 1.5);
  float emberWake = smoothstep(0.28, 0.92, u_ignition);
  v_alpha = clamp(edgeFade * flicker * (0.18 + 0.52 * centerBias) * (0.85 * emberWake + u_hover * 0.25 * emberWake + u_burst * 0.8), 0.0, 0.95);
  v_warmth = fract(a_seed.w * 17.3);
}
`;

const PARTICLE_FRAG = `
precision mediump float;
varying float v_alpha;
varying float v_warmth;

void main() {
  vec2 c = gl_PointCoord - 0.5;
  float r = length(c) * 2.0;
  if (r > 1.0) discard;

  float glow = pow(1.0 - r, 2.4);
  float core = 1.0 - smoothstep(0.0, 0.42, r);

  vec3 deepAmber = vec3(0.95, 0.58, 0.18);
  vec3 warmGold  = vec3(1.00, 0.82, 0.44);
  vec3 col = mix(deepAmber, warmGold, smoothstep(0.15, 0.85, v_warmth));
  col = mix(col, vec3(1.0, 0.97, 0.88), core * 0.65);

  gl_FragColor = vec4(col, (glow * 0.72 + core * 0.42) * v_alpha);
}
`;

// Click-triggered Golden Spark Burst Shader (explosive arcs with gravity & 4-point glints!)
const SPARK_VERT = `
attribute vec4 a_spark; // angle(0..2pi), speed(0.3..1.4), size, rand
uniform float u_age;
uniform vec2 u_origin;  // clip space origin (-1..1)
uniform vec2 u_res;

varying float v_life;
varying float v_rand;

void main() {
  float maxLife = 0.85 + a_spark.w * 0.95;
  float t = u_age;
  if (t < 0.0 || t > maxLife) {
    gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
    gl_PointSize = 0.0;
    v_life = 0.0;
    v_rand = a_spark.w;
    return;
  }

  float aspect = u_res.x / max(u_res.y, 1.0);
  float progress = t / maxLife;
  // Crisp explosive launch with smooth air drag
  float travel = a_spark.y * (1.0 - exp(-t * 3.4)) / 3.4;
  float ang = a_spark.x;
  vec2 dir = vec2(cos(ang), sin(ang));

  // Gentle fluttering drift + subtle gravity arc
  float flutter = sin(t * 14.0 + a_spark.w * 25.0) * 0.012 * progress;
  vec2 offset = dir * travel + vec2(flutter, -0.24 * t * t);
  vec2 pos = u_origin + vec2(offset.x / aspect, offset.y);

  gl_Position = vec4(pos, 0.0, 1.0);

  float dpr = clamp(u_res.x / 1100.0, 0.9, 1.75);
  float shrink = 1.0 - progress * 0.65;
  gl_PointSize = a_spark.z * dpr * shrink * (1.0 + exp(-t * 8.0) * 0.7);

  float twinkle = 0.55 + 0.45 * sin(t * 28.0 + a_spark.w * 40.0);
  v_life = pow(1.0 - progress, 1.65) * twinkle;
  v_rand = a_spark.w;
}
`;

const SPARK_FRAG = `
precision mediump float;
varying float v_life;
varying float v_rand;

void main() {
  if (v_life <= 0.005) discard;
  vec2 c = gl_PointCoord - 0.5;
  float r = length(c) * 2.0;
  if (r > 1.0) discard;

  float core = 1.0 - smoothstep(0.0, 0.36, r);
  float halo = pow(1.0 - r, 2.2);
  // Crisp golden 4-point spark glint
  float glint = exp(-abs(c.x) * 18.0) * exp(-abs(c.y) * 4.5)
              + exp(-abs(c.y) * 18.0) * exp(-abs(c.x) * 4.5);

  vec3 hotGold = mix(vec3(1.0, 0.72, 0.24), vec3(1.0, 0.90, 0.55), v_rand);
  vec3 col = mix(hotGold, vec3(1.0, 0.99, 0.94), clamp(core * 0.85 + glint * 0.4, 0.0, 1.0));

  gl_FragColor = vec4(col, clamp((halo * 0.7 + core * 0.6 + glint * 0.65) * v_life, 0.0, 1.0));
}
`;

function compileShader(
  gl: WebGLRenderingContext,
  type: number,
  source: string
): WebGLShader | null {
  const sh = gl.createShader(type);
  if (!sh) return null;
  gl.shaderSource(sh, source);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    gl.deleteShader(sh);
    return null;
  }
  return sh;
}

function linkProgram(
  gl: WebGLRenderingContext,
  vertSrc: string,
  fragSrc: string
): WebGLProgram | null {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
  if (!vs || !fs) return null;
  const prog = gl.createProgram();
  if (!prog) return null;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    gl.deleteProgram(prog);
    return null;
  }
  return prog;
}

interface SanctumWebGLCanvasProps {
  containerRef: React.RefObject<HTMLDivElement | null>;
  /** 0.0 = pitch dark kindling ember, 1.0 = full illuminated warm golden flame */
  ignition?: number;
  /** Increment to programmatically trigger a grand golden spark explosion at the central flame */
  burstTrigger?: number;
}

export const SanctumWebGLCanvas: React.FC<SanctumWebGLCanvasProps> = ({
  containerRef,
  ignition = 1.0,
  burstTrigger = 0,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const triggerFnRef = useRef<(() => void) | null>(null);
  const ignitionTargetRef = useRef<number>(ignition);
  ignitionTargetRef.current = ignition;
  const initialIgnitionRef = useRef<number>(ignition);

  useEffect(() => {
    if (burstTrigger > 0) {
      triggerFnRef.current?.();
    }
  }, [burstTrigger]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const gl = canvas.getContext("webgl", {
      alpha: false,
      antialias: true,
      depth: false,
      powerPreference: "high-performance",
    });
    if (!gl) return;

    const bgProg = linkProgram(gl, BG_VERT, BG_FRAG);
    const ptProg = linkProgram(gl, PARTICLE_VERT, PARTICLE_FRAG);
    const spProg = linkProgram(gl, SPARK_VERT, SPARK_FRAG);
    if (!bgProg || !ptProg || !spProg) return;

    const quadBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW
    );

    const PARTICLE_COUNT = 80;
    const seeds = new Float32Array(PARTICLE_COUNT * 4);
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      seeds[i * 4 + 0] = Math.random();
      seeds[i * 4 + 1] = Math.random();
      seeds[i * 4 + 2] = 1.8 + Math.random() * 4.0;
      seeds[i * 4 + 3] = Math.random();
    }
    const ptBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, ptBuf);
    gl.bufferData(gl.ARRAY_BUFFER, seeds, gl.STATIC_DRAW);

    // 110 golden sparks for crisp click-burst eruptions
    const SPARK_COUNT = 110;
    const sparkData = new Float32Array(SPARK_COUNT * 4);
    const fillSparkData = () => {
      for (let i = 0; i < SPARK_COUNT; i++) {
        sparkData[i * 4 + 0] = Math.random() * Math.PI * 2;
        sparkData[i * 4 + 1] = 0.25 + Math.pow(Math.random(), 0.7) * 1.45;
        sparkData[i * 4 + 2] = 3.5 + Math.random() * 8.5;
        sparkData[i * 4 + 3] = Math.random();
      }
    };
    fillSparkData();
    const spBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, spBuf);
    gl.bufferData(gl.ARRAY_BUFFER, sparkData, gl.DYNAMIC_DRAW);

    const bgPosLoc = gl.getAttribLocation(bgProg, "a_pos");
    const bgResLoc = gl.getUniformLocation(bgProg, "u_res");
    const bgTimeLoc = gl.getUniformLocation(bgProg, "u_time");
    const bgMouseLoc = gl.getUniformLocation(bgProg, "u_mouse");
    const bgHoverLoc = gl.getUniformLocation(bgProg, "u_hover");
    const bgIgnitionLoc = gl.getUniformLocation(bgProg, "u_ignition");
    const bgBurstLoc = gl.getUniformLocation(bgProg, "u_burst");
    const bgBurstPosLoc = gl.getUniformLocation(bgProg, "u_burstPos");

    const ptSeedLoc = gl.getAttribLocation(ptProg, "a_seed");
    const ptTimeLoc = gl.getUniformLocation(ptProg, "u_time");
    const ptResLoc = gl.getUniformLocation(ptProg, "u_res");
    const ptHoverLoc = gl.getUniformLocation(ptProg, "u_hover");
    const ptIgnitionLoc = gl.getUniformLocation(ptProg, "u_ignition");
    const ptBurstLoc = gl.getUniformLocation(ptProg, "u_burst");

    const spAttrLoc = gl.getAttribLocation(spProg, "a_spark");
    const spAgeLoc = gl.getUniformLocation(spProg, "u_age");
    const spOriginLoc = gl.getUniformLocation(spProg, "u_origin");
    const spResLoc = gl.getUniformLocation(spProg, "u_res");

    const mouseTarget = { x: 0.5, y: 0.5 };
    const mouseSmooth = { x: 0.5, y: 0.5 };
    let hoverTarget = 0.0;
    let hoverSmooth = 0.0;
    let ignitionSmooth = initialIgnitionRef.current;
    let burstTimeSec = -10.0;
    const burstUv = { x: 0.5, y: 0.685 };
    const startMs = performance.now();

    const getUv = (e: PointerEvent | MouseEvent) => {
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return { x: 0.5, y: 0.5 };
      return {
        x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
        y: Math.max(0, Math.min(1, 1.0 - (e.clientY - rect.top) / rect.height)),
      };
    };

    const handlePointerMove = (e: PointerEvent) => {
      const next = getUv(e);
      mouseTarget.x = next.x;
      mouseTarget.y = next.y;
      hoverTarget = 1.0;
    };

    const handlePointerEnter = (e: PointerEvent) => {
      const next = getUv(e);
      mouseTarget.x = next.x;
      mouseTarget.y = next.y;
      hoverTarget = 1.0;
    };

    const handlePointerLeave = () => {
      hoverTarget = 0.0;
      mouseTarget.x = 0.5;
      mouseTarget.y = 0.5;
    };

    const fireBurstAt = (uvX: number, uvY: number) => {
      burstUv.x = uvX;
      burstUv.y = uvY;
      burstTimeSec = (performance.now() - startMs) * 0.001;
      fillSparkData();
      gl.bindBuffer(gl.ARRAY_BUFFER, spBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, sparkData);
    };

    triggerFnRef.current = () => {
      fireBurstAt(0.5, 0.685);
    };

    const handlePointerDown = (e: PointerEvent) => {
      const next = getUv(e);
      fireBurstAt(next.x, next.y);
    };

    container.addEventListener("pointermove", handlePointerMove);
    container.addEventListener("pointerenter", handlePointerEnter);
    container.addEventListener("pointerleave", handlePointerLeave);
    container.addEventListener("pointerdown", handlePointerDown);

    const resize = () => {
      const rect = container.getBoundingClientRect();
      // Cap raymarched WebGL canvas to 1.0 DPR (~56% fewer shaded pixels on HiDPI laptops, zero visual loss on soft glow)
      const dpr = Math.min(window.devicePixelRatio || 1, 1.0);
      const w = Math.max(1, Math.floor(rect.width * dpr));
      const h = Math.max(1, Math.floor(rect.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        gl.viewport(0, 0, w, h);
      }
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);

    let rafId = 0;
    let lastFrameMs = 0;

    const render = (nowMs: number) => {
      rafId = window.requestAnimationFrame(render);
      if (document.hidden) return;

      const t = (nowMs - startMs) * 0.001;
      const burstAge = t - burstTimeSec;
      const isBurstActive = burstAge >= 0 && burstAge < 3.0;
      const isIgniting = Math.abs(ignitionTargetRef.current - ignitionSmooth) > 0.01;
      const isInteractive = hoverTarget > 0.01 || isBurstActive || isIgniting;
      // 60 FPS during active hover / kindling / spark burst; relax to 30 FPS when serene & idle
      const minInterval = isInteractive ? 15 : 32;
      if (nowMs - lastFrameMs < minInterval) return;
      lastFrameMs = nowMs;

      mouseSmooth.x += (mouseTarget.x - mouseSmooth.x) * 0.06;
      mouseSmooth.y += (mouseTarget.y - mouseSmooth.y) * 0.06;
      hoverSmooth += (hoverTarget - hoverSmooth) * 0.05;
      ignitionSmooth += (ignitionTargetRef.current - ignitionSmooth) * 0.068;

      const burstLevel = isBurstActive ? Math.exp(-burstAge * 1.85) : 0.0;

      // Pass 1: Classical Marble Colonnade Sanctum + Centered Golden Flame Light
      gl.disable(gl.BLEND);
      gl.useProgram(bgProg);
      gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
      gl.enableVertexAttribArray(bgPosLoc);
      gl.vertexAttribPointer(bgPosLoc, 2, gl.FLOAT, false, 0, 0);
      gl.uniform2f(bgResLoc, canvas.width, canvas.height);
      gl.uniform1f(bgTimeLoc, t);
      gl.uniform2f(bgMouseLoc, mouseSmooth.x, mouseSmooth.y);
      gl.uniform1f(bgHoverLoc, hoverSmooth);
      gl.uniform1f(bgIgnitionLoc, ignitionSmooth);
      gl.uniform1f(bgBurstLoc, burstLevel);
      gl.uniform2f(bgBurstPosLoc, burstUv.x, burstUv.y);
      gl.drawArrays(gl.TRIANGLES, 0, 6);

      // Pass 2: Quiet Floating Golden Embers
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      gl.useProgram(ptProg);
      gl.bindBuffer(gl.ARRAY_BUFFER, ptBuf);
      gl.enableVertexAttribArray(ptSeedLoc);
      gl.vertexAttribPointer(ptSeedLoc, 4, gl.FLOAT, false, 0, 0);
      gl.uniform1f(ptTimeLoc, t);
      gl.uniform2f(ptResLoc, canvas.width, canvas.height);
      gl.uniform1f(ptHoverLoc, hoverSmooth);
      gl.uniform1f(ptIgnitionLoc, ignitionSmooth);
      gl.uniform1f(ptBurstLoc, burstLevel);
      gl.drawArrays(gl.POINTS, 0, PARTICLE_COUNT);

      // Pass 3: Click-Triggered Golden Spark Burst (erupts at click & lights up center flame!)
      if (burstAge >= 0 && burstAge < 1.9) {
        gl.useProgram(spProg);
        gl.bindBuffer(gl.ARRAY_BUFFER, spBuf);
        gl.enableVertexAttribArray(spAttrLoc);
        gl.vertexAttribPointer(spAttrLoc, 4, gl.FLOAT, false, 0, 0);
        gl.uniform1f(spAgeLoc, burstAge);
        gl.uniform2f(spOriginLoc, burstUv.x * 2.0 - 1.0, burstUv.y * 2.0 - 1.0);
        gl.uniform2f(spResLoc, canvas.width, canvas.height);
        gl.drawArrays(gl.POINTS, 0, SPARK_COUNT);
      }
    };

    rafId = window.requestAnimationFrame(render);

    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
      container.removeEventListener("pointermove", handlePointerMove);
      container.removeEventListener("pointerenter", handlePointerEnter);
      container.removeEventListener("pointerleave", handlePointerLeave);
      container.removeEventListener("pointerdown", handlePointerDown);
      triggerFnRef.current = null;
      gl.deleteBuffer(quadBuf);
      gl.deleteBuffer(ptBuf);
      gl.deleteBuffer(spBuf);
      gl.deleteProgram(bgProg);
      gl.deleteProgram(ptProg);
      gl.deleteProgram(spProg);
    };
  }, [containerRef]);

  return (
    <canvas
      ref={canvasRef}
      className="absolute inset-0 w-full h-full block pointer-events-none"
    />
  );
};

export const MysticWelcomeStage: React.FC<MysticWelcomeStageProps> = ({
  onCreateBook,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);

  return (
    <div
      ref={containerRef}
      className="group/stage relative flex-1 min-h-0 flex items-center justify-center overflow-hidden bg-[#060504] select-none"
    >
      {/* Full-Bleed Classical Sanctum & Centered Golden Flame WebGL Canvas */}
      <SanctumWebGLCanvas containerRef={containerRef} />

      {/* Deep Obsidian Vignette Framing */}
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_46%,transparent_24%,rgba(5,4,3,0.78)_100%)]" />

      {/* Center Grand Labyrinth Prologue */}
      <div className="relative z-10 max-w-2xl w-full px-6 text-center flex flex-col items-center">
        {/* Clean focal window for the single centered golden flame */}
        <div className="h-28 sm:h-32 w-full pointer-events-none" aria-hidden="true" />

        {/* Eyebrow */}
        <div className="flex items-center gap-3 text-[10px] tracking-[0.34em] uppercase text-amber-200/65 group-hover/stage:text-amber-200/95 font-medium mb-3.5 transition duration-500">
          <span className="w-10 h-px bg-gradient-to-r from-transparent to-amber-300/45 group-hover/stage:w-14 group-hover/stage:to-amber-200/80 transition-all duration-500" />
          <span className="flex items-center gap-1.5">
            <Sparkles className="w-3 h-3 text-amber-300/80" />
            The Silent Labyrinth
          </span>
          <span className="w-10 h-px bg-gradient-to-l from-transparent to-amber-300/45 group-hover/stage:w-14 group-hover/stage:to-amber-200/80 transition-all duration-500" />
        </div>

        {/* Single-Line Grand Serif Headline */}
        <h1 className="font-serif text-[24px] sm:text-[29px] md:text-[32px] font-semibold tracking-tight leading-tight whitespace-nowrap bg-gradient-to-b from-[#FFFDF7] via-[#F3E5C8] to-[#BEA374] bg-clip-text text-transparent drop-shadow-[0_6px_28px_rgba(0,0,0,0.92)]">
          당신의 대화가 한 권의 책이 됩니다
        </h1>

        {/* Dark Poetic Subtitle */}
        <p className="text-[13.5px] text-zinc-300/75 group-hover/stage:text-zinc-200/90 mt-4 leading-[1.85] max-w-md drop-shadow-[0_2px_14px_rgba(0,0,0,0.95)] transition duration-500">
          끝없는 미궁의 회랑 너머, 아직 쓰이지 않은 이야기가 깨어납니다.
          <br />
          한 줄의 선택이 장면과 일러스트가 되어 당신만의 작품으로 기록됩니다.
        </p>

        {/* Primary Action (original clean button style) */}
        <div className="mt-7">
          <Button size="lg" onClick={onCreateBook}>
            <Plus className="w-4 h-4 stroke-[2.2]" />
            <span>첫 번째 책 만들기</span>
          </Button>
        </div>
      </div>
    </div>
  );
};
