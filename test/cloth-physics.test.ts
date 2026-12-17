import { describe, expect, test } from "bun:test";
import {
  CLOTH_NX,
  CLOTH_NY,
  FABRIC_PHYSICS,
  KnitCloth,
  VERTEX_STRIDE,
  type ClothPointer,
} from "../src/cloth";

const dt = 1 / 60;

function finger(c: KnitCloth, i: number, id: number): ClothPointer {
  return { id, x: c.x[i], y: c.y[i], vx: 0, vy: 0, down: true };
}

function peakSpeed(c: KnitCloth) {
  let peak = 0;
  for (let i = 0; i < c.count; i++) {
    peak = Math.max(peak, Math.hypot(c.vx[i], c.vy[i], c.vz[i]));
  }
  return peak;
}

function hemMean(c: KnitCloth, data: Float32Array, stride = 1, offset = 0) {
  let sum = 0;
  for (let i = c.count - c.nx; i < c.count; i++) sum += data[i * stride + offset];
  return sum / c.nx;
}

// Independent of the solver's vertex/midpoint samples. Sweep the triangle
// bounds on X, then test both sets of edges with signed tetrahedron volumes.
function intersectsSelf({ x, y, z, indices }: KnitCloth) {
  function side(a: number, b: number, c: number, p: number) {
    const ux = x[b] - x[a], uy = y[b] - y[a], uz = z[b] - z[a];
    const vx = x[c] - x[a], vy = y[c] - y[a], vz = z[c] - z[a];
    return (uy * vz - uz * vy) * (x[p] - x[a]) +
      (uz * vx - ux * vz) * (y[p] - y[a]) +
      (ux * vy - uy * vx) * (z[p] - z[a]);
  }

  const faces = [];
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i], b = indices[i + 1], c = indices[i + 2];
    faces.push({
      a, b, c,
      left: Math.min(x[a], x[b], x[c]), right: Math.max(x[a], x[b], x[c]),
      bottom: Math.min(y[a], y[b], y[c]), top: Math.max(y[a], y[b], y[c]),
      back: Math.min(z[a], z[b], z[c]), front: Math.max(z[a], z[b], z[c]),
    });
  }
  type Face = (typeof faces)[number];
  function pierces(p: number, q: number, { a, b, c }: Face) {
    if (p === a || p === b || p === c || q === a || q === b || q === c) return false;
    if (side(a, b, c, p) * side(a, b, c, q) >= 0) return false;
    const u = side(p, q, a, b), v = side(p, q, b, c), w = side(p, q, c, a);
    return (u > 0 && v > 0 && w > 0) || (u < 0 && v < 0 && w < 0);
  }
  function crosses({ a, b, c }: Face, f: Face) {
    return pierces(a, b, f) || pierces(b, c, f) || pierces(c, a, f);
  }

  faces.sort((l, r) => l.left - r.left);
  for (let i = 0; i < faces.length; i++) {
    const l = faces[i];
    for (let j = i + 1; j < faces.length && faces[j].left <= l.right; j++) {
      const r = faces[j];
      if (l.top < r.bottom || l.bottom > r.top || l.front < r.back || l.back > r.front) continue;
      if (crosses(l, r) || crosses(r, l)) return true;
    }
  }
  return false;
}

function checkFrame(c: KnitCloth, frame: number) {
  expect(intersectsSelf(c), `intersection at frame ${frame}`).toBe(false);
  expect(peakSpeed(c), `speed at frame ${frame}`).toBeLessThanOrEqual(1.651);
}

