// True 3D WebGL cloth-mesh renderer with procedural multicolour stockinette V-stitch
// + 12x macro 3-ply spun wool shader, double-sided purl back-face, and projected
// 3D wall cast shadow (with Canvas 2D fallback).

import { type FabricStyle, KnitCloth, VERTEX_STRIDE } from "./cloth";

export const CAM_Z = 4.2;
export const VIEW_HALF_W = 1.13;

/** Convert normalised canvas UV (sx, sy in [0..1], top-left origin) to 3D cloth world XY at z = 0. */
export function screenUVToWorld(
  sx: number,
  sy: number,
  canvasAspect: number,
  zoom = 1,
  panX = 0,
  panY = 0,
  clothHeight = 2.0 / canvasAspect,
  viewHalfW = VIEW_HALF_W
): { x: number; y: number } {
  const viewHalfH = viewHalfW / Math.max(0.25, canvasAspect);
  const yBias = -0.035 * clothHeight;
  const ndcX = sx * 2 - 1;
  const ndcY = 1 - sy * 2;
  return {
    x: (ndcX / Math.max(1, zoom) + panX * 2) * viewHalfW,
    y: (ndcY / Math.max(1, zoom) + panY * 2) * viewHalfH + yBias,
  };
}

/** Project a 3D world point at z = 0 to normalised canvas UV (sx, sy in [0..1], top-left origin). */
export function worldToScreenUV(
  wx: number,
  wy: number,
  canvasAspect: number,
  zoom = 1,
  panX = 0,
  panY = 0,
  clothHeight = 2.0 / canvasAspect,
  viewHalfW = VIEW_HALF_W
): { sx: number; sy: number } {
  const viewHalfH = viewHalfW / Math.max(0.25, canvasAspect);
  const yBias = -0.035 * clothHeight;
  const ndcX = (wx / viewHalfW - panX * 2) * Math.max(1, zoom);
  const ndcY = ((wy - yBias) / viewHalfH - panY * 2) * Math.max(1, zoom);
  return {
    sx: (ndcX + 1) * 0.5,
    sy: (1 - ndcY) * 0.5,
  };
}

// ---------------------------------------------------------------------------
// Pass 1: Projected 3D cast shadow on the wall plane behind the hanging cloth
// ---------------------------------------------------------------------------

const SHADOW_VERT = `
attribute vec3 aPos;
attribute vec3 aNormal;
attribute vec2 aUv;
attribute float aStretch;

uniform float uAspect;
uniform float uYBias;
uniform float uZoom;
uniform vec2 uPan;
uniform vec2 uLightShift;
uniform float uViewHalfW;

varying float vLift;
varying vec2 vUv;

const float CAM_Z = ${CAM_Z.toFixed(2)};

void main() {
  float wallZ = -0.24;
  float lift = max(0.0, aPos.z - wallZ);
  vLift = lift;
  vUv = aUv;

  // Project shadow slightly down-right from upper-left studio key light
  vec2 shadowXY = aPos.xy + vec2(0.065 - uLightShift.x * 0.06, -0.085 - uLightShift.y * 0.06) * (0.28 + lift * 1.45);
  float persp = CAM_Z / (CAM_Z - wallZ);
  float viewHalfH = uViewHalfW / max(0.25, uAspect);
  float cx = ((shadowXY.x * persp) / uViewHalfW - uPan.x * 2.0) * uZoom;
  float cy = (((shadowXY.y - uYBias) * persp) / viewHalfH - uPan.y * 2.0) * uZoom;
  gl_Position = vec4(cx, cy, 0.85, 1.0);
}
`;

const SHADOW_FRAG = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

varying float vLift;
varying vec2 vUv;
uniform float uDarkMode;
uniform float uFabric;
uniform sampler2D uPattern;

void main() {
  // Soften shadow edges gently around the perimeter and as cloth lifts away from the wall
  float edgeX = min(vUv.x, 1.0 - vUv.x);
  float edgeY = min(vUv.y, 1.0 - vUv.y);
  float feather = 0.045 + vLift * 0.14;
  float edgeFade = smoothstep(0.0, feather, edgeX) * smoothstep(0.0, feather, edgeY);
  float baseAlpha = mix(0.24, 0.56, uDarkMode) * clamp(1.0 - vLift * 0.65, 0.25, 1.0);
  // In Filet Lace mode, light filters right through the open knotted net onto the wall!
  if (uFabric >= 2.5) {
    float darned = step(0.85, texture2D(uPattern, vUv).a);
    baseAlpha *= mix(0.22, 0.82, darned);
  }
  float a = baseAlpha * edgeFade;
  vec3 col = mix(vec3(0.14, 0.11, 0.08), vec3(0.0, 0.0, 0.0), uDarkMode);
  gl_FragColor = vec4(col * a, a);
}
`;

// ---------------------------------------------------------------------------
// Pass 2: True 3D knitted wool tapestry mesh with 12x macro 3-ply yarn shader
// ---------------------------------------------------------------------------

const CLOTH_VERT = `
attribute vec3 aPos;
attribute vec3 aNormal;
attribute vec2 aUv;
attribute float aStretch;

uniform float uAspect;
uniform float uYBias;
uniform float uZoom;
uniform vec2 uPan;
uniform float uViewHalfW;

varying vec2 vUv;
varying vec3 vNormal;
varying vec3 vWorldPos;
varying float vStretch;

const float CAM_Z = ${CAM_Z.toFixed(2)};

