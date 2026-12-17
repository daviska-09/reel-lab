import { describe, expect, test } from "bun:test";
import {
  CAM_Z,
  CLOTH_NX,
  CLOTH_NY,
  createDefaultSwatch,
  KnitCloth,
  processStitchRGBA,
  resampleImageData,
  screenUVToWorld,
  VERTEX_STRIDE,
  worldToScreenUV,
  YARN_PALETTES,
} from "../src/index";

function segTriHit(
  p0x: number, p0y: number, p0z: number,
  p1x: number, p1y: number, p1z: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number
): boolean {
  const dx = p1x - p0x, dy = p1y - p0y, dz = p1z - p0z;
  const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
  const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
  const hx = dy * e2z - dz * e2y;
  const hy = dz * e2x - dx * e2z;
  const hz = dx * e2y - dy * e2x;
  const det = e1x * hx + e1y * hy + e1z * hz;
  if (Math.abs(det) < 1e-8) return false;
  const invDet = 1 / det;
  const sx = p0x - ax, sy = p0y - ay, sz = p0z - az;
  const u = (sx * hx + sy * hy + sz * hz) * invDet;
  if (u < 0.00001 || u > 0.99999) return false;
  const qx = sy * e1z - sz * e1y;
  const qy = sz * e1x - sx * e1z;
  const qz = sx * e1y - sy * e1x;
  const v = (dx * qx + dy * qy + dz * qz) * invDet;
  if (v < 0.00001 || u + v > 0.99999) return false;
  const t = (e2x * qx + e2y * qy + e2z * qz) * invDet;
  return t > 0.00001 && t < 0.99999;
}

function intersectsSelf({ x, y, z, indices }: KnitCloth): boolean {
  const faces = [];
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i], b = indices[i + 1], c = indices[i + 2];
    faces.push({
      a, b, c,
      x0: Math.min(x[a], x[b], x[c]), x1: Math.max(x[a], x[b], x[c]),
      y0: Math.min(y[a], y[b], y[c]), y1: Math.max(y[a], y[b], y[c]),
      z0: Math.min(z[a], z[b], z[c]), z1: Math.max(z[a], z[b], z[c]),
    });
  }
  faces.sort((a, b) => a.x0 - b.x0);
  type Face = (typeof faces)[number];
  function edgeHits(p: number, q: number, { a, b, c }: Face) {
    return segTriHit(
      x[p], y[p], z[p], x[q], y[q], z[q],
      x[a], y[a], z[a], x[b], y[b], z[b], x[c], y[c], z[c]
    );
  }
  function faceHits({ a, b, c }: Face, target: Face) {
    return edgeHits(a, b, target) || edgeHits(b, c, target) || edgeHits(c, a, target);
  }
  for (let i = 0; i < faces.length; i++) {
    const l = faces[i];
    for (let j = i + 1; j < faces.length && faces[j].x0 <= l.x1; j++) {
      const r = faces[j];
      if (l.y0 > r.y1 || l.y1 < r.y0 || l.z0 > r.z1 || l.z1 < r.z0) continue;
      if (l.a === r.a || l.a === r.b || l.a === r.c ||
          l.b === r.a || l.b === r.b || l.b === r.c ||
          l.c === r.a || l.c === r.b || l.c === r.c) continue;
      if (faceHits(l, r) || faceHits(r, l)) return true;
    }
  }
  return false;
}