describe("variable cloth mesh", () => {
  test("keeps the original default grid and bounds both dimensions", () => {
    const c = new KnitCloth();
    expect([CLOTH_NX, CLOTH_NY]).toEqual([32, 20]);
    expect([c.nx, c.ny]).toEqual([32, 20]);
    expect(c.pinSlots).toEqual([0, 8, 15, 23, 31]);
    const small = new KnitCloth(1, "corners", "calm", { nx: 0, ny: -7 });
    const large = new KnitCloth(1, "frame", "calm", { nx: 500, ny: 500 });
    expect([small.nx, small.ny]).toEqual([8, 8]);
    expect([large.nx, large.ny]).toEqual([64, 48]);
    expect(large.pinned[large.count - large.nx]).toBe(1);
    expect(large.pinned[large.count - 1]).toBe(1);
    expect(Math.max(...large.indices)).toBe(large.count - 1);
  });

  for (const [nx, ny] of [[16, 12], [32, 20], [44, 28]]) {
    test(`${nx}×${ny} has valid topology and normals through a cross-drag`, () => {
      const c = new KnitCloth(144 / 84, "rod", "calm", { nx, ny });
      expect(c.count).toBe(nx * ny);
      expect(c.vertexData.length).toBe(c.count * VERTEX_STRIDE);
      expect(c.indices.length).toBe(6 * (nx - 1) * (ny - 1));
      expect(c.pinSlots.length).toBe(5);
      for (let i = 0; i < 5; i++) {
        expect(Math.abs(c.pinSlots[i] - i * (nx - 1) / 4)).toBeLessThanOrEqual(0.5);
        expect(c.pinned[c.pinSlots[i]]).toBe(1);
      }
      for (let j = 0, k = 0; j < ny - 1; j++) {
        for (let i = 0; i < nx - 1; i++, k += 6) {
          const a = j * nx + i, b = a + 1, d = a + nx;
          expect(Array.from(c.indices.subarray(k, k + 6))).toEqual([a, d, b, b, d, d + 1]);
        }
      }
      const p = finger(c, c.count - 1, 27);
      c.setPinned(nx - 1, false);
      c.beginGrab(p.x, p.y, p.id);
      for (let f = 0; f < 75; f++) {
        p.x -= 0.03;
        p.y += 0.017;
        c.step(f * dt, dt, f < 55 ? p : null);
        checkFrame(c, f);
      }
      expect(c.vertexData.every(Number.isFinite)).toBe(true);
      for (let i = 0; i < c.count; i++) {
        const o = i * VERTEX_STRIDE;
        expect(Math.hypot(c.vertexData[o + 3], c.vertexData[o + 4], c.vertexData[o + 5])).toBeCloseTo(1, 5);
        expect(c.vertexData[o + 6]).toBeCloseTo((i % nx) / (nx - 1), 6);
        expect(c.vertexData[o + 7]).toBeCloseTo(Math.floor(i / nx) / (ny - 1), 6);
      }
    });
  }
});

test("pin slots clamp, deduplicate and track the rod preset", () => {
  const c = new KnitCloth(1.5, "rod", "calm", { nx: 16, ny: 12 });
  c.setPinSlots([-5, 0, 7, 7, 15, Infinity, 99_999]);
  expect(c.pinSlots).toEqual([0, 7, 15, c.count - 1]);
  expect(c.getPinMarkers().every(marker => marker.pinned)).toBe(true);
  expect(c.pinned.filter(Boolean).length).toBe(4);
  c.setPinned(7, false);
  c.setPinned(32, true);
  c.setPinned(-1, true);
  c.setPinned(c.count, true);
  c.step(0, dt, null);
  expect(c.pinned[7]).toBe(0);
  expect(c.pinned.filter(Boolean).length).toBe(4);
  expect([c.x[32], c.y[32], c.z[32]]).toEqual([c.rx[32], c.ry[32], 0]);
  expect(c.togglePinNear(c.rx[7], c.ry[7])).toBe(true);
  expect(c.pinned[7]).toBe(1);
  c.setPinPreset("corners");
  c.setPinSlots([2, 12]);
  expect(c.pinned.filter(Boolean).length).toBe(2);
  expect(c.pinned[0]).toBe(1);
  c.reset("rod");
  expect(c.getPinMarkers().every(marker => marker.pinned)).toBe(true);
  c.setPinSlots([]);
  expect(c.pinned.includes(1)).toBe(false);
});