void main() {
  vUv = aUv;
  vNormal = aNormal;
  vWorldPos = aPos;
  vStretch = aStretch;

  float depth = max(0.8, CAM_Z - aPos.z);
  float persp = CAM_Z / depth;
  float viewHalfH = uViewHalfW / max(0.25, uAspect);
  float cx = ((aPos.x * persp) / uViewHalfW - uPan.x * 2.0) * uZoom;
  float cy = (((aPos.y - uYBias) * persp) / viewHalfH - uPan.y * 2.0) * uZoom;
  // Map +z (closer to viewer) to smaller clipZ so depth test (LESS) occludes folded layers cleanly
  float cz = clamp(-aPos.z * 0.45, -0.95, 0.80);
  gl_Position = vec4(cx, cy, cz, 1.0);
}
`;

const CLOTH_FRAG = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

varying vec2 vUv;
varying vec3 vNormal;
varying vec3 vWorldPos;
varying float vStretch;

uniform sampler2D uPattern;
uniform vec2 uGridSize;
uniform vec2 uResolution;
uniform vec2 uLightShift;
uniform float uZoom;
uniform float uFabric; // 0 = knit, 1 = cross-stitch, 2 = tapestry weave, 3 = filet lace
uniform float uDarkMode;
uniform float uViewHalfW;

const float PI = 3.14159265;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

vec4 samplePatternRGBA(vec2 cell) {
  vec2 c = clamp(cell, vec2(0.0), uGridSize - 1.0);
  vec2 uv = (c + 0.5) / uGridSize;
  return texture2D(uPattern, uv);
}

vec3 samplePatternColor(vec2 cell) {
  return samplePatternRGBA(cell).rgb;
}

// Craft-specific outer edge finish in cloth UV [0..1]
float edgeMask(vec2 p) {
  if (uFabric >= 2.5) {
    // 1913 Filet Lace: delicate knotted picot lace loops around the outer border
    float picX = pow(max(abs(sin(p.x * uGridSize.x * PI)), 1e-4), 0.45) * (0.38 / uGridSize.y);
    float picY = pow(max(abs(sin(p.y * uGridSize.y * PI)), 1e-4), 0.45) * (0.38 / uGridSize.x);
    float inTop = p.y - (0.004 - picX);
    float inBot = (1.0 - 0.004 + picX) - p.y;
    float inLeft = p.x - (0.004 - picY);
    float inRight = (1.0 - 0.004 + picY) - p.x;
    return min(min(inTop, inBot), min(inLeft, inRight));
  }
  if (uFabric > 0.5 && uFabric < 1.5) {
    // Cross-stitch: crisp pinked / slightly frayed raw Aida linen canvas edge
    float frayX = sin(p.x * uGridSize.x * 2.0 * PI) * (0.20 / uGridSize.y);
    float frayY = sin(p.y * uGridSize.y * 2.0 * PI) * (0.20 / uGridSize.x);
    float inTop = p.y - (0.005 - frayX);
    float inBot = (1.0 - 0.005 + frayX) - p.y;
    float inLeft = p.x - (0.004 - frayY);
    float inRight = (1.0 - 0.004 + frayY) - p.x;
    return min(min(inTop, inBot), min(inLeft, inRight));
  }
  if (uFabric >= 1.5) {
    // Tapestry weave: crisp loom heading & selvedge, knotted warp tassels along bottom edge
    float sideRib = sin(p.y * uGridSize.y * 2.0 * PI) * (0.12 / uGridSize.x);
    float botFringe = pow(max(abs(sin(p.x * uGridSize.x * 0.5 * PI)), 1e-4), 0.35) * (1.15 / uGridSize.y);
    float inTop = p.y - 0.004;
    float inBot = (1.0 - 0.010 + botFringe) - p.y;
    float inLeft = p.x - (0.003 - sideRib);
    float inRight = (1.0 - 0.003 + sideRib) - p.x;
    return min(min(inTop, inBot), min(inLeft, inRight));
  }
  // Stockinette knit: scalloped cast-on / cast-off loop border
  float topLoop = pow(abs(sin(p.x * uGridSize.x * PI)), 0.55) * (0.48 / uGridSize.y);
  float botLoop = pow(abs(sin(p.x * uGridSize.x * PI)), 0.55) * (0.48 / uGridSize.y);
  float sideLoop = pow(abs(sin(p.y * uGridSize.y * PI)), 0.65) * (0.32 / uGridSize.x);
  float inTop = p.y - (0.004 - topLoop);
  float inBot = (1.0 - 0.004 + botLoop) - p.y;
  float inLeft = p.x - (0.003 - sideLoop);
  float inRight = (1.0 - 0.003 + sideLoop) - p.x;
  return min(min(inTop, inBot), min(inLeft, inRight));
}

// Evaluate one counted Cross-Stitch X on Aida linen (front) or neat vertical bars (back).
vec4 evalCrossStitch(vec2 q, float cellHash, float stitchPx, bool backFace) {
  float aa = clamp(1.25 / max(stitchPx, 1.5), 0.015, 0.28);
  float jitterX = (cellHash - 0.5) * 0.022;
  float jitterY = (fract(cellHash * 7.13) - 0.5) * 0.022;
  vec2 p = q - 0.5 - vec2(jitterX, jitterY);

  if (backFace) {
    // Tidy vertical back-bars on reverse of counted cross-stitch
    float endY = clamp(abs(p.y) / 0.44, 0.0, 1.0);
    if (endY >= 0.995) return vec4(-1.0, 0.0, 0.0, 0.0);
    float arch = sqrt(max(0.0, 1.0 - pow(max(endY, 1e-4), 2.6)));
    float rad = 0.21 * (0.72 + 0.28 * arch);
    float a = abs(p.x) / rad;
    float cov = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, a);
    if (cov <= 0.001) return vec4(-1.0, 0.0, 0.0, 0.0);
    float h = sqrt(max(0.02, 1.0 - min(a * a, 0.98))) * (0.25 + 0.65 * arch) * cov;
    float strandLod = smoothstep(3.5, 16.0, stitchPx);
    float strand = sin((p.x / rad) * 3.0 * PI + cellHash * 6.283) * 0.28 * strandLod;
    return vec4(h, (p.x / rad) * 0.85, p.y * 0.6, strand);
  }

  // Under-leg (\): top-left to bottom-right
  float u1 = (p.x + p.y) * 0.70710678;
  float v1 = (p.x - p.y) * 0.70710678;
  float end1 = clamp(abs(u1) / 0.60, 0.0, 1.0);
  float arch1 = sqrt(max(0.0, 1.0 - pow(max(end1, 1e-4), 2.5)));
  float rad1 = 0.228 * (0.70 + 0.32 * arch1);
  float a1 = abs(v1) / rad1;
  float cov1 = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, a1);
  float h1 = (cov1 > 0.001 && end1 < 0.995)
    ? sqrt(max(0.02, 1.0 - min(a1 * a1, 0.98))) * (0.20 + 0.56 * arch1) * cov1
    : -1.0;

  // Over-leg (/): bottom-left to top-right, riding plumply OVER the under-leg
  float u2 = (p.x - p.y) * 0.70710678;
  float v2 = (p.x + p.y) * 0.70710678;
  float end2 = clamp(abs(u2) / 0.60, 0.0, 1.0);
  float arch2 = sqrt(max(0.0, 1.0 - pow(max(end2, 1e-4), 2.5)));
  float rad2 = 0.232 * (0.72 + 0.32 * arch2);
  float a2 = abs(v2) / rad2;
  float cov2 = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, a2);
  float bridge = 1.0 + 0.22 * exp(-u2 * u2 * 14.0);
  float h2 = (cov2 > 0.001 && end2 < 0.995)
    ? sqrt(max(0.02, 1.0 - min(a2 * a2, 0.98))) * (0.26 + 0.72 * arch2) * bridge * cov2
    : -1.0;

  if (h1 < 0.0 && h2 < 0.0) return vec4(-1.0, 0.0, 0.0, 0.0);

  bool topLeg = h2 > 0.02 && (h1 < 0.0 || cov2 > 0.35);
  float h = topLeg ? h2 : h1;
  float u = topLeg ? u2 : u1;
  float v = topLeg ? v2 : v1;
  float rad = topLeg ? rad2 : rad1;
  float sNorm = clamp(v / rad, -0.99, 0.99);

  // Silky 6-strand cotton embroidery floss: parallel multi-strand grooves along the diagonal
  float strandLod = smoothstep(3.2, 16.0, stitchPx);
  float strandPhase = sNorm * 3.0 * PI + u * 2.4 + cellHash * 6.283;
  float sStr = sin(strandPhase);
  float cStr = cos(strandPhase);
  float groove = (pow(max(abs(sStr), 1e-4), 0.56) - 0.72) * strandLod;
  float strandSlope = (cStr * (sStr >= 0.0 ? 1.0 : -1.0)) * 0.36 * strandLod;

  // Fine glossy embroidery silk filaments at macro zoom
  float fibLod = smoothstep(8.0, 28.0, stitchPx);
  float fib = (valueNoise(vec2(sNorm * 24.0 + cellHash * 19.0, u * 4.0 + cellHash * 7.0)) - 0.5) * 1.15 * fibLod;

  // Subtle cast shadow where the top (/) leg crosses over the bottom (\) leg
  float crossShadow = topLeg ? 0.0 : -0.42 * (1.0 - smoothstep(rad2 * 0.85, rad2 * 1.75, abs(v2)));

  float du = (u / 0.60) * 0.48;
  float dv = sNorm * 0.92 + strandSlope * 0.55 + fib * 0.45;
  float slopeX = (du + dv) * 0.70710678;
  float slopeY = topLeg ? (-du + dv) * 0.70710678 : (du - dv) * 0.70710678;

  float finalH = h * (1.0 + groove * 0.24) + fib * 0.06;
  return vec4(finalH, slopeX, slopeY, groove * 0.85 + fib * 0.75 + crossShadow);
}

// Evaluate medieval Gobelins weft-faced tapestry weave: 2 tightly-packed interlocking
// horizontal wool weft cords per stitch row arching over staggered vertical warp ribs.
vec4 evalWeaveStitch(vec2 q, float stagger, float cellHash, float stitchPx, bool backFace) {
  float qy = fract(q.y * 2.0);
  float qx = fract(q.x + stagger * 0.5);
  float dy = (qy - 0.5) * 2.0; // [-1..1] across weft cord height

  float aa = clamp(1.1 / max(stitchPx, 1.5), 0.02, 0.24);
  float cordCov = 1.0 - smoothstep(0.86 - aa, 1.02 + aa, abs(dy));
  float weftCyl = sqrt(max(0.03, 1.0 - min(dy * dy * 0.90, 0.97)));

  // Horizontal wool weft arches up over each vertical warp cord and dips into the warp valley
  float warpArch = max(0.0, sin(qx * PI));
  float warpLift = backFace
    ? (0.38 + 0.46 * pow(max(warpArch, 1e-4), 0.65))
    : (0.28 + 0.72 * pow(max(warpArch, 1e-4), 0.72));

  float h = weftCyl * warpLift * cordCov;

  // Hand-spun horizontal wool weft twist & subtle loom slubbing at macro zoom
  float plyLod = smoothstep(3.0, 16.0, stitchPx);
  float cylAngle = asin(clamp(dy, -0.96, 0.96));
  float plyPhase = qx * 4.8 + cylAngle * 1.15 + cellHash * 6.283;
  float sPly = sin(plyPhase * 1.5);
  float cPly = cos(plyPhase * 1.5);
  float plyGroove = (pow(max(abs(sPly), 1e-4), 0.55) - 0.72) * plyLod;
  float plySlope = (cPly * (sPly >= 0.0 ? 1.0 : -1.0)) * 0.34 * plyLod;

  float fibLod = smoothstep(8.0, 28.0, stitchPx);
  float fibWarp = valueNoise(vec2(qx * 2.5 + cellHash * 11.0, plyPhase * 3.8)) * 2.0;
  float fib = (valueNoise(vec2(qx * 2.0 + cellHash * 17.0, plyPhase * 18.0 + fibWarp)) - 0.5) * 1.3 * fibLod;

  float warpSlopeX = cos(qx * PI) * (backFace ? 0.48 : 0.72);
  float slopeX = warpSlopeX + plySlope * 0.48 + fib * 0.25;
  float slopeY = dy * 0.88 + plySlope * 0.38 + fib * 0.55;

  float valleyAO = -0.35 * (1.0 - smoothstep(0.0, 0.22, warpArch));
  float finalH = h * (1.0 + plyGroove * 0.26) + fib * 0.08;
  return vec4(finalH, slopeX, slopeY, plyGroove * 0.95 + fib * 0.90 + valleyAO);
}

// Evaluate 1913 Filet Ancien au Point de Reprise (modeled on 1913 plates 0900/3200):
// Fine hand-knotted square linen net (reseau) with corner knots (~80% open transparent air);
// filled cells are densely darned in bright woven point-de-toile linen threads.
vec4 evalFiletStitch(vec2 q, bool isDarned, float cellHash, float stitchPx, bool backFace) {
  float aa = clamp(0.95 / max(stitchPx, 1.5), 0.015, 0.22);
  // Delicate knotted linen net cords (~80%+ open air per empty square, crisp up to 12x macro)
  float cordRad = mix(0.095, 0.062, smoothstep(3.2, 16.0, stitchPx));
  float dxEdge = min(q.x, 1.0 - q.x);
  float dyEdge = min(q.y, 1.0 - q.y);
  float knotDist = length(vec2(dxEdge, dyEdge));
  float knotRad = cordRad * 1.55;

  float aV = dxEdge / cordRad;
  float aH = dyEdge / cordRad;
  float aK = knotDist / knotRad;

  float covV = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, aV);
  float covH = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, aH);
  float covK = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, aK);

  // Recessed delicate net cords so solid darned motifs pop with luminous 1913 plate contrast
  float hV = covV > 0.001 ? sqrt(max(0.02, 1.0 - min(aV * aV, 0.98))) * 0.56 * covV : -1.0;
  float hH = covH > 0.001 ? sqrt(max(0.02, 1.0 - min(aH * aH, 0.98))) * 0.52 * covH : -1.0;
  float hK = covK > 0.001 ? sqrt(max(0.02, 1.0 - min(aK * aK, 0.98))) * 0.78 * covK : -1.0;

  float bestH = -1.0;
  vec2 bestSlope = vec2(0.0);
  float bestPly = 0.0;

  float plyLod = smoothstep(4.0, 18.0, stitchPx);

  if (hK > bestH) {
    bestH = hK;
    vec2 kDir = vec2(q.x < 0.5 ? q.x : q.x - 1.0, q.y < 0.5 ? q.y : q.y - 1.0) / max(knotRad, 1e-4);
    bestSlope = kDir * 0.9;
    bestPly = 0.12 * plyLod;
  }
  if (hV > bestH) {
    bestH = hV;
    float sgn = q.x < 0.5 ? 1.0 : -1.0;
    float twist = sin(q.y * 18.0 + cellHash * 6.283) * 0.24 * plyLod;
    bestSlope = vec2(sgn * (dxEdge / cordRad) * 0.85, twist * 0.5);
    bestPly = twist;
  }
  if (hH > bestH) {
    bestH = hH;
    float sgn = q.y < 0.5 ? 1.0 : -1.0;
    float twist = sin(q.x * 18.0 + cellHash * 6.283) * 0.24 * plyLod;
    bestSlope = vec2(twist * 0.5, sgn * (dyEdge / cordRad) * 0.85);
    bestPly = twist;
  }

  if (isDarned) {
    // Dense point de toile: 2 horizontal & 2 vertical linen darning bars filling the square plumply
    float subX = fract(q.x * 2.0) - 0.5;
    float subY = fract(q.y * 2.0) - 0.5;
    float colIdx = floor(q.x * 2.0);
    float rowIdx = floor(q.y * 2.0);
    float overH = mod(colIdx + rowIdx + (backFace ? 1.0 : 0.0), 2.0);

    float threadRad = mix(0.50, 0.41, smoothstep(4.0, 18.0, stitchPx));
    float aDh = abs(subY) / threadRad;
    float aDv = abs(subX) / threadRad;
    float covDh = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, aDh);
    float covDv = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, aDv);

    float archH = 0.78 + 0.22 * sin(fract(q.x * 2.0) * PI);
    float archV = 0.78 + 0.22 * sin(fract(q.y * 2.0) * PI);
    float hDh = covDh > 0.001
      ? sqrt(max(0.02, 1.0 - min(aDh * aDh, 0.98))) * (overH > 0.5 ? 1.00 : 0.72) * archH * covDh
      : -1.0;
    float hDv = covDv > 0.001
      ? sqrt(max(0.02, 1.0 - min(aDv * aDv, 0.98))) * (overH > 0.5 ? 0.72 : 1.00) * archV * covDv
      : -1.0;

    if (hDh > bestH) {
      bestH = hDh;
      float tw = sin(q.x * 22.0 + subY * 8.0 + cellHash * 6.283) * 0.24 * plyLod;
      bestSlope = vec2(cos(fract(q.x * 2.0) * PI) * 0.35 + tw * 0.4, (subY / threadRad) * 0.85);
      bestPly = tw + (overH > 0.5 ? 0.10 : -0.14);
    }
    if (hDv > bestH) {
      bestH = hDv;
      float tw = sin(q.y * 22.0 + subX * 8.0 + cellHash * 6.283) * 0.24 * plyLod;
      bestSlope = vec2((subX / threadRad) * 0.85, cos(fract(q.y * 2.0) * PI) * 0.35 + tw * 0.4);
      bestPly = tw + (overH > 0.5 ? -0.14 : 0.10);
    }
  }

  return vec4(bestH, bestSlope.x, bestSlope.y, bestPly);
}

// Evaluate one stockinette V-stitch (front) or purl bump (back) with procedural
// 3-ply twisted wool strands & parallel spun filaments up to 12x macro zoom.
vec4 evalStitch(vec2 q, float stretch, float cellHash, float stitchPx, bool backFace) {
  if (q.y < -0.28 || q.y > 1.26) return vec4(-1.0, 0.0, 0.0, 0.0);

  if (backFace) {
    // Reverse side of stockinette knitting: horizontal purl bumps!
    vec2 bp = vec2((q.x - 0.5) * 1.45, (q.y - 0.5) * 1.75);
    float d2 = dot(bp, bp);
    if (d2 >= 1.0) return vec4(-1.0, 0.0, 0.0, 0.0);
    float h = sqrt(1.0 - d2) * 0.85;
    float ply = sin(q.x * 14.0 + q.y * 6.0 + cellHash * 6.283) * smoothstep(4.0, 18.0, stitchPx);
    return vec4(h + ply * 0.05, bp.x * 0.75, bp.y * 0.85, ply * 0.35);
  }

  float jitterX = (cellHash - 0.5) * 0.030;
  float yc = clamp(q.y, -0.22, 1.22);

  float bend = sin(clamp(yc, 0.0, 1.0) * PI) * 0.042;
  float xL = 0.195 + 0.255 * clamp(yc, -0.18, 1.18) - bend + jitterX;
  float xR = 1.0 - (0.195 + 0.255 * clamp(yc, -0.18, 1.18) - bend) + jitterX;

  float arch = sin(clamp((q.y + 0.24) / 1.48, 0.0, 1.0) * PI);
  float rad = mix(0.234, 0.168, clamp(stretch, 0.0, 1.0)) * (0.85 + 0.17 * arch);

  float dL = q.x - xL;
  float dR = q.x - xR;
  float aL = abs(dL) / rad;
  float aR = abs(dR) / rad;

  float aa = clamp(1.35 / max(stitchPx, 1.5), 0.015, 0.28);
  float covL = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, aL);
  float covR = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, aR);

  float archLift = 0.22 + 0.78 * pow(max(0.0, arch), 0.85);
  float hL = covL > 0.001 ? sqrt(max(0.02, 1.0 - min(aL * aL, 0.98))) * archLift * covL : -1.0;
  float hR = covR > 0.001 ? sqrt(max(0.02, 1.0 - min(aR * aR, 0.98))) * archLift * covR : -1.0;
  hR *= 0.985;

  if (hL < 0.0 && hR < 0.0) return vec4(-1.0, 0.0, 0.0, 0.0);

  bool isLeft = hL >= hR;
  float h = isLeft ? hL : hR;
  float signedD = clamp(isLeft ? (dL / rad) : (dR / rad), -0.99, 0.99);
  float sideSign = isLeft ? 1.0 : -1.0;

  // Elongated 3-ply twisted worsted wool strands
  float cylAngle = asin(signedD);
  float legCoord = q.y * 1.15;
  float plyPhase = legCoord * 4.35 + cylAngle * sideSign * 1.15 + cellHash * 6.283;

  float plyLod = smoothstep(3.2, 18.0, stitchPx);
  float sPly = sin(plyPhase * 1.5);
  float cPly = cos(plyPhase * 1.5);
  float plyRidge = pow(abs(sPly), 0.52);
  float plyGroove = (plyRidge - 0.72) * plyLod;
  float plySlope = (cPly * (sPly >= 0.0 ? 1.0 : -1.0)) * (0.38 * plyLod + 0.12 * smoothstep(3.0, 8.5, stitchPx));

  // Fine silky spun wool filaments aligned along each twisted ply
  float fibLod = smoothstep(8.0, 30.0, stitchPx);
  float fibWarp = valueNoise(vec2(plyPhase * 4.5 + cellHash * 13.0, legCoord * 2.2)) * 2.4;
  float fib1 = valueNoise(vec2(plyPhase * 22.0 + fibWarp, legCoord * 1.4 + cellHash * 17.0));
  float fib2 = valueNoise(vec2(plyPhase * 46.0 - fibWarp * 0.7, legCoord * 2.4 + cellHash * 31.0));
  float fibStrand = sin(plyPhase * 26.0 + fibWarp * 2.8) * 0.45;
  float filaments = ((fib1 * 0.55 + fib2 * 0.45 - 0.5) * 1.4 + fibStrand * 0.45) * fibLod;

  float slopeX = signedD * 0.90 + plySlope * 0.54 * sideSign + filaments * 0.65;
  float archSlope = cos(clamp((q.y + 0.24) / 1.48, 0.0, 1.0) * PI) * 0.54;
  float slopeY = -archSlope - signedD * 0.22 * sideSign + plySlope * 0.68 + filaments * 0.30;

  float finalH = h * (1.0 + plyGroove * 0.34) + filaments * 0.11;
  return vec4(finalH, slopeX, slopeY, plyGroove * 1.15 + filaments * 1.10);
}

void main() {
  float eDist = edgeMask(vUv);
  if (eDist < 0.0) discard;

  bool backFace = !gl_FrontFacing;
  vec3 clothNormal = normalize(backFace ? -vNormal : vNormal);

  vec2 g = vUv * uGridSize;
  vec2 baseCell = floor(g);
  // Perspective-aware stitch size in pixels for smooth LOD across 1x..12x zoom
  float perspScale = 4.2 / max(0.8, 4.2 - vWorldPos.z);
  float stitchPx = (uResolution.x * (1.0 / max(0.5, uViewHalfW)) * max(1.0, uZoom) * perspScale) / uGridSize.x;

  float subOff = 0.25 / max(stitchPx, 1.0);
  float bestH = -1.0;
  vec2 bestSlope = vec2(0.0);
  float bestPly = 0.0;
  vec3 bestCol = vec3(0.0);
  float bestHash = 0.5;

  float hSum = 0.0;
  vec2 slopeSum = vec2(0.0);
  float plySum = 0.0;
  vec3 colSum = vec3(0.0);
  float hashSum = 0.0;
  float hitCount = 0.0;

  for (int tap = 0; tap < 2; tap++) {
    vec2 gt = g + vec2(tap == 0 ? -subOff : subOff, 0.0);
    vec2 cellBase = floor(gt);
    float tapH = -1.0;
    vec2 tapSlope = vec2(0.0);
    float tapPly = 0.0;
    vec3 tapCol = samplePatternColor(cellBase);
    float tapHash = hash21(cellBase + vec2(17.3, 31.7));

    if (uFabric >= 2.5) {
      // 1913 Filet Lace: delicate knotted linen net (open where alpha < 0.85) + luminous point de toile
      vec4 rgba = samplePatternRGBA(cellBase);
      bool isDarned = rgba.a > 0.85;
      vec4 st = evalFiletStitch(gt - cellBase, isDarned, tapHash, stitchPx, backFace);
      tapH = st.x;
      tapSlope = st.yz;
      tapPly = st.w;
      vec3 netFlax = mix(vec3(0.58, 0.53, 0.46), vec3(0.74, 0.70, 0.63), uDarkMode);
      vec3 motifCol = rgba.rgb;
      // On dark themes, lift pure neutral charcoal mono motifs to luminous antique ivory lace
      float maxC = max(motifCol.r, max(motifCol.g, motifCol.b));
      float minC = min(motifCol.r, min(motifCol.g, motifCol.b));
      if (uDarkMode > 0.5 && maxC < 0.22 && (maxC - minC) < 0.06) {
        motifCol = vec3(0.94, 0.90, 0.83);
      }
      tapCol = isDarned ? motifCol : netFlax;
    } else if (uFabric > 0.5 && uFabric < 1.5) {
      // Cross-stitch: one crisp counted X per Aida square
      vec4 st = evalCrossStitch(gt - cellBase, tapHash, stitchPx, backFace);
      tapH = st.x;
      tapSlope = st.yz;
      tapPly = st.w;
    } else if (uFabric >= 1.5) {
      // Tapestry weave: 2 interlocking horizontal weft rows per pattern cell (brick-staggered across warp ribs)
      vec2 q = gt - cellBase;
      float subRow = floor(q.y * 2.0);
      float stagger = subRow;
      vec2 sampleCell = vec2(floor(gt.x + stagger * 0.5), cellBase.y);
      float wHash = hash21(sampleCell + vec2(17.3, 31.7 + subRow * 13.1));
      vec4 st = evalWeaveStitch(q, stagger, wHash, stitchPx, backFace);
      tapH = st.x;
      tapSlope = st.yz;
      tapPly = st.w;
      tapCol = samplePatternColor(sampleCell);
      tapHash = wHash;
    } else {
      // Stockinette knit: interlocking vertical V-loops overlapping across rows & columns
      float fxLocal = gt.x - cellBase.x;
      float sideCol = fxLocal < 0.22 ? -1.0 : (fxLocal > 0.78 ? 1.0 : 0.0);

      for (int dr = -1; dr <= 1; dr++) {
        vec2 cell = cellBase + vec2(0.0, float(dr));
        if (cell.y >= 0.0 && cell.y < uGridSize.y) {
          float hSeed = hash21(cell + vec2(17.3, 31.7));
          vec4 st = evalStitch(gt - cell, max(0.0, vStretch), hSeed, stitchPx, backFace);
          float depthBias = float(-dr) * 0.04;
          if (st.x + depthBias > tapH) {
            tapH = st.x;
            tapSlope = st.yz;
            tapPly = st.w;
            tapCol = samplePatternColor(cell);
            tapHash = hSeed;
          }
        }
        if (sideCol != 0.0) {
          vec2 nCell = cellBase + vec2(sideCol, float(dr));
          if (nCell.x >= 0.0 && nCell.x < uGridSize.x && nCell.y >= 0.0 && nCell.y < uGridSize.y) {
            float nSeed = hash21(nCell + vec2(17.3, 31.7));
            vec4 nSt = evalStitch(gt - nCell, max(0.0, vStretch), nSeed, stitchPx, backFace);
            float depthBias = float(-dr) * 0.04 - 0.01;
            if (nSt.x + depthBias > tapH) {
              tapH = nSt.x;
              tapSlope = nSt.yz;
              tapPly = nSt.w;
              tapCol = samplePatternColor(nCell);
              tapHash = nSeed;
            }
          }
        }
      }
    }

    if (tapH > 0.0) {
      hSum += tapH;
      slopeSum += tapSlope;
      plySum += tapPly;
      hitCount += 1.0;
    }
    colSum += tapCol;
    hashSum += tapHash;
  }

  if (hitCount > 0.0) {
    bestH = hSum * 0.5;
    bestSlope = slopeSum / hitCount;
    bestPly = plySum / hitCount;
  }
  bestCol = colSum * 0.5;
  bestHash = hashSum * 0.5;

  bool isTopBotBorder = g.y < 1.1 || g.y > uGridSize.y - 1.1;
  bool isSideBorder = g.x < 1.1 || g.x > uGridSize.x - 1.1;
  if (uFabric < 0.5 && isTopBotBorder && bestH < 0.35) {
    float fx = fract(g.x) - 0.5;
    float loopCrown = sqrt(max(0.0, 1.0 - min(1.0, (fx * 2.15) * (fx * 2.15))));
    bestH = max(bestH, loopCrown * 0.82);
    bestSlope = vec2(fx * 1.4, g.y < 1.1 ? -0.45 : 0.45);
    bestCol = samplePatternColor(vec2(baseCell.x, g.y < 1.1 ? 0.0 : uGridSize.y - 1.0));
  }

  float fiberDetail = smoothstep(2.5, 7.5, stitchPx);
  float fiber1 = valueNoise(g * vec2(5.5, 9.0));
  float fiber2 = valueNoise(g * vec2(14.0, 22.0));
  float fuzz = ((fiber1 * 0.65 + fiber2 * 0.35 * fiberDetail) - 0.5) * (0.65 + 0.35 * fiberDetail);

  bool isCross = uFabric > 0.5 && uFabric < 1.5;
  bool isWeave = uFabric >= 1.5 && uFabric < 2.5;
  bool isFilet = uFabric >= 2.5;

  // True see-through open knotted net holes in Filet Lace mode (preserves 3D depth occlusion!)
  if (isFilet && bestH <= 0.02) discard;

  // Exposed Aida linen ground + corner eyelets between cross-stitch X arms
  vec2 qCell = fract(g);
  float aidaHole = length(min(qCell, 1.0 - qCell));
  float aidaBasket =
    (sin(qCell.x * 4.0 * PI) * 0.5 + sin(qCell.y * 4.0 * PI) * 0.5) *
    smoothstep(3.0, 14.0, stitchPx);
  vec3 aidaCol = vec3(0.84, 0.79, 0.70) * (0.94 + aidaBasket * 0.06);
  float aidaHoleDark = smoothstep(0.055, 0.145, aidaHole);

  vec3 baseYarn = bestH > 0.0
    ? (isCross ? mix(aidaCol, bestCol, smoothstep(0.02, 0.34, bestH)) : bestCol)
    : (isCross ? aidaCol : samplePatternColor(baseCell));
  // Knotted linen warp fringe along bottom edge of Tapestry Weave
  if (isWeave && g.y > uGridSize.y - 0.65) {
    float fringeBlend = smoothstep(uGridSize.y - 0.65, uGridSize.y - 0.15, g.y);
    baseYarn = mix(baseYarn, vec3(0.79, 0.73, 0.62), fringeBlend * 0.82);
  }
  // Reverse side reads slightly darker & warmer like real backing
  if (backFace) baseYarn *= isCross ? 0.88 : 0.82;
  float heather = isCross
    ? mix(0.95, 1.05, bestHash)
    : mix(0.90, 1.11, bestHash);
  float fuzzAmp = isCross ? 0.022 : 0.044;
  vec3 yarnAlbedo = clamp(baseYarn * heather + vec3(fuzz * fuzzAmp, fuzz * fuzzAmp * 0.91, fuzz * fuzzAmp * 0.77), vec3(0.02), vec3(0.98));

  // Build tangent basis on the 3D folded cloth surface so stitch lighting follows true 3D folds!
  vec3 T = normalize(vec3(1.0, 0.0, -clothNormal.x / max(0.35, abs(clothNormal.z))));
  vec3 B = normalize(cross(clothNormal, T));
  vec3 stitchLocal = bestH > 0.0
    ? normalize(vec3(bestSlope.x * 0.72, -bestSlope.y * 0.72, 1.0))
    : vec3(0.0, 0.0, 1.0);
  vec3 N = normalize(T * stitchLocal.x + B * stitchLocal.y + clothNormal * stitchLocal.z);

  // Warm upper-left studio key light (+Y is UP in 3D world space!)
  vec3 L = normalize(vec3(-0.46 + uLightShift.x * 0.25, 0.52 - uLightShift.y * 0.25, 0.72));
  vec3 Lfill = normalize(vec3(0.55, -0.25, 0.80));

  float ndl = dot(N, L);
  float wrapKey = clamp((ndl + 0.44) / 1.44, 0.0, 1.0);
  float fill = clamp((dot(N, Lfill) + 0.52) / 1.52, 0.0, 1.0) * 0.28;

  // True 3D sculptural fold shading from real mesh normals + depth
  float macroLight = dot(clothNormal, L);
  float foldShade = clamp(0.76 + macroLight * 0.36 + vWorldPos.z * 0.24, 0.54, 1.14);

  // Velvet/Charlie grazing lambswool sheen (knit/weave) or silkier embroidery specular highlight (cross-stitch)
  vec3 V = normalize(vec3(0.0, 0.0, 4.2) - vWorldPos);
  vec3 H = normalize(L + V);
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float clothNdv = clamp(dot(clothNormal, V), 0.0, 1.0);
  float silkSpec = (isCross && bestH > 0.0) ? pow(max(1e-4, dot(N, H)), 14.0) * 0.22 * foldShade : 0.0;
  float rim = pow(max(1e-4, 1.0 - ndv), 2.3) * (isCross ? 0.08 : 0.14);
  float woolSheen = pow(max(1e-4, 1.0 - clothNdv), 3.2) * (isCross ? 0.04 : (isFilet ? 0.07 : 0.13)) * foldShade;

  float yarnAO;
  if (bestH > 0.0) {
    yarnAO = mix(0.42, 1.00, smoothstep(0.0, 0.76, bestH)) + bestPly * (isCross ? 0.18 : 0.22);
  } else if (isCross) {
    // Oatmeal Aida cloth peeking through the X gaps with dark corner needle holes
    yarnAO = mix(0.24, 0.74, aidaHoleDark);
  } else {
    yarnAO = mix(0.28, 0.12, clamp(vStretch, 0.0, 1.0));
  }

  float borderRim = (isTopBotBorder || isSideBorder) ? 1.03 : 1.0;

  vec3 lightTint = mix(vec3(0.88, 0.85, 0.80), vec3(1.02, 1.00, 0.95), wrapKey);
  float totalLight = (0.34 + wrapKey * 0.66 + fill * 0.88) * foldShade * yarnAO * borderRim;

  vec3 sheenCol = mix(yarnAlbedo, vec3(0.98, 0.95, 0.89), 0.35);
  vec3 col = yarnAlbedo * lightTint * totalLight + yarnAlbedo * rim + sheenCol * woolSheen + vec3(silkSpec);

  // Macro wispy flyaway wool hairs (full on knit, moderate on woven wool, minimal on cotton/linen)
  float flyScale = (isCross || isFilet) ? 0.16 : (isWeave ? 0.62 : 1.0);
  float flyLod = smoothstep(14.0, 44.0, stitchPx) * flyScale;
  if (flyLod > 0.01) {
    float w1 = valueNoise(g * 1.45 + vec2(3.1, 7.4)) * 2.6;
    float w2 = valueNoise(g * 1.95 + vec2(11.7, 2.9)) * 2.8;
    float w3 = valueNoise(g * 2.40 + vec2(5.3, 14.1)) * 2.3;
    float hLine1 = abs(sin((g.x * 5.8 + g.y * 3.6 + w1) * PI));
    float hLine2 = abs(sin((g.x * 4.5 - g.y * 6.2 + w2) * PI));
    float hLine3 = abs(sin((g.x * 8.6 - g.y * 2.8 + w3) * PI));
    float hLine4 = abs(sin((g.x * 2.9 + g.y * 7.8 + w2 * 0.9) * PI));
    float mask1 = smoothstep(0.40, 0.68, valueNoise(g * 1.8 + vec2(1.9, 5.2)));
    float mask2 = smoothstep(0.42, 0.70, valueNoise(g * 2.1 + vec2(8.3, 1.4)));
    float mask3 = smoothstep(0.46, 0.74, valueNoise(g * 2.5 + vec2(4.1, 9.8)));
    float mask4 = smoothstep(0.44, 0.72, valueNoise(g * 1.9 + vec2(13.2, 6.7)));
    float hair1 = (1.0 - smoothstep(0.0, 0.085, hLine1)) * mask1;
    float hair2 = (1.0 - smoothstep(0.0, 0.080, hLine2)) * mask2;
    float hair3 = (1.0 - smoothstep(0.0, 0.072, hLine3)) * mask3;
    float hair4 = (1.0 - smoothstep(0.0, 0.075, hLine4)) * mask4;
    float edgeZone = bestH < 0.58 ? 1.0 : 0.55;
    float hairAmt = clamp((hair1 + hair2 + hair3 * 0.85 + hair4 * 0.75) * edgeZone * flyLod * 0.52, 0.0, 0.68);
    vec3 hairCol = clamp(yarnAlbedo * 1.28 + vec3(0.11), vec3(0.0), vec3(0.97)) * foldShade;
    col = mix(col, hairCol, hairAmt);
  }

  float edgeThickness = smoothstep(0.0, 0.012, eDist);
  col *= mix(0.84, 1.0, edgeThickness);
  col = clamp(col, vec3(0.0), vec3(1.0));

  gl_FragColor = vec4(col, 1.0);
}
`;