describe("KnitCloth physics", () => {
  test("initialises valid mesh buffers, normals, and hanging pins", () => {
    const cloth = new KnitCloth(144 / 84, "rod", "calm");
    expect(cloth.vertexData.length).toBe(CLOTH_NX * CLOTH_NY * VERTEX_STRIDE);
    expect(cloth.indices.length).toBe((CLOTH_NX - 1) * (CLOTH_NY - 1) * 6);
    expect(cloth.getPinMarkers().every((m) => m.pinned)).toBe(true);
    for (let i = 0; i < cloth.count; i++) {
      expect(Math.abs(Math.hypot(cloth.normX[i], cloth.normY[i], cloth.normZ[i]) - 1)).toBeLessThan(0.01);
    }
  });

  test("keeps deterministic fixed-step simulation across 60 Hz and 240 Hz", () => {
    const a = new KnitCloth(180 / 37);
    const b = new KnitCloth(180 / 37);
    for (const c of [a, b]) {
      c.setFabricStyle("filet");
      c.impulse(0.5, 0.5, 0.01);
    }
    for (let i = 0; i < 12; i++) a.step(i / 60, 1 / 60, null);
    for (let i = 0; i < 48; i++) b.step(i / 240, 1 / 240, null);
    expect(b.vertexData).toEqual(a.vertexData);
  });

  test("exhibits realistic anisotropy (knit courses yield more than cross-stitch Aida)", () => {
    const pull = (style: "knit" | "cross") => {
      const c = new KnitCloth(144 / 84, "frame", "calm");
      c.setFabricStyle(style);
      const mid = Math.floor(CLOTH_NY / 2) * CLOTH_NX + Math.floor(CLOTH_NX * 0.65);
      const x0 = c.x[mid];
      c.beginGrab(c.x[mid], c.y[mid]);
      for (let f = 0; f < 30; f++) {
        c.step(f / 60, 1 / 60, { x: x0 + 0.35, y: c.y[mid], vx: 0.02, vy: 0, down: true });
      }
      return c.x[mid] - x0;
    };
    expect(pull("knit")).toBeGreaterThan(pull("cross") * 1.15);
  });

  for (const style of ["knit", "cross", "weave", "filet"] as const) {
    test(`prevents self-intersections during corner drops and cross-drags in ${style}`, () => {
      for (const aspect of [1, 144 / 84, 180 / 37]) {
        const c = new KnitCloth(aspect);
        c.setFabricStyle(style);
        c.togglePinNear(c.rx[CLOTH_NX - 1], c.ry[CLOTH_NX - 1]);
        const br = c.count - 1;
        for (let f = 0; f < 180; f++) {
          if (f === 80) c.beginGrab(c.x[br], c.y[br]);
          if (f === 130) c.endGrab();
          const t = (f - 80) / 49;
          c.step(
            f / 60,
            1 / 60,
            f >= 80 && f < 130
              ? { x: 1 - 1.8 * t, y: c.height * (-0.5 + 0.8 * t), vx: -0.03, vy: 0.02, down: true }
              : null
          );
          expect(intersectsSelf(c), `${style} aspect ${aspect} frame ${f}`).toBe(false);
        }
      }
    });
  }

  test("never clips grab bounds or spikes velocity on far grabs", () => {
    const cloth = new KnitCloth(240 / 126, "rod", "calm");
    const vhw = 1.36;
    const aspect = 240 / 126;
    const viewHalfH = vhw / aspect;
    const yBias = -0.035 * cloth.height;
    cloth.setGrabBounds({
      minX: -vhw * 0.84,
      maxX: vhw * 0.84,
      minY: yBias - viewHalfH * 0.8,
      maxY: yBias + viewHalfH * 0.78,
    });
    cloth.beginGrab(0.95, -0.48);
    let t = 0;
    for (let f = 1; f <= 70; f++) {
      t += 1 / 60;
      const drag = f <= 35;
      const u = Math.min(1, f / 25);
      if (f === 36) cloth.endGrab();
      cloth.step(t, 1 / 60, drag ? { x: 0.95 + 1.55 * u, y: -0.48 + 1.38 * u, vx: 0, vy: 0, down: true } : null);
      for (let i = 0; i < cloth.count; i++) {
        const persp = CAM_Z / Math.max(0.8, CAM_Z - cloth.z[i]);
        const cx = (cloth.x[i] * persp) / vhw;
        const cy = ((cloth.y[i] - yBias) * persp) / viewHalfH;
        expect(cx).toBeGreaterThanOrEqual(-1);
        expect(cx).toBeLessThanOrEqual(1);
        expect(cy).toBeGreaterThanOrEqual(-1);
        expect(cy).toBeLessThanOrEqual(1);
        expect(Math.hypot(cloth.vx[i], cloth.vy[i], cloth.vz[i])).toBeLessThanOrEqual(1.66);
      }
    }
    expect(intersectsSelf(cloth)).toBe(false);
  });
});