function checkYarnLock(c: KnitCloth) {
  const mat = FABRIC_PHYSICS[c.getFabricStyle()];
  const dx = c.width / (c.nx - 1), dy = c.height / (c.ny - 1);
  function span(i: number, j: number) {
    return Math.hypot(c.x[i] - c.x[j], c.y[i] - c.y[j], c.z[i] - c.z[j]);
  }
  let course = 0, wale = 0;
  for (let i = 0; i < c.count; i++) {
    if (i % c.nx) course = Math.max(course, span(i, i - 1) / dx);
    if (i >= c.nx) wale = Math.max(wale, span(i, i - c.nx) / dy);
  }
  expect(course).toBeLessThanOrEqual(mat.courseLock + 1e-5);
  expect(wale).toBeLessThanOrEqual(mat.waleLock + 1e-5);
}

test("opposing grips open the stitches, stop at yarn lock and release calmly", () => {
  const c = new KnitCloth();
  const left = finger(c, c.count - c.nx, 41), right = finger(c, c.count - 1, 9);
  const initial = hemMean(c, c.vertexData, VERTEX_STRIDE, 8);
  for (let f = 0; f < 90; f++) {
    left.x = -1 - f / 30;
    right.x = -left.x;
    c.step(f * dt, dt, f % 2 ? [left, right] : [right, left]);
    checkFrame(c, f);
    checkYarnLock(c);
  }
  expect(hemMean(c, c.vertexData, VERTEX_STRIDE, 8)).toBeGreaterThan(initial + 0.25);
  expect(c.x[c.count - c.nx]).toBeLessThan(-1.1);
  expect(c.x[c.count - 1]).toBeGreaterThan(1.1);
  expect(peakSpeed(c)).toBeLessThan(0.02);
  c.endGrab();
  for (let f = 90; f < 225; f++) {
    c.step(f * dt, dt, null);
    checkFrame(c, f);
  }
  expect(peakSpeed(c)).toBeLessThan(0.01);
  expect(hemMean(c, c.vertexData, VERTEX_STRIDE, 8)).toBeLessThan(initial + 0.02);
});

test("crossed grips at different heights respect the tighter Aida lock on a fine grid", () => {
  const c = new KnitCloth(144 / 84, "rod", "calm", { nx: 44, ny: 28 });
  c.setFabricStyle("cross");
  const left = finger(c, c.count - c.nx, 20), right = finger(c, c.count - 1, 1);
  for (let f = 0; f < 180; f++) {
    left.x = -1 - 1.2 * Math.sin(f * 0.04);
    right.x = -left.x;
    left.y = -0.59 + 0.25 * Math.sin(f * 0.06);
    right.y = -0.59 - 0.25 * Math.sin(f * 0.06);
    c.step(f * dt, dt, [left, right]);
    checkFrame(c, f);
    checkYarnLock(c);
  }
}, 10_000);

test("four independent IDs share grab bounds, release individually and reuse slots", () => {
  const c = new KnitCloth();
  const hem = c.count - c.nx;
  const fingers = [0, 10, 21, 31].map(i => finger(c, hem + i, i + 20));
  const extra = finger(c, hem + 15, 500);
  c.setGrabBounds({ minX: -1.05, maxX: 1.05, minY: -0.68, maxY: -0.30 });
  for (const p of fingers) {
    c.beginGrab(p.x, p.y, p.id);
    p.y = 5;
  }
  extra.y = -10;
  for (let f = 0; f < 30; f++) {
    c.step(f * dt, dt, [...fingers, extra]);
    checkFrame(c, f);
  }
  for (const i of [0, 10, 21, 31]) {
    expect(c.y[hem + i]).toBeGreaterThan(-0.52);
    expect(c.y[hem + i]).toBeLessThan(-0.20);
  }
  c.endGrab(fingers[0].id);
  fingers[0].down = false;
  c.beginGrab(c.x[hem], c.y[hem], extra.id);
  extra.x = c.x[hem];
  for (let f = 30; f < 60; f++) {
    c.step(f * dt, dt, [...fingers, extra]);
    checkFrame(c, f);
  }
  expect(c.y[hem]).toBeLessThan(-0.55);
  expect(c.y[c.count - 1]).toBeGreaterThan(-0.52);
});