function compileShader(gl: WebGLRenderingContext, type: number, src: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function linkProgram(gl: WebGLRenderingContext, vsSrc: string, fsSrc: string): WebGLProgram | null {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  if (!vs || !fs) return null;
  const prog = gl.createProgram();
  if (!prog) return null;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    gl.deleteProgram(prog);
    return null;
  }
  return prog;
}

export interface KnitRenderParams {
  cloth: KnitCloth;
  dark: boolean;
  lightX: number;
  lightY: number;
  zoom?: number;
  panX?: number;
  panY?: number;
  fabric?: FabricStyle;
  viewHalfW?: number;
  /** Render the projected 3D cast shadow on the wall plane behind the cloth (default `true`). */
  shadow?: boolean;
}

export interface KnitRenderer {
  readonly isWebGL: boolean;
  resize(widthPx: number, heightPx: number): void;
  setGridSize(cols: number, rows: number): void;
  uploadPattern(rgba: Uint8Array): void;
  render(params: KnitRenderParams): void;
  destroy(): void;
}

/**
 * Shared single-WebGL-context pool that blits rendered cloth frames onto any number of
 * 2D target canvases — avoids hitting browser WebGL context limits on gallery pages.
 */
export interface KnitPool {
  readonly isWebGL: boolean;
  renderToCanvas(
    targetCanvas: HTMLCanvasElement,
    cols: number,
    rows: number,
    pattern: Uint8Array,
    params: KnitRenderParams
  ): void;
  destroy(): void;
}