describe("projection & stitch source helpers", () => {
  test("screenUVToWorld and worldToScreenUV round-trip accurately", () => {
    const uv = worldToScreenUV(0.42, -0.19, 1.6, 2.5, 0.08, -0.05, 1.1, 1.4);
    const w = screenUVToWorld(uv.sx, uv.sy, 1.6, 2.5, 0.08, -0.05, 1.1, 1.4);
    expect(w.x).toBeCloseTo(0.42, 6);
    expect(w.y).toBeCloseTo(-0.19, 6);
  });

  test("resampleImageData downsamples, tags filet alpha, and quantises palette", () => {
    const srcW = 16;
    const srcH = 16;
    const src = new Uint8ClampedArray(srcW * srcH * 4);
    for (let y = 0; y < srcH; y++) {
      for (let x = 0; x < srcW; x++) {
        const i = (y * srcW + x) * 4;
        const inside = x >= 4 && x < 12 && y >= 4 && y < 12;
        src[i] = inside ? 180 : 250;
        src[i + 1] = inside ? 24 : 245;
        src[i + 2] = inside ? 30 : 235;
        src[i + 3] = inside ? 255 : 0;
      }
    }
    const palette: Array<[number, number, number]> = [
      [140, 20, 24],
      [240, 232, 216],
    ];
    const grid = resampleImageData(src, srcW, srcH, 8, 8, { filetMode: "alpha", palette });
    expect(grid.cols).toBe(8);
    expect(grid.rows).toBe(8);
    // Corner pixel was transparent -> open filet net (alpha 160)
    expect(grid.data[3]).toBe(160);
    // Centre pixel was opaque red -> snapped to palette red + darned (alpha 255)
    const mid = (4 * 8 + 4) * 4;
    expect(grid.data[mid]).toBe(140);
    expect(grid.data[mid + 3]).toBe(255);
  });

  test("processStitchRGBA auto-detects opaque light/dark backgrounds for filet lace", () => {
    const rgba = new Uint8Array(4 * 4 * 4);
    for (let i = 0; i < rgba.length; i += 4) {
      const darkPixel = i < 16;
      rgba[i] = darkPixel ? 20 : 245;
      rgba[i + 1] = darkPixel ? 20 : 240;
      rgba[i + 2] = darkPixel ? 20 : 235;
      rgba[i + 3] = 255;
    }
    processStitchRGBA(rgba, { filetMode: "alpha" });
    expect(rgba[3]).toBe(255); // dark motif = darned
    expect(rgba[rgba.length - 1]).toBe(160); // bright background = open net
  });

  test("createDefaultSwatch generates valid RGBA stitch data", () => {
    const swatch = createDefaultSwatch(48, 32);
    expect(swatch.data.length).toBe(48 * 32 * 4);
  });

  test("Atkinson and Bayer ordered dithering map gradients strictly into the named yarn palette", () => {
    const cols = 16;
    const rows = 16;
    const src = new Uint8ClampedArray(cols * rows * 4);
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const i = (y * cols + x) * 4;
        const v = Math.round(((x + y) / (cols + rows - 2)) * 255);
        src[i] = v;
        src[i + 1] = Math.round(v * 0.85);
        src[i + 2] = Math.round(v * 0.7);
        src[i + 3] = 255;
      }
    }
    const allowed = new Set(YARN_PALETTES.redwork.map(([r, g, b]) => `${r},${g},${b}`));
    for (const dither of ["atkinson", "ordered"] as const) {
      const grid = resampleImageData(src, cols, rows, cols, rows, {
        palette: "redwork",
        dither,
      });
      const seen = new Set<string>();
      for (let i = 0; i < grid.data.length; i += 4) {
        const key = `${grid.data[i]},${grid.data[i + 1]},${grid.data[i + 2]}`;
        expect(allowed.has(key)).toBe(true);
        seen.add(key);
      }
      expect(seen.size).toBe(2);
    }
  });

  test("smoothing: false preserves sharp pixel-art edges without blending", () => {
    const src = new Uint8ClampedArray([
      255, 0, 0, 255,  0, 0, 255, 255,
      255, 0, 0, 255,  0, 0, 255, 255,
    ]);
    const grid = resampleImageData(src, 2, 2, 4, 2, { smoothing: false, filetMode: "none" });
    expect(grid.data[0]).toBe(255);
    expect(grid.data[2]).toBe(0);
    expect(grid.data[8]).toBe(0);
    expect(grid.data[10]).toBe(255);
  });
});