test("a released sheet folds onto the floor and lifts by one patch without tangling", () => {
  const c = new KnitCloth();
  const floor = -c.height * 0.92;
  c.unpinAll();
  expect(c.pinned.includes(1)).toBe(false);
  for (let f = 0; f < 180; f++) {
    c.step(f * dt, dt, null);
    checkFrame(c, f);
    expect(Math.min(...c.y)).toBeGreaterThanOrEqual(floor - 1e-5);
  }
  expect(Math.min(...c.y)).toBeCloseTo(floor, 4);
  expect(Math.max(...c.y)).toBeLessThan(floor + 0.2);
  expect(Math.max(...c.z) - Math.min(...c.z)).toBeGreaterThan(0.45);
  expect(peakSpeed(c)).toBeLessThan(0.02);

  const pick = Math.floor(c.nx / 2);
  const p = finger(c, pick, 12);
  c.beginGrab(p.x, p.y, p.id);
  let maxMove = 0;
  for (let f = 180; f < 330; f++) {
    p.y = Math.min(0.55, p.y + 0.019);
    const x = c.x.slice(), y = c.y.slice(), z = c.z.slice();
    c.step(f * dt, dt, p);
    checkFrame(c, f);
    for (let i = 0; i < c.count; i++) {
      maxMove = Math.max(maxMove, Math.hypot(c.x[i] - x[i], c.y[i] - y[i], c.z[i] - z[i]));
    }
  }
  expect(maxMove).toBeLessThan(0.045);
  expect(c.y[pick]).toBeGreaterThan(0.4);
  expect(Math.min(...c.y)).toBeGreaterThan(floor + 0.1);
  expect(Math.max(...c.z) - Math.min(...c.z)).toBeGreaterThan(0.2);
}, 15_000);

test("gravity wakes the hanging sheet, tilts it in X and Z and restores it", () => {
  const c = new KnitCloth();
  for (let f = 0; f < 60; f++) c.step(f * dt, dt, null);
  expect(peakSpeed(c)).toBe(0);
  const x = hemMean(c, c.x), z = hemMean(c, c.z);
  c.setGravityDirection(0.45, -0.85, 0.25);
  for (let f = 60; f < 210; f++) {
    c.step(f * dt, dt, null);
    checkFrame(c, f);
  }
  expect(hemMean(c, c.x) - x).toBeGreaterThan(0.03);
  expect(hemMean(c, c.z) - z).toBeGreaterThan(0.15);
  c.setGravityDirection(0, -1, 0);
  for (let f = 210; f < 600; f++) {
    c.step(f * dt, dt, null);
    checkFrame(c, f);
  }
  expect(Math.abs(hemMean(c, c.x) - x)).toBeLessThan(0.005);
  expect(Math.abs(hemMean(c, c.z) - z)).toBeLessThan(0.05);
  expect(peakSpeed(c)).toBeLessThan(0.01);
});

test("32×20 active simulation fits a 60 Hz frame", () => {
  const c = new KnitCloth(144 / 84, "rod", "breeze");
  const frames = 180;
  for (let i = 0; i < 30; i++) c.step(i * dt, dt, null);
  const start = performance.now();
  for (let i = 30; i < frames + 30; i++) c.step(i * dt, dt, null);
  const ms = (performance.now() - start) / frames;
  console.log(`32×20 breeze, ${frames} frames at 60 Hz: ${ms.toFixed(3)} ms/frame`);
  expect(peakSpeed(c)).toBeGreaterThan(0);
  expect(ms).toBeLessThan(1000 / 60);
});