export function createKnitPool(): KnitPool {
  if (typeof document === "undefined") {
    throw new Error("knit-cloth: createKnitPool requires a browser DOM");
  }
  const offscreen = document.createElement("canvas");
  const renderer = createKnitRenderer(offscreen, 144, 84);
  const ctxMap = new WeakMap<HTMLCanvasElement, CanvasRenderingContext2D>();

  return {
    isWebGL: renderer.isWebGL,
    renderToCanvas(targetCanvas, cols, rows, pattern, params) {
      const w = targetCanvas.width;
      const h = targetCanvas.height;
      if (w <= 0 || h <= 0) return;
      let ctx = ctxMap.get(targetCanvas);
      if (!ctx) {
        const next = targetCanvas.getContext("2d");
        if (!next) return;
        ctx = next;
        ctxMap.set(targetCanvas, ctx);
      }
      renderer.setGridSize(cols, rows);
      renderer.resize(w, h);
      renderer.uploadPattern(pattern);
      renderer.render(params);
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(offscreen, 0, 0, w, h);
    },
    destroy() {
      renderer.destroy();
    },
  };
}

export function createKnitRenderer(
  canvas: HTMLCanvasElement,
  initialCols = 144,
  initialRows = 84
): KnitRenderer {
  const gl = canvas.getContext("webgl", {
    alpha: true,
    antialias: true,
    depth: true,
    premultipliedAlpha: true,
    powerPreference: "default",
    preserveDrawingBuffer: false,
  });

  if (gl) {
    const r = tryCreateWebGLRenderer(gl, canvas, initialCols, initialRows);
    if (r) return r;
  }

  return createCanvas2DFallback(canvas, initialCols, initialRows);
}

interface GlResources {
  shadowProg: WebGLProgram;
  clothProg: WebGLProgram;
  vbo: WebGLBuffer;
  ibo: WebGLBuffer;
  patternTex: WebGLTexture;
  sLoc: {
    aPos: number;
    aUv: number;
    uAspect: WebGLUniformLocation | null;
    uYBias: WebGLUniformLocation | null;
    uZoom: WebGLUniformLocation | null;
    uPan: WebGLUniformLocation | null;
    uLightShift: WebGLUniformLocation | null;
    uDarkMode: WebGLUniformLocation | null;
    uFabric: WebGLUniformLocation | null;
    uPattern: WebGLUniformLocation | null;
    uViewHalfW: WebGLUniformLocation | null;
  };
  cLoc: {
    aPos: number;
    aNormal: number;
    aUv: number;
    aStretch: number;
    uPattern: WebGLUniformLocation | null;
    uGridSize: WebGLUniformLocation | null;
    uResolution: WebGLUniformLocation | null;
    uAspect: WebGLUniformLocation | null;
    uYBias: WebGLUniformLocation | null;
    uLightShift: WebGLUniformLocation | null;
    uZoom: WebGLUniformLocation | null;
    uPan: WebGLUniformLocation | null;
    uFabric: WebGLUniformLocation | null;
    uDarkMode: WebGLUniformLocation | null;
    uViewHalfW: WebGLUniformLocation | null;
  };
}

function buildGlResources(
  gl: WebGLRenderingContext,
  cols: number,
  rows: number,
  patternData: Uint8Array
): GlResources | null {
  const shadowProg = linkProgram(gl, SHADOW_VERT, SHADOW_FRAG);
  const clothProg = linkProgram(gl, CLOTH_VERT, CLOTH_FRAG);
  if (!shadowProg || !clothProg) return null;

  const vbo = gl.createBuffer();
  const ibo = gl.createBuffer();
  const patternTex = gl.createTexture();
  if (!vbo || !ibo || !patternTex) return null;

  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, patternTex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, cols, rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, patternData);

  return {
    shadowProg,
    clothProg,
    vbo,
    ibo,
    patternTex,
    sLoc: {
      aPos: gl.getAttribLocation(shadowProg, "aPos"),
      aUv: gl.getAttribLocation(shadowProg, "aUv"),
      uAspect: gl.getUniformLocation(shadowProg, "uAspect"),
      uYBias: gl.getUniformLocation(shadowProg, "uYBias"),
      uZoom: gl.getUniformLocation(shadowProg, "uZoom"),
      uPan: gl.getUniformLocation(shadowProg, "uPan"),
      uLightShift: gl.getUniformLocation(shadowProg, "uLightShift"),
      uDarkMode: gl.getUniformLocation(shadowProg, "uDarkMode"),
      uFabric: gl.getUniformLocation(shadowProg, "uFabric"),
      uPattern: gl.getUniformLocation(shadowProg, "uPattern"),
      uViewHalfW: gl.getUniformLocation(shadowProg, "uViewHalfW"),
    },
    cLoc: {
      aPos: gl.getAttribLocation(clothProg, "aPos"),
      aNormal: gl.getAttribLocation(clothProg, "aNormal"),
      aUv: gl.getAttribLocation(clothProg, "aUv"),
      aStretch: gl.getAttribLocation(clothProg, "aStretch"),
      uPattern: gl.getUniformLocation(clothProg, "uPattern"),
      uGridSize: gl.getUniformLocation(clothProg, "uGridSize"),
      uResolution: gl.getUniformLocation(clothProg, "uResolution"),
      uAspect: gl.getUniformLocation(clothProg, "uAspect"),
      uYBias: gl.getUniformLocation(clothProg, "uYBias"),
      uLightShift: gl.getUniformLocation(clothProg, "uLightShift"),
      uZoom: gl.getUniformLocation(clothProg, "uZoom"),
      uPan: gl.getUniformLocation(clothProg, "uPan"),
      uFabric: gl.getUniformLocation(clothProg, "uFabric"),
      uDarkMode: gl.getUniformLocation(clothProg, "uDarkMode"),
      uViewHalfW: gl.getUniformLocation(clothProg, "uViewHalfW"),
    },
  };
}

function tryCreateWebGLRenderer(
  gl: WebGLRenderingContext,
  canvas: HTMLCanvasElement,
  initialCols: number,
  initialRows: number
): KnitRenderer | null {
  let cols = initialCols;
  let rows = initialRows;
  let lastPattern: Uint8Array = new Uint8Array(cols * rows * 4);
  let res: GlResources | null = buildGlResources(gl, cols, rows, lastPattern);
  if (!res) return null;

  let meshNx = 0;
  let meshNy = 0;
  let indexCount = 0;
  let vboBytes = 0;
  let contextLost = false;
  const strideBytes = VERTEX_STRIDE * 4;

  const onContextLost = (e: Event) => {
    e.preventDefault();
    contextLost = true;
    res = null;
    meshNx = 0;
    meshNy = 0;
    vboBytes = 0;
  };
  const onContextRestored = () => {
    contextLost = false;
    res = buildGlResources(gl, cols, rows, lastPattern);
    gl.viewport(0, 0, canvas.width, canvas.height);
  };
  canvas.addEventListener("webglcontextlost", onContextLost);
  canvas.addEventListener("webglcontextrestored", onContextRestored);

  return {
    isWebGL: true,
    resize(widthPx: number, heightPx: number) {
      if (canvas.width !== widthPx || canvas.height !== heightPx) {
        canvas.width = widthPx;
        canvas.height = heightPx;
      }
      if (!contextLost) gl.viewport(0, 0, widthPx, heightPx);
    },
    setGridSize(nextCols: number, nextRows: number) {
      if (nextCols === cols && nextRows === rows) return;
      cols = nextCols;
      rows = nextRows;
      lastPattern = new Uint8Array(cols * rows * 4);
      if (contextLost || !res) return;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, res.patternTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, cols, rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, lastPattern);
    },
    uploadPattern(rgba: Uint8Array) {
      lastPattern = rgba;
      if (contextLost || !res) return;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, res.patternTex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, cols, rows, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
    },
    render({ cloth, dark, lightX, lightY, zoom = 1, panX = 0, panY = 0, fabric, viewHalfW = VIEW_HALF_W, shadow = true }) {
      if (contextLost || !res) return;
      const { shadowProg, clothProg, vbo, ibo, patternTex, sLoc, cLoc } = res;

      // Dynamically resize GPU buffers whenever a cloth with different nx × ny is rendered
      if (cloth.nx !== meshNx || cloth.ny !== meshNy) {
        meshNx = cloth.nx;
        meshNy = cloth.ny;
        indexCount = cloth.indices.length;
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, cloth.indices, gl.STATIC_DRAW);
      }

      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      if (cloth.vertexData.byteLength !== vboBytes) {
        vboBytes = cloth.vertexData.byteLength;
        gl.bufferData(gl.ARRAY_BUFFER, cloth.vertexData, gl.DYNAMIC_DRAW);
      } else {
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, cloth.vertexData);
      }
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);

      const activeFabric = fabric ?? cloth.getFabricStyle();
      const fabricCode =
        activeFabric === "cross"
          ? 1.0
          : activeFabric === "weave"
            ? 2.0
            : activeFabric === "filet"
              ? 3.0
              : 0.0;
      const aspect = canvas.width / Math.max(1, canvas.height);
      const yBias = -0.035 * cloth.height;

      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

      // --- Pass 1: Soft projected 3D cast shadow on the gallery wall ---
      if (shadow) {
        gl.disable(gl.DEPTH_TEST);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.useProgram(shadowProg);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, patternTex);
        gl.uniform1i(sLoc.uPattern, 0);
        gl.uniform1f(sLoc.uFabric, fabricCode);
        gl.uniform1f(sLoc.uAspect, aspect);
        gl.uniform1f(sLoc.uYBias, yBias);
        gl.uniform1f(sLoc.uZoom, zoom);
        gl.uniform2f(sLoc.uPan, panX, panY);
        gl.uniform2f(sLoc.uLightShift, lightX, lightY);
        gl.uniform1f(sLoc.uDarkMode, dark ? 1.0 : 0.0);
        gl.uniform1f(sLoc.uViewHalfW, viewHalfW);

        if (sLoc.aPos >= 0) {
          gl.enableVertexAttribArray(sLoc.aPos);
          gl.vertexAttribPointer(sLoc.aPos, 3, gl.FLOAT, false, strideBytes, 0);
        }
        if (sLoc.aUv >= 0) {
          gl.enableVertexAttribArray(sLoc.aUv);
          gl.vertexAttribPointer(sLoc.aUv, 2, gl.FLOAT, false, strideBytes, 6 * 4);
        }
        gl.drawElements(gl.TRIANGLES, indexCount, gl.UNSIGNED_SHORT, 0);
      }

      // --- Pass 2: True 3D depth-buffered knitted wool tapestry mesh ---
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LESS);
      gl.disable(gl.BLEND);
      gl.useProgram(clothProg);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, patternTex);
      gl.uniform1i(cLoc.uPattern, 0);
      gl.uniform2f(cLoc.uGridSize, cols, rows);
      gl.uniform2f(cLoc.uResolution, canvas.width, canvas.height);
      gl.uniform1f(cLoc.uAspect, aspect);
      gl.uniform1f(cLoc.uYBias, yBias);
      gl.uniform2f(cLoc.uLightShift, lightX, lightY);
      gl.uniform1f(cLoc.uZoom, zoom);
      gl.uniform2f(cLoc.uPan, panX, panY);
      gl.uniform1f(cLoc.uFabric, fabricCode);
      gl.uniform1f(cLoc.uDarkMode, dark ? 1.0 : 0.0);
      gl.uniform1f(cLoc.uViewHalfW, viewHalfW);

      if (cLoc.aPos >= 0) {
        gl.enableVertexAttribArray(cLoc.aPos);
        gl.vertexAttribPointer(cLoc.aPos, 3, gl.FLOAT, false, strideBytes, 0);
      }
      if (cLoc.aNormal >= 0) {
        gl.enableVertexAttribArray(cLoc.aNormal);
        gl.vertexAttribPointer(cLoc.aNormal, 3, gl.FLOAT, false, strideBytes, 3 * 4);
      }
      if (cLoc.aUv >= 0) {
        gl.enableVertexAttribArray(cLoc.aUv);
        gl.vertexAttribPointer(cLoc.aUv, 2, gl.FLOAT, false, strideBytes, 6 * 4);
      }
      if (cLoc.aStretch >= 0) {
        gl.enableVertexAttribArray(cLoc.aStretch);
        gl.vertexAttribPointer(cLoc.aStretch, 1, gl.FLOAT, false, strideBytes, 8 * 4);
      }
      gl.drawElements(gl.TRIANGLES, indexCount, gl.UNSIGNED_SHORT, 0);
    },
    destroy() {
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
      if (res && !contextLost) {
        gl.deleteTexture(res.patternTex);
        gl.deleteBuffer(res.vbo);
        gl.deleteBuffer(res.ibo);
        gl.deleteProgram(res.shadowProg);
        gl.deleteProgram(res.clothProg);
      }
      res = null;
    },
  };
}

function createCanvas2DFallback(
  canvas: HTMLCanvasElement,
  initialCols: number,
  initialRows: number
): KnitRenderer {
  const ctx = canvas.getContext("2d");
  let cols = initialCols;
  let rows = initialRows;
  let lastGrid: Uint8Array = new Uint8Array(cols * rows * 4);

  return {
    isWebGL: false,
    resize(widthPx: number, heightPx: number) {
      if (canvas.width !== widthPx || canvas.height !== heightPx) {
        canvas.width = widthPx;
        canvas.height = heightPx;
      }
    },
    setGridSize(nextCols: number, nextRows: number) {
      cols = nextCols;
      rows = nextRows;
      lastGrid = new Uint8Array(cols * rows * 4);
    },
    uploadPattern(rgba: Uint8Array) {
      lastGrid = rgba;
    },
    render() {
      if (!ctx) return;
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);
      const padX = w * 0.06;
      const padY = h * 0.08;
      const sw = (w - padX * 2) / cols;
      const sh = (h - padY * 2) / rows;
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const o = (y * cols + x) * 4;
          ctx.fillStyle = `rgb(${lastGrid[o]},${lastGrid[o + 1]},${lastGrid[o + 2]})`;
          ctx.fillRect(padX + x * sw, padY + y * sh, Math.ceil(sw * 0.9), Math.ceil(sh * 0.9));
        }
      }
    },
    destroy() {},
  };
}
