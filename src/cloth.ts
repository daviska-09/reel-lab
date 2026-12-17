// Explicit-velocity Position-Based Dynamics cloth physics simulation tuned for
// a heavy hanging knitted wool tapestry. Uses fixed-timestep substeps,
// aerodynamic normal drag, anisotropic stockinette knit springs (courses vs wales),
// smooth wool bending resistance, interactive pin toggling, and damped 3D grab/fling.

export const CLOTH_NX = 32;
export const CLOTH_NY = 20;

export type PinPreset = "rod" | "corners" | "frame";
export type WindPreset = "calm" | "breeze" | "gale";
export type FabricStyle = "knit" | "cross" | "weave" | "filet";

/**
 * Empirically grounded anisotropic textile parameters informed by the Kawabata
 * Evaluation System (KES-FB1) and Wang, O'Brien & Ramamoorthi (SIGGRAPH 2011,
 * "Data-Driven Elastic Models for Cloth"):
 *  - Piecewise J-curve tension: compliant crimp/loop regime up to `lock`, then crisp yarn jamming
 *  - Asymmetric tension vs compression so fabric buckles naturally into folds
 *  - Direction-specific course/weft vs wale/warp elasticity & 45° bias shear
 */
export interface FabricPhysics {
  /** Horizontal (course / weft) toe-region compliance before yarn jamming */
  courseSoft: number;
  /** Horizontal stretch ratio where yarn locks (1.16 = +16% give) */
  courseLock: number;
  /** Vertical (wale / warp) toe-region compliance */
  waleSoft: number;
  /** Vertical stretch ratio where yarn locks */
  waleLock: number;
  /** Compression resistance factor relative to tension (enables realistic fold buckling) */
  compressScale: number;
  /** 45° diagonal bias shear stiffness */
  shearSoft: number;
  /** 45° bias shear lock ratio */
  shearLock: number;
  /** Out-of-plane flexural rigidity along horizontal / vertical axes */
  bendX: number;
  bendY: number;
  /** Anisotropic Long-Range Attachment (LRA) tether limits from active pins */
  lraX: number;
  lraY: number;
  /** Areal weight (gravity acceleration) & heavy-fabric internal air damping */
  gravity: number;
  linearDamp: number;
  normalDrag: number;
  /** Relative aerodynamic wind coupling (open Aida breathes slightly; heavy weave resists light drafts) */
  windScale: number;
}

export const FABRIC_PHYSICS: Record<FabricStyle, FabricPhysics> = {
  // Stockinette wool knit: pronounced ~3:1 course-vs-wale anisotropy (loop rotation
  // gives ~16% horizontal stretch while vertical wales lock around ~7%), plush rounded folds
  knit: {
    courseSoft: 0.36,
    courseLock: 1.16,
    waleSoft: 0.80,
    waleLock: 1.07,
    compressScale: 0.58,
    shearSoft: 0.36,
    shearLock: 1.10,
    bendX: 0.16,
    bendY: 0.22,
    lraX: 1.10,
    lraY: 1.07,
    gravity: -4.5,
    linearDamp: 0.980,
    normalDrag: 0.060,
    windScale: 1.0,
  },
  // Counted cross-stitch on starched Aida cotton/linen: balanced crisp warp & weft (~3% lock),
  // high smooth flexural rigidity, noticeable 45° bias shear compliance on the open grid
  cross: {
    courseSoft: 0.90,
    courseLock: 1.03,
    waleSoft: 0.92,
    waleLock: 1.03,
    compressScale: 0.74,
    shearSoft: 0.24,
    shearLock: 1.10,
    bendX: 0.34,
    bendY: 0.34,
    lraX: 1.03,
    lraY: 1.03,
    gravity: -4.2,
    linearDamp: 0.978,
    normalDrag: 0.052,
    windScale: 0.86,
  },
  // Medieval Gobelins weft-faced wool tapestry: rigid vertical linen warp skeleton (~2% lock),
  // slight crimped horizontal wool weft spring (~5.5%), heavily locked 45° shear, weighty drape
  weave: {
    courseSoft: 0.74,
    courseLock: 1.055,
    waleSoft: 0.96,
    waleLock: 1.02,
    compressScale: 0.70,
    shearSoft: 0.74,
    shearLock: 1.045,
    bendX: 0.28,
    bendY: 0.32,
    lraX: 1.045,
    lraY: 1.02,
    gravity: -5.3,
    linearDamp: 0.974,
    normalDrag: 0.070,
    windScale: 0.78,
  },
  // 1913 Filet Ancien au Point de Reprise (knotted linen net + darned lace):
  // Feather-light open mesh lets wind pass right through (low windScale), crisp inextensible
  // knotted linen cords (~3% lock), with pronounced diamond bias skew on the open net
  filet: {
    courseSoft: 0.88,
    courseLock: 1.03,
    waleSoft: 0.88,
    waleLock: 1.03,
    compressScale: 0.56,
    shearSoft: 0.18,
    shearLock: 1.13,
    bendX: 0.22,
    bendY: 0.22,
    lraX: 1.03,
    lraY: 1.03,
    gravity: -3.5,
    linearDamp: 0.982,
    normalDrag: 0.036,
    windScale: 0.44,
  },
};

export interface ClothPointer {
  /** World-space XY coordinates on the tapestry plane (x in [-1..1], y in [-h/2..h/2]) */
  x: number;
  y: number;
  /** World-space velocity per frame */
  vx: number;
  vy: number;
  /** Whether actively grabbing/dragging the 3D cloth */
  down: boolean;
}

export interface GrabBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export interface PinMarker {
  index: number;
  x: number;
  y: number;
  z: number;
  pinned: boolean;
}

// 9 floats per vertex: px, py, pz, nx, ny, nz, u, v, stretch
export const VERTEX_STRIDE = 9;

// Fixed physics substep eliminates variable-dt energy injection & jitter
const FIXED_DT = 1 / 120;
const MAX_SUBSTEPS = 3;
const MAX_SPEED = 1.65; // world units/sec cap for calm, weighty, non-jumpy cloth swings
const MAX_GRAB_STEP = 0.014;
const SLEEP_STEPS = 30;

// Spatial hash for self-collision
const QUADS_X = CLOTH_NX - 1;
const QUADS_Y = CLOTH_NY - 1;
// Each vertex owns itself and up to three outgoing triangle edges.
const SAMPLE_COUNT = CLOTH_NX * CLOTH_NY * 4;
const HASH_SIZE = 4096;

export class KnitCloth {
  readonly nx = CLOTH_NX;
  readonly ny = CLOTH_NY;
  readonly count = CLOTH_NX * CLOTH_NY;
  readonly width: number;
  readonly height: number;

  // Current 3D world positions & explicit PBD velocities (+x right, +y up, +z toward camera)
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly z: Float32Array;
  readonly vx: Float32Array;
  readonly vy: Float32Array;
  readonly vz: Float32Array;

  // Rest positions
  readonly rx: Float32Array;
  readonly ry: Float32Array;

  // Per-vertex smooth 3D surface normals
  readonly normX: Float32Array;
  readonly normY: Float32Array;
  readonly normZ: Float32Array;

  // Pinned mask (1 = pinned, 0 = free) & top-edge interactive pin slots
  readonly pinned: Uint8Array;
  readonly pinSlots: number[];

  // Interleaved GPU vertex buffer & static triangle index buffer
  readonly vertexData: Float32Array;
  readonly indices: Uint16Array;

  private readonly dxRest: number;
  private readonly dyRest: number;
  private readonly diagRest: number;
  private readonly selfThickness: number;
  private readonly invHashCell: number;
  private readonly interactionScale: number;
  private readonly shearScale: number;

  private pinPreset: PinPreset = "rod";
  private windPreset: WindPreset = "calm";
  private fabricStyle: FabricStyle = "knit";
  private gustTimer = 0;
  private accumDt = 0;
  private simTime = 0;
  private atRestPose = false;
  private quietSteps = 0;

  // Active 3D grab state
  private grabActive = false;
  private grabX = 0;
  private grabY = 0;
  private grabCenterOffX = 0;
  private grabCenterOffY = 0;
  private grabBounds: GrabBounds | null = null;
  private readonly grabWeights: Float32Array;
  private readonly grabOffX: Float32Array;
  private readonly grabOffY: Float32Array;

  // Spatial-hash, start-of-substep snapshot, Jacobi accumulators & edge samples (zero GC)
  private readonly stepStartX: Float32Array;
  private readonly stepStartY: Float32Array;
  private readonly stepStartZ: Float32Array;
  private readonly colDx: Float32Array;
  private readonly colDy: Float32Array;
  private readonly colDz: Float32Array;
  private readonly colCount: Uint16Array;
  private readonly hadContact: Uint8Array;
  private readonly hashHead = new Int32Array(HASH_SIZE);
  private readonly hashNext = new Int32Array(SAMPLE_COUNT);
  private readonly sampleX = new Float32Array(SAMPLE_COUNT);
  private readonly sampleY = new Float32Array(SAMPLE_COUNT);
  private readonly sampleZ = new Float32Array(SAMPLE_COUNT);
  private readonly sampleP = new Uint16Array(SAMPLE_COUNT);
  private readonly sampleQ = new Uint16Array(SAMPLE_COUNT);
  private readonly visited = new Uint16Array(HASH_SIZE);

  // Scratch scalars for closestPointOnTri (zero allocations)
  private triQx = 0;
  private triQy = 0;
  private triQz = 0;
  private triWa = 0;
  private triWb = 0;
  private triWc = 0;

  constructor(aspect = 144 / 84, preset: PinPreset = "rod", wind: WindPreset = "calm") {
    this.width = 2.0;
    this.height = 2.0 / Math.max(0.5, aspect);
    this.dxRest = this.width / (CLOTH_NX - 1);
    this.dyRest = this.height / (CLOTH_NY - 1);
    this.diagRest = Math.hypot(this.dxRest, this.dyRest);
    const spacing = Math.min(this.dxRest, this.dyRest);
    this.selfThickness = Math.min(0.030, spacing * 0.42);
    this.invHashCell = 1 / Math.max(0.06, this.diagRest * 1.45 + this.selfThickness);
    // Retain the original interaction feel on a 144 × 84 tapestry.
    this.interactionScale = Math.min(this.width, this.height) / (2 * 84 / 144);
    // A diagonal spring sees less of a shear displacement on rectangular cells.
    this.shearScale = 2 * this.dxRest * this.dyRest / (this.diagRest * this.diagRest);

    const n = this.count;
    this.x = new Float32Array(n);
    this.y = new Float32Array(n);
    this.z = new Float32Array(n);
    this.vx = new Float32Array(n);
    this.vy = new Float32Array(n);
    this.vz = new Float32Array(n);
    this.rx = new Float32Array(n);
    this.ry = new Float32Array(n);
    this.normX = new Float32Array(n);
    this.normY = new Float32Array(n);
    this.normZ = new Float32Array(n);
    this.pinned = new Uint8Array(n);
    this.grabWeights = new Float32Array(n);
    this.grabOffX = new Float32Array(n);
    this.grabOffY = new Float32Array(n);
    this.stepStartX = new Float32Array(n);
    this.stepStartY = new Float32Array(n);
    this.stepStartZ = new Float32Array(n);
    this.colDx = new Float32Array(n);
    this.colDy = new Float32Array(n);
    this.colDz = new Float32Array(n);
    this.colCount = new Uint16Array(n);
    this.hadContact = new Uint8Array(n);
    this.vertexData = new Float32Array(n * VERTEX_STRIDE);

    // 5 evenly spaced interactive pin rings along the top edge (row j = 0)
    this.pinSlots = [0, 8, 15, 23, CLOTH_NX - 1];

    // Build triangle indices once
    const tris = (CLOTH_NX - 1) * (CLOTH_NY - 1) * 6;
    this.indices = new Uint16Array(tris);
    let ptr = 0;
    for (let j = 0; j < CLOTH_NY - 1; j++) {
      for (let i = 0; i < CLOTH_NX - 1; i++) {
        const a = j * CLOTH_NX + i;
        const b = a + 1;
        const c = a + CLOTH_NX;
        const d = c + 1;
        this.indices[ptr++] = a;
        this.indices[ptr++] = c;
        this.indices[ptr++] = b;
        this.indices[ptr++] = b;
        this.indices[ptr++] = c;
        this.indices[ptr++] = d;
      }
    }

    this.windPreset = wind;
    this.reset(preset);
  }

  private wake() {
    this.atRestPose = false;
    this.quietSteps = 0;
  }

  getPinPreset(): PinPreset {
    return this.pinPreset;
  }

  getWindPreset(): WindPreset {
    return this.windPreset;
  }

  setWindPreset(wind: WindPreset) {
    this.windPreset = wind;
  }

  getFabricStyle(): FabricStyle {
    return this.fabricStyle;
  }

  setFabricStyle(style: FabricStyle) {
    if (style === this.fabricStyle) return;
    this.fabricStyle = style;
    // The gallery selects the fabric immediately after construction. Re-equilibrate
    // only that untouched pose, never a live grab, custom pin layout or moving sheet.
    if (this.atRestPose) this.reset();
    else this.wake();
  }

  triggerGust() {
    this.wake();
    this.gustTimer = 1.9;
  }

  setPinPreset(preset: PinPreset) {
    this.wake();
    this.pinPreset = preset;
    this.pinned.fill(0);
    if (preset === "rod") {
      for (const i of this.pinSlots) this.pinned[i] = 1;
    } else if (preset === "corners") {
      this.pinned[0] = 1;
      this.pinned[CLOTH_NX - 1] = 1;
    } else if (preset === "frame") {
      this.pinned[0] = 1;
      this.pinned[CLOTH_NX - 1] = 1;
      this.pinned[(CLOTH_NY - 1) * CLOTH_NX] = 1;
      this.pinned[CLOTH_NY * CLOTH_NX - 1] = 1;
    }
    // Anchor pinned vertices cleanly at rest with zero velocity
    for (let idx = 0; idx < this.count; idx++) {
      if (this.pinned[idx]) {
        this.x[idx] = this.rx[idx];
        this.y[idx] = this.ry[idx];
        this.z[idx] = 0;
        this.vx[idx] = 0;
        this.vy[idx] = 0;
        this.vz[idx] = 0;
      }
    }
  }

  /** Reset cloth to a pre-settled, calm hanging drape with zero initial bounce. */
  reset(preset: PinPreset = this.pinPreset) {
    this.grabActive = false;
    this.gustTimer = 0;
    this.accumDt = 0;
    for (let j = 0; j < CLOTH_NY; j++) {
      const v = j / (CLOTH_NY - 1);
      const wy = (0.5 - v) * this.height;
      for (let i = 0; i < CLOTH_NX; i++) {
        const u = i / (CLOTH_NX - 1);
        const wx = (u - 0.5) * this.width;
        const idx = j * CLOTH_NX + i;
        this.rx[idx] = wx;
        this.ry[idx] = wy;

        // Gentle resting wool curvature (zero at top pinned edge)
        const hang = Math.sin(v * Math.PI * 0.85);
        const z0 =
          (Math.sin(u * Math.PI * 2.5 + 0.4) * 0.012 +
            Math.cos(u * Math.PI * 1.5 - v * 1.4) * 0.008) *
          hang * this.interactionScale;

        this.x[idx] = wx;
        this.y[idx] = wy;
        this.z[idx] = z0;
        this.vx[idx] = 0;
        this.vy[idx] = 0;
        this.vz[idx] = 0;
      }
    }
    this.setPinPreset(preset);
    this.atRestPose = true;

    // Pre-settle into static gravity equilibrium so frame 0 hangs calmly without dropping/bouncing
    this.computeNormalsOnly();
    for (let s = 0; s < 36; s++) {
      this.integrateSubstep(FIXED_DT, true, null);
    }
    // Zero residual settling velocity so the tapestry begins completely serene
    this.vx.fill(0);
    this.vy.fill(0);
    this.vz.fill(0);
    this.computeNormalsAndPack();
  }

  /** Return current interactive top-edge pin markers in world space. */
  getPinMarkers(): PinMarker[] {
    return this.pinSlots.map((idx) => ({
      index: idx,
      x: this.rx[idx],
      y: this.ry[idx],
      z: 0,
      pinned: this.pinned[idx] === 1,
    }));
  }

  /** Toggle the closest top-edge pin ring if within `hitRadius` world units. */
  togglePinNear(wx: number, wy: number, hitRadius = 0.12): boolean {
    let best = -1;
    let bestDist = hitRadius;
    for (const idx of this.pinSlots) {
      const d = Math.hypot(this.rx[idx] - wx, this.ry[idx] - wy);
      if (d < bestDist) {
        bestDist = d;
        best = idx;
      }
    }
    if (best < 0) return false;
    this.wake();
    if (this.pinned[best]) {
      this.pinned[best] = 0;
      if (!this.pinned.includes(1)) {
        // Give a flat falling sheet a slight forward pitch on release so
        // the hem rolls onto the floor instead of landing perfectly edge-on.
        let centerY = 0;
        for (let i = 0; i < this.count; i++) centerY += this.y[i] / this.count;
        for (let i = 0; i < this.count; i++) {
          this.vz[i] -= (this.y[i] - centerY) * 0.38;
        }
      }
      // Subtle stockinette knit curl forward (+Z) so a released corner drapes naturally
      // in front of the tapestry rather than slicing edge-on into the sheet
      const scale = this.interactionScale;
      for (let idx = 0; idx < this.count; idx++) {
        if (this.pinned[idx]) continue;
        const d2 = (this.rx[idx] - this.rx[best]) ** 2 + (this.ry[idx] - this.ry[best]) ** 2;
        if (d2 > 0.16 * scale * scale) continue;
        this.z[idx] += 0.018 * scale * Math.exp(-d2 / (0.045 * scale * scale));
      }
    } else {
      this.pinned[best] = 1;
      this.x[best] = this.rx[best];
      this.y[best] = this.ry[best];
      this.z[best] = 0;
      this.vx[best] = 0;
      this.vy[best] = 0;
      this.vz[best] = 0;
    }
    return true;
  }

  setGrabBounds(bounds: GrabBounds | null) {
    this.grabBounds = bounds ? { ...bounds } : null;
  }

  beginGrab(wx: number, wy: number) {
    this.wake();
    this.grabActive = true;
    this.grabX = wx;
    this.grabY = wy;
    const radius = 0.30 * this.interactionScale;
    const r2 = radius * radius;
    let wSum = 0;
    let cx = 0;
    let cy = 0;
    for (let idx = 0; idx < this.count; idx++) {
      if (this.pinned[idx]) {
        this.grabWeights[idx] = 0;
        continue;
      }
      const dx = this.x[idx] - wx;
      const dy = this.y[idx] - wy;
      const d2 = dx * dx + dy * dy;
      const w = Math.exp(-d2 / (2 * r2 * 0.36));
      const gw = w > 0.03 ? w : 0;
      this.grabWeights[idx] = gw;
      this.grabOffX[idx] = dx;
      this.grabOffY[idx] = dy;
      if (gw > 0) {
        wSum += gw;
        cx += this.x[idx] * gw;
        cy += this.y[idx] * gw;
      }
    }
    if (wSum > 1e-6) {
      this.grabCenterOffX = wx - cx / wSum;
      this.grabCenterOffY = wy - cy / wSum;
    } else {
      this.grabCenterOffX = 0;
      this.grabCenterOffY = 0;
    }
  }

  endGrab() {
    this.grabActive = false;
  }

  /** Apply a gentle, smooth local Z breath (e.g. during morph transitions). */
  impulse(u: number, v: number, dz: number, radius = 0.28) {
    this.wake();
    const wx = (u - 0.5) * this.width;
    const wy = (0.5 - v) * this.height;
    const r2 = (radius * this.interactionScale) ** 2;
    if (r2 === 0) return;
    const clampedVz = Math.max(-0.25, Math.min(0.25, dz * 25));
    for (let idx = 0; idx < this.count; idx++) {
      if (this.pinned[idx]) continue;
      const dx = this.x[idx] - wx;
      const dy = this.y[idx] - wy;
      const d2 = dx * dx + dy * dy;
      if (d2 > r2 * 4) continue;
      this.vz[idx] += clampedVz * Math.exp(-d2 / (2 * r2));
    }
  }

  step(timeSec: number, dtSec: number, pointer: ClothPointer | null) {
    this.atRestPose = false;
    if (pointer && !pointer.down && Math.hypot(pointer.vx, pointer.vy) <= 0.001) pointer = null;
    if (pointer || this.windPreset !== "calm" || this.gustTimer > 0) this.quietSteps = 0;
    const safeDt = Math.max(0, Math.min(dtSec, 0.035));
    this.accumDt += safeDt;

    // Preserve fractional steps on high-refresh displays.
    const substeps = Math.min(Math.floor(this.accumDt / FIXED_DT), MAX_SUBSTEPS);
    this.accumDt = Math.min(this.accumDt - substeps * FIXED_DT, FIXED_DT);

    if (this.quietSteps >= SLEEP_STEPS) return;
    this.simTime = timeSec;
    for (let s = 0; s < substeps; s++) {
      const subPointer = s === 0 ? pointer : pointer?.down ? pointer : null;
      this.integrateSubstep(FIXED_DT, false, subPointer);
      if (this.quietSteps >= SLEEP_STEPS) break;
      if (s < substeps - 1) this.computeNormalsOnly();
    }

    this.computeNormalsAndPack();
  }

  private integrateSubstep(dt: number, settling: boolean, pointer: ClothPointer | null) {
    const invDt = 1 / dt;
    const mat = FABRIC_PHYSICS[this.fabricStyle];
    const linearDamp = settling ? 0.90 : mat.linearDamp;
    const normalDrag = settling ? 0.14 : mat.normalDrag;
    const gravity = mat.gravity;

    // Slow, stately ambient wind waves scaled by fabric areal weight & permeability
    let windBase = 0;
    let gustAmt = 0;
    let gustFrontX = -1.6;
    if (!settling) {
      windBase =
        (this.windPreset === "gale" ? 1.85 : this.windPreset === "breeze" ? 0.58 : 0) *
        mat.windScale;
      if (this.gustTimer > 0) {
        this.gustTimer = Math.max(0, this.gustTimer - dt);
        const progress = 1 - this.gustTimer / 1.9;
        gustAmt = Math.sin(progress * Math.PI) * 3.1 * mat.windScale;
        gustFrontX = -1.45 + progress * 2.9;
      }
    }

    const t = this.simTime;

    // Contact orientation and velocity reconstruction share this snapshot.
    this.stepStartX.set(this.x);
    this.stepStartY.set(this.y);
    this.stepStartZ.set(this.z);
    this.hadContact.fill(0);

    // 1. Explicit-velocity PBD prediction (external forces + aerodynamic normal drag)
    for (let idx = 0; idx < this.count; idx++) {
      if (this.pinned[idx]) continue;

      let vx = this.vx[idx] * linearDamp;
      let vy = this.vy[idx] * linearDamp;
      let vz = this.vz[idx] * linearDamp;

      // Directional air resistance perpendicular to the wool cloth surface kills fluttering
      const nx = this.normX[idx];
      const ny = this.normY[idx];
      const nz = this.normZ[idx];
      const vn = vx * nx + vy * ny + vz * nz;
      vx -= nx * vn * normalDrag;
      vy -= ny * vn * normalDrag;
      vz -= nz * vn * normalDrag;

      let fx = 0;
      let fy = gravity;
      let fz = 0;

      if (windBase || gustAmt) {
        const wx = this.x[idx];
        const wy = this.y[idx];
        // Broad, slow rolling waves across the hanging tapestry
        const wave =
          Math.sin(wx * 1.45 - t * 1.15 + wy * 0.75) * 0.65 +
          Math.cos(wx * 2.2 - t * 1.65 - wy * 1.05) * 0.35;

        const gustLocal =
          gustAmt > 0 ? gustAmt * Math.exp(-Math.pow((wx - gustFrontX) / 0.65, 2)) : 0;

        // Smooth aerodynamic coupling that cannot flip sign violently on small wrinkles
        const facing = 0.55 + 0.45 * Math.abs(nz);
        const windX = windBase * (0.38 + 0.24 * wave) + gustLocal * 0.55;
        const windY = windBase * 0.04 * Math.cos(wx * 1.5 + t * 1.0);
        const windZ = windBase * (0.68 + 0.38 * wave) + gustLocal * 0.95;

        fx = windX * facing;
        fy = gravity + windY * facing;
        fz = windZ * facing;
      }

      vx += fx * dt;
      vy += fy * dt;
      vz += fz * dt;

      const speedSq = vx * vx + vy * vy + vz * vz;
      if (speedSq > MAX_SPEED * MAX_SPEED) {
        const s = MAX_SPEED / Math.sqrt(speedSq);
        vx *= s;
        vy *= s;
        vz *= s;
      }

      this.x[idx] += vx * dt;
      this.y[idx] += vy * dt;
      this.z[idx] += vz * dt;
    }

    // 2. Smooth, slew-rate-limited 3D pointer grab/lift/swing or gentle hover brush
    if (!settling && pointer) {
      if (pointer.down) {
        if (!this.grabActive) this.beginGrab(pointer.x, pointer.y);
        const minX = this.grabBounds ? this.grabBounds.minX : -1.36;
        const maxX = this.grabBounds ? this.grabBounds.maxX : 1.36;
        const minY = this.grabBounds ? this.grabBounds.minY : -this.height * 0.86;
        const maxY = this.grabBounds ? this.grabBounds.maxY : this.height * 0.72;
        let targetX = Math.max(minX, Math.min(maxX, pointer.x));
        let targetY = Math.max(minY, Math.min(maxY, pointer.y));

        // Soft physical resistance leash relative to the grabbed patch centroid:
        // tracks 1:1 while slack, then saturates smoothly against pin tension so
        // over-dragging never jitters, self-clips or snaps violently on release.
        let wSum = 0;
        let cx = 0;
        let cy = 0;
        for (let idx = 0; idx < this.count; idx++) {
          const gw = this.grabWeights[idx];
          if (gw <= 0 || this.pinned[idx]) continue;
          wSum += gw;
          cx += this.x[idx] * gw;
          cy += this.y[idx] * gw;
        }
        if (wSum > 1e-6) {
          const anchorX = cx / wSum + this.grabCenterOffX;
          const anchorY = cy / wSum + this.grabCenterOffY;
          const ldx = targetX - anchorX;
          const ldy = targetY - anchorY;
          const lDist = Math.hypot(ldx, ldy);
          const maxLeash = 0.24 * this.interactionScale;
          if (lDist > 1e-5) {
            const leashed = maxLeash * Math.tanh(lDist / maxLeash);
            targetX = anchorX + (ldx / lDist) * leashed;
            targetY = anchorY + (ldy / lDist) * leashed;
          }
        }
        targetX = Math.max(minX, Math.min(maxX, targetX));
        targetY = Math.max(minY, Math.min(maxY, targetY));

        const gdx = targetX - this.grabX;
        const gdy = targetY - this.grabY;
        const gDist = Math.hypot(gdx, gdy);
        if (gDist > MAX_GRAB_STEP) {
          const s = MAX_GRAB_STEP / gDist;
          this.grabX += gdx * s;
          this.grabY += gdy * s;
        } else {
          this.grabX = targetX;
          this.grabY = targetY;
        }

        for (let idx = 0; idx < this.count; idx++) {
          const w = this.grabWeights[idx];
          if (w <= 0 || this.pinned[idx]) continue;
          let tx = this.grabX + this.grabOffX[idx] * 0.96;
          let ty = this.grabY + this.grabOffY[idx] * 0.96;
          if (this.grabBounds) {
            tx = Math.max(minX, Math.min(maxX, tx));
            ty = Math.max(minY, Math.min(maxY, ty));
          }
          // Gentle forward lift proportional to weight so grabbing never pops suddenly toward camera
          const tz = 0.11 * w * Math.min(1.2, Math.sqrt(this.interactionScale));
          const follow = w * 0.095;
          let dx = (tx - this.x[idx]) * follow;
          let dy = (ty - this.y[idx]) * follow;
          let dz = (tz - this.z[idx]) * (w * 0.075);

          const stepLen = Math.hypot(dx, dy, dz);
          const maxStep = Math.min(MAX_GRAB_STEP, this.selfThickness * 0.72) * Math.sqrt(w);
          if (stepLen > maxStep) {
            const s = maxStep / stepLen;
            dx *= s;
            dy *= s;
            dz *= s;
          }

          this.x[idx] += dx;
          this.y[idx] += dy;
          this.z[idx] += dz;
        }
      } else {
        if (this.grabActive) this.endGrab();
        const speed = Math.hypot(pointer.vx, pointer.vy);
        if (speed > 0.001) {
          const brushR = 0.26 * this.interactionScale;
          const r2 = brushR * brushR;
          const clampedVx = Math.max(-0.05, Math.min(0.05, pointer.vx));
          const clampedVy = Math.max(-0.05, Math.min(0.05, pointer.vy));
          const pushZ = Math.min(0.0035, speed * 0.05) * this.interactionScale;
          for (let idx = 0; idx < this.count; idx++) {
            if (this.pinned[idx]) continue;
            const dx = this.x[idx] - pointer.x;
            const dy = this.y[idx] - pointer.y;
            const d2 = dx * dx + dy * dy;
            if (d2 > r2 * 4) continue;
            const w = Math.exp(-d2 / (2 * r2));
            this.x[idx] += clampedVx * w * 0.035;
            this.y[idx] += clampedVy * w * 0.03;
            this.z[idx] -= pushZ * w;
          }
        }
      }
    } else if (this.grabActive) {
      this.endGrab();
    }

    // 3. Nonlinear J-curve anisotropic cloth constraints + curvature bending + LRA tethers
    const wallZ = -0.26;
    const frontZ = 0.72;
    const onFloor = !this.pinned.includes(1);
    let floorY = -this.height * 0.92;
    if (onFloor) {
      // A single-pin hang may already extend below the catch plane. Bring
      // the support up gradually instead of teleporting those rows together.
      const rise = Math.min(this.selfThickness * 0.18, 0.004);
      for (let p = 0; p < this.count; p++) {
        floorY = Math.min(floorY, this.stepStartY[p] + rise);
      }
    }

    const shear = Math.min(0.95, mat.shearSoft / (this.shearScale * this.shearScale));
    const shearLock = 1 + (mat.shearLock - 1) * this.shearScale;
    const twist = Math.min(0.15, (mat.bendX + mat.bendY) * 0.12 / this.shearScale);
    for (let iter = 0; iter < 8; iter++) {
      const rev = (iter & 1) === 1;

      // Horizontal structural (knit courses / woven weft) — nonlinear J-curve + buckling
      for (let jj = 0; jj < CLOTH_NY; jj++) {
        const j = rev ? CLOTH_NY - 1 - jj : jj;
        const row = j * CLOTH_NX;
        for (let ii = 0; ii < CLOTH_NX - 1; ii++) {
          const i = rev ? CLOTH_NX - 2 - ii : ii;
          this.solveConstraint(
            row + i,
            row + i + 1,
            this.dxRest,
            mat.courseSoft,
            mat.courseLock,
            mat.compressScale
          );
        }
      }

      // Vertical structural (knit wales / linen warp) — stiffer longitudinal stability
      for (let jj = 0; jj < CLOTH_NY - 1; jj++) {
        const j = rev ? CLOTH_NY - 2 - jj : jj;
        const row = j * CLOTH_NX;
        const nextRow = (j + 1) * CLOTH_NX;
        for (let ii = 0; ii < CLOTH_NX; ii++) {
          const i = rev ? CLOTH_NX - 1 - ii : ii;
          this.solveConstraint(
            row + i,
            nextRow + i,
            this.dyRest,
            mat.waleSoft,
            mat.waleLock,
            mat.compressScale
          );
        }
      }

      // Diagonal bias shear and three-point bending during the first four passes.
      if (iter < 4) {
        for (let jj = 0; jj < CLOTH_NY - 1; jj++) {
          const j = rev ? CLOTH_NY - 2 - jj : jj;
          const row = j * CLOTH_NX;
          const nextRow = (j + 1) * CLOTH_NX;
          for (let ii = 0; ii < CLOTH_NX - 1; ii++) {
            const i = rev ? CLOTH_NX - 2 - ii : ii;
            this.solveConstraint(
              row + i,
              nextRow + i + 1,
              this.diagRest,
              shear,
              shearLock,
              0.75
            );
            this.solveConstraint(
              row + i + 1,
              nextRow + i,
              this.diagRest,
              shear,
              shearLock,
              0.75
            );
          }
        }
        this.applyCurvatureBending(mat.bendX, mat.bendY);
        this.applyTwistResistance(twist);
      }

      // Anisotropic Long-Range Attachment (LRA) tethers preserve knit horizontal stretch
      // while eliminating elastic rubber-band single-pin vertical sag
      if (iter === 3 || iter === 7) {
        this.applyLongRangeAttachments(mat.lraX, mat.lraY);
      }

      // Project support throughout the solve. Clamping only at the end flattens
      // several rows onto one another before a fold has a chance to form.
      if (onFloor) {
        for (let i = 0; i < this.count; i++) {
          if (this.y[i] < floorY) {
            this.y[i] = floorY;
            this.hadContact[i] |= 2;
          }
        }
      }

      // Stacked layers need a second pass as the floor takes their weight.
      if (!settling && (iter === 3 || (onFloor && iter === 6))) {
        this.resolveSelfCollisions(this.selfThickness * 0.82, false);
      }
      // Light post-collision curvature polish before final LRA + collision pass
      if (!settling && iter === 6) {
        this.applyCurvatureBending(mat.bendX * 0.35, mat.bendY * 0.35);
      }
    }

    // Final self-collision pass (including edge midpoints) AFTER all constraints & bending
    if (!settling) {
      this.resolveSelfCollisions(this.selfThickness * 0.82, true);
    }

    // 4. Back-wall boundary; only enable floor catch when ALL pins are released
    for (let idx = 0; idx < this.count; idx++) {
      if (this.pinned[idx]) continue;
      if (this.z[idx] < wallZ) {
        this.z[idx] = wallZ;
        this.hadContact[idx] |= 1;
      } else if (this.z[idx] > frontZ) {
        this.z[idx] = frontZ;
        this.hadContact[idx] |= 1;
      }
      if (onFloor && this.y[idx] < floorY) {
        this.y[idx] = floorY;
        this.hadContact[idx] |= 2;
      }
    }

    // Derive velocity once from the net displacement after all constraints.
    let peakSpeedSq = 0;
    for (let idx = 0; idx < this.count; idx++) {
      if (this.pinned[idx]) {
        this.vx[idx] = 0;
        this.vy[idx] = 0;
        this.vz[idx] = 0;
        continue;
      }
      let nvx = (this.x[idx] - this.stepStartX[idx]) * invDt;
      let nvy = (this.y[idx] - this.stepStartY[idx]) * invDt;
      let nvz = (this.z[idx] - this.stepStartZ[idx]) * invDt;

      // Wool-on-wool contact friction & firm floor friction
      const contact = this.hadContact[idx];
      if (contact & 2) {
        nvx *= 0.62;
        nvy = nvy > 0 ? nvy * 0.25 : 0;
        nvz *= 0.62;
      } else if (contact & 1) {
        nvx *= 0.78;
        nvy *= 0.78;
        nvz *= 0.74;
      }

      // Smooth grab damping so dragging & releasing feels plush, weighty & non-jumpy
      if (this.grabActive) {
        const gw = this.grabWeights[idx];
        const gd = gw > 0 ? 1 - gw * 0.55 : 0.965;
        nvx *= gd;
        nvy *= gd;
        nvz *= gd;
      }

      const speedSq = nvx * nvx + nvy * nvy + nvz * nvz;
      peakSpeedSq = Math.max(peakSpeedSq, speedSq);
      if (speedSq > MAX_SPEED * MAX_SPEED) {
        const s = MAX_SPEED / Math.sqrt(speedSq);
        nvx *= s;
        nvy *= s;
        nvz *= s;
      } else if (!settling && speedSq < 0.03 ** 2) {
        // Static inter-fiber friction lets resting folds settle to a complete, calm stop
        nvx *= 0.86;
        nvy *= 0.86;
        nvz *= 0.86;
      }

      this.vx[idx] = nvx;
      this.vy[idx] = nvy;
      this.vz[idx] = nvz;
    }

    // Require the entire sheet to remain quiet for a quarter second. This
    // avoids freezing at a swing reversal or during sustained light forcing.
    if (!settling && !pointer && !windBase && !gustAmt && peakSpeedSq < 0.008 ** 2) {
      if (++this.quietSteps === SLEEP_STEPS) {
        this.vx.fill(0);
        this.vy.fill(0);
        this.vz.fill(0);
      }
    } else {
      this.quietSteps = 0;
    }
  }

  private hashCell(cx: number, cy: number, cz: number): number {
    return ((cx * 73856093) ^ (cy * 19349663) ^ (cz * 83492791)) & (HASH_SIZE - 1);
  }

  // The nearest point of an axis-aligned rest quad to a lattice vertex
  // is a corner. Check both material distance and connectivity, even on a
  // highly anisotropic grid. Do this for both endpoints of a sampled edge.
  private localToQuad(p: number, a: number): boolean {
    const i = p % CLOTH_NX - a % CLOTH_NX;
    const j = Math.floor(p / CLOTH_NX) - Math.floor(a / CLOTH_NX);
    if (i >= -1 && i <= 2 && j >= -1 && j <= 2) return true;
    const q = a + (i > 0 ? 1 : 0) + (j > 0 ? CLOTH_NX : 0);
    const dx = this.rx[p] - this.rx[q];
    const dy = this.ry[p] - this.ry[q];
    return dx * dx + dy * dy < (2.4 * this.selfThickness) ** 2;
  }

  private hashSample(id: number, p: number, q: number) {
    const x = 0.5 * (this.x[p] + this.x[q]);
    const y = 0.5 * (this.y[p] + this.y[q]);
    const z = 0.5 * (this.z[p] + this.z[q]);
    const inv = this.invHashCell;
    const h = this.hashCell(Math.floor(x * inv), Math.floor(y * inv), Math.floor(z * inv));
    this.sampleP[id] = p;
    this.sampleQ[id] = q;
    this.sampleX[id] = x;
    this.sampleY[id] = y;
    this.sampleZ[id] = z;
    this.hashNext[id] = this.hashHead[h];
    this.hashHead[h] = id;
  }

  private resolveSelfCollisions(maxPush: number, checkEdges: boolean) {
    const x = this.x, y = this.y, z = this.z;
    // Sufficient condition for a separated sheet: the projected grid is
    // strictly monotone with bounded cross terms on every triangle. Unlike
    // averaged normals this checks the current positions, including borders.
    let flat = true;
    for (let p = 0; p < this.count; p++) {
      if ((p % CLOTH_NX < QUADS_X && (x[p + 1] - x[p] < 0.75 * this.dxRest ||
          Math.abs(y[p + 1] - y[p]) > 0.35 * this.dxRest)) ||
          (p + CLOTH_NX < this.count && (y[p] - y[p + CLOTH_NX] < 0.75 * this.dyRest ||
          Math.abs(x[p + CLOTH_NX] - x[p]) > 0.35 * this.dyRest))) {
        flat = false;
        break;
      }
    }
    if (flat) return;

    // Hash each sample once, then query only the cells touched by each
    // expanded quad. This also covers stretched quads spanning many cells.
    this.hashHead.fill(-1);
    this.visited.fill(0);
    this.colDx.fill(0);
    this.colDy.fill(0);
    this.colDz.fill(0);
    this.colCount.fill(0);
    let id = 0;
    for (let p = 0; p < this.count; p++) {
      this.hashSample(id++, p, p);
      if (!checkEdges) continue;
      if (p % CLOTH_NX < QUADS_X) this.hashSample(id++, p, p + 1);
      if (p + CLOTH_NX < this.count) {
        this.hashSample(id++, p, p + CLOTH_NX);
        if (p % CLOTH_NX < QUADS_X) this.hashSample(id++, p + 1, p + CLOTH_NX);
      }
    }

    const pad = this.selfThickness * 1.5;
    const inv = this.invHashCell;
    for (let j = 0; j < QUADS_Y; j++) {
      for (let i = 0; i < QUADS_X; i++) {
        const a = j * CLOTH_NX + i, b = a + 1, c = a + CLOTH_NX, d = c + 1;
        const loX = Math.min(x[a], x[b], x[c], x[d]) - pad;
        const hiX = Math.max(x[a], x[b], x[c], x[d]) + pad;
        const loY = Math.min(y[a], y[b], y[c], y[d]) - pad;
        const hiY = Math.max(y[a], y[b], y[c], y[d]) + pad;
        const loZ = Math.min(z[a], z[b], z[c], z[d]) - pad;
        const hiZ = Math.max(z[a], z[b], z[c], z[d]) + pad;
        for (let iz = Math.floor(loZ * inv); iz <= hiZ * inv; iz++) {
          for (let iy = Math.floor(loY * inv); iy <= hiY * inv; iy++) {
            for (let ix = Math.floor(loX * inv); ix <= hiX * inv; ix++) {
              const h = this.hashCell(ix, iy, iz);
              // The top-right vertex is a unique nonzero stamp for this quad.
              if (this.visited[h] === b) continue;
              this.visited[h] = b;
              for (let s = this.hashHead[h]; s !== -1; s = this.hashNext[s]) {
                const px = this.sampleX[s], py = this.sampleY[s], pz = this.sampleZ[s];
                if (px < loX || px > hiX || py < loY || py > hiY || pz < loZ || pz > hiZ) continue;
                const p = this.sampleP[s], q = this.sampleQ[s];
                if (this.localToQuad(p, a) || (p !== q && this.localToQuad(q, a))) continue;
                this.collideSampleTriangle(p, q, px, py, pz, a, c, b);
                this.collideSampleTriangle(p, q, px, py, pz, b, c, d);
              }
            }
          }
        }
      }
    }

    for (let p = 0; p < this.count; p++) {
      const count = this.colCount[p];
      if (!count) continue;
      const dx = this.colDx[p], dy = this.colDy[p], dz = this.colDz[p];
      // Mild over-relaxation keeps grazing contacts from diluting the
      // deepest correction. Bound the combined displacement per pass.
      const scale = Math.min(1 / Math.pow(count, 0.8), maxPush / Math.sqrt(dx * dx + dy * dy + dz * dz));
      x[p] += dx * scale;
      y[p] += dy * scale;
      z[p] += dz * scale;
      this.hadContact[p] |= 1;
    }
  }

  private addContact(p: number, w: number, dx: number, dy: number, dz: number) {
    if (w === 0) return;
    this.colDx[p] += dx * w;
    this.colDy[p] += dy * w;
    this.colDz[p] += dz * w;
    this.colCount[p]++;
  }

  // A vertex is the degenerate edge p == q. Use the same previous-side
  // test and inverse-mass weighting for vertices and all three edge families.
  private collideSampleTriangle(
    p: number, q: number, px: number, py: number, pz: number,
    a: number, b: number, c: number
  ) {
    const x = this.x, y = this.y, z = this.z;
    const ax = x[a], ay = y[a], az = z[a];
    const bx = x[b], by = y[b], bz = z[b];
    const cx = x[c], cy = y[c], cz = z[c];
    const abx = bx - ax, aby = by - ay, abz = bz - az;
    const acx = cx - ax, acy = cy - ay, acz = cz - az;
    let nx = aby * acz - abz * acy;
    let ny = abz * acx - abx * acz;
    let nz = abx * acy - aby * acx;
    const nSq = nx * nx + ny * ny + nz * nz;
    if (nSq < 1e-16) return;

    this.closestPointOnTri(px, py, pz, ax, ay, az, bx, by, bz, cx, cy, cz);
    const dx = px - this.triQx, dy = py - this.triQy, dz = pz - this.triQz;
    const distSq = dx * dx + dy * dy + dz * dz;
    const gap = this.selfThickness;
    if (distSq > (1.5 * gap) ** 2) return;

    const invN = 1 / Math.sqrt(nSq);
    nx *= invN; ny *= invN; nz *= invN;
    const wa = this.triWa, wb = this.triWb, wc = this.triWc;
    const sx = this.stepStartX, sy = this.stepStartY, sz = this.stepStartZ;
    const prevX = 0.5 * (sx[p] + sx[q]) - wa * sx[a] - wb * sx[b] - wc * sx[c];
    const prevY = 0.5 * (sy[p] + sy[q]) - wa * sy[a] - wb * sy[b] - wc * sy[c];
    const prevZ = 0.5 * (sz[p] + sz[q]) - wa * sz[a] - wb * sz[b] - wc * sz[c];
    const prev = prevX * nx + prevY * ny + prevZ * nz;
    const curr = dx * nx + dy * ny + dz * nz;
    const crossed = curr * prev < 0 && distSq - curr * curr < 0.25 * gap * gap;
    let depth: number;
    if (crossed || distSq < 1e-14) {
      depth = (prev >= 0 ? gap : -gap) - curr;
    } else {
      if (distSq >= gap * gap) return;
      const dist = Math.sqrt(distSq);
      nx = dx / dist; ny = dy / dist; nz = dz / dist;
      depth = gap - dist;
    }

    const wp = this.pinned[p] ? 0 : p === q ? 1 : 0.5;
    const wq = this.pinned[q] || p === q ? 0 : 0.5;
    const ia = this.pinned[a] ? 0 : -wa;
    const ib = this.pinned[b] ? 0 : -wb;
    const ic = this.pinned[c] ? 0 : -wc;
    // Floor contact removes the downward component of inverse mass. Without
    // this, the floor cancels half the correction between stacked layers.
    let mass = wp * wp + wq * wq + ia * ia + ib * ib + ic * ic;
    const contact = this.hadContact;
    if (ny * depth < 0) {
      if (contact[p] & 2) mass -= (wp * ny) ** 2;
      if (contact[q] & 2) mass -= (wq * ny) ** 2;
    } else {
      if (contact[a] & 2) mass -= (ia * ny) ** 2;
      if (contact[b] & 2) mass -= (ib * ny) ** 2;
      if (contact[c] & 2) mass -= (ic * ny) ** 2;
    }
    if (mass < 1e-6) return;
    const correction = depth / Math.max(mass, 0.25);
    nx *= correction; ny *= correction; nz *= correction;
    this.addContact(p, wp, nx, ny, nz);
    this.addContact(q, wq, nx, ny, nz);
    this.addContact(a, ia, nx, ny, nz);
    this.addContact(b, ib, nx, ny, nz);
    this.addContact(c, ic, nx, ny, nz);
  }

  private closestPointOnTri(
    px: number, py: number, pz: number,
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number
  ) {
    const abx = bx - ax, aby = by - ay, abz = bz - az;
    const acx = cx - ax, acy = cy - ay, acz = cz - az;
    const apx = px - ax, apy = py - ay, apz = pz - az;

    const d1 = abx * apx + aby * apy + abz * apz;
    const d2 = acx * apx + acy * apy + acz * apz;
    if (d1 <= 0 && d2 <= 0) {
      this.triQx = ax; this.triQy = ay; this.triQz = az;
      this.triWa = 1; this.triWb = 0; this.triWc = 0;
      return;
    }

    const bpx = px - bx, bpy = py - by, bpz = pz - bz;
    const d3 = abx * bpx + aby * bpy + abz * bpz;
    const d4 = acx * bpx + acy * bpy + acz * bpz;
    if (d3 >= 0 && d4 <= d3) {
      this.triQx = bx; this.triQy = by; this.triQz = bz;
      this.triWa = 0; this.triWb = 1; this.triWc = 0;
      return;
    }

    const vc = d1 * d4 - d3 * d2;
    if (vc <= 0 && d1 >= 0 && d3 <= 0) {
      const v = d1 / (d1 - d3);
      this.triQx = ax + v * abx; this.triQy = ay + v * aby; this.triQz = az + v * abz;
      this.triWa = 1 - v; this.triWb = v; this.triWc = 0;
      return;
    }

    const cpx = px - cx, cpy = py - cy, cpz = pz - cz;
    const d5 = abx * cpx + aby * cpy + abz * cpz;
    const d6 = acx * cpx + acy * cpy + acz * cpz;
    if (d6 >= 0 && d5 <= d6) {
      this.triQx = cx; this.triQy = cy; this.triQz = cz;
      this.triWa = 0; this.triWb = 0; this.triWc = 1;
      return;
    }

    const vb = d5 * d2 - d1 * d6;
    if (vb <= 0 && d2 >= 0 && d6 <= 0) {
      const w = d2 / (d2 - d6);
      this.triQx = ax + w * acx; this.triQy = ay + w * acy; this.triQz = az + w * acz;
      this.triWa = 1 - w; this.triWb = 0; this.triWc = w;
      return;
    }

    const va = d3 * d6 - d5 * d4;
    if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
      const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
      this.triQx = bx + w * (cx - bx);
      this.triQy = by + w * (cy - by);
      this.triQz = bz + w * (cz - bz);
      this.triWa = 0; this.triWb = 1 - w; this.triWc = w;
      return;
    }

    const denom = 1 / (va + vb + vc);
    const v = vb * denom;
    const w = vc * denom;
    const u = 1 - v - w;
    this.triQx = ax * u + bx * v + cx * w;
    this.triQy = ay * u + by * v + cy * w;
    this.triQz = az * u + bz * v + cz * w;
    this.triWa = u; this.triWb = v; this.triWc = w;
  }

  // Diagonal length alone barely changes when a narrow cell shears. Bound
  // the angle directly before either triangle can flatten into a line.
  private limitShear(a: number, b: number, c: number) {
    const x = this.x, y = this.y, z = this.z;
    const ux = x[b] - x[a], uy = y[b] - y[a], uz = z[b] - z[a];
    const vx = x[c] - x[a], vy = y[c] - y[a], vz = z[c] - z[a];
    const dot = ux * vx + uy * vy + uz * vz;
    const limit = this.dxRest * this.dyRest * 0.32; // about 19 degrees from orthogonal
    if (Math.abs(dot) < limit) return;
    const gu = ux * ux + uy * uy + uz * uz;
    const gv = vx * vx + vy * vy + vz * vz;
    const k = (dot - Math.sign(dot) * limit) / (2 * (gu + gv + dot));
    if (!this.pinned[a]) {
      x[a] += (ux + vx) * k; y[a] += (uy + vy) * k; z[a] += (uz + vz) * k;
    }
    if (!this.pinned[b]) { x[b] -= vx * k; y[b] -= vy * k; z[b] -= vz * k; }
    if (!this.pinned[c]) { x[c] -= ux * k; y[c] -= uy * k; z[c] -= uz * k; }
  }

  // Limit tightly buckled triples inside the one-ring exclusion zone.
  // The chord spanning two edges shortens as their turning angle grows.
  private limitFold(a: number, c: number, spacing: number) {
    const dx = this.x[c] - this.x[a];
    const dy = this.y[c] - this.y[a];
    const dz = this.z[c] - this.z[a];
    const lenSq = dx * dx + dy * dy + dz * dz;
    const minLen = 1.70 * spacing; // about 64 degrees of turn at rest length
    if (lenSq >= minLen * minLen || lenSq < 1e-12) return;
    const k = (minLen / Math.sqrt(lenSq) - 1) * 0.42;
    if (!this.pinned[a]) {
      this.x[a] -= dx * k;
      this.y[a] -= dy * k;
      this.z[a] -= dz * k;
    }
    if (!this.pinned[c]) {
      this.x[c] += dx * k;
      this.y[c] += dy * k;
      this.z[c] += dz * k;
    }
  }

  // Axis-aligned bending alone is blind to a saddle: each row and column
  // can be straight while a quad twists through its own diagonal. Penalize
  // the difference between the two diagonal midpoints (mixed curvature).
  private applyTwistResistance(k: number) {
    const x = this.x, y = this.y, z = this.z;
    for (let j = 0; j < QUADS_Y; j++) {
      for (let i = 0; i < QUADS_X; i++) {
        const a = j * CLOTH_NX + i, b = a + 1, c = a + CLOTH_NX, d = c + 1;
        this.limitShear(a, b, c);
        this.limitShear(d, c, b);
        const dx = (x[a] + x[d] - x[b] - x[c]) * k;
        const dy = (y[a] + y[d] - y[b] - y[c]) * k;
        const dz = (z[a] + z[d] - z[b] - z[c]) * k;
        if (!this.pinned[a]) { x[a] -= dx; y[a] -= dy; z[a] -= dz; }
        if (!this.pinned[b]) { x[b] += dx; y[b] += dy; z[b] += dz; }
        if (!this.pinned[c]) { x[c] += dx; y[c] += dy; z[c] += dz; }
        if (!this.pinned[d]) { x[d] -= dx; y[d] -= dy; z[d] -= dz; }
      }
    }
  }

  /**
   * 3-point curvature bending constraint along courses (X) and wales (Y).
   * Pushes each middle vertex smoothly toward the midpoint of its two neighbours
   * (and pushes the neighbours half as far in opposition to conserve momentum),
   * with greater resistance along the more finely sampled axis.
   */
  private applyCurvatureBending(bendX: number, bendY: number) {
    const x = this.x, y = this.y, z = this.z;
    const pinned = this.pinned;

    // Horizontal course curvature
    const kx = Math.min(0.27, bendX * 0.38 * Math.max(1, this.dyRest / this.dxRest));
    for (let j = 0; j < CLOTH_NY; j++) {
      const row = j * CLOTH_NX;
      for (let i = 1; i < CLOTH_NX - 1; i++) {
        const b = row + i;
        const a = b - 1;
        const c = b + 1;
        this.limitFold(a, c, this.dxRest);
        const dx = 0.5 * (x[a] + x[c]) - x[b];
        const dy = 0.5 * (y[a] + y[c]) - y[b];
        const dz = 0.5 * (z[a] + z[c]) - z[b];
        const mx = dx * kx;
        const my = dy * kx;
        const mz = dz * kx;
        if (!pinned[b]) {
          x[b] += mx;
          y[b] += my;
          z[b] += mz;
        }
        if (!pinned[a]) {
          x[a] -= mx * 0.5;
          y[a] -= my * 0.5;
          z[a] -= mz * 0.5;
        }
        if (!pinned[c]) {
          x[c] -= mx * 0.5;
          y[c] -= my * 0.5;
          z[c] -= mz * 0.5;
        }
      }
    }

    // Vertical wale curvature
    const ky = Math.min(0.27, bendY * 0.38 * Math.max(1, this.dxRest / this.dyRest));
    for (let j = 1; j < CLOTH_NY - 1; j++) {
      const row = j * CLOTH_NX;
      const prevRow = row - CLOTH_NX;
      const nextRow = row + CLOTH_NX;
      for (let i = 0; i < CLOTH_NX; i++) {
        const b = row + i;
        const a = prevRow + i;
        const c = nextRow + i;
        this.limitFold(a, c, this.dyRest);
        const dx = 0.5 * (x[a] + x[c]) - x[b];
        const dy = 0.5 * (y[a] + y[c]) - y[b];
        const dz = 0.5 * (z[a] + z[c]) - z[b];
        const mx = dx * ky;
        const my = dy * ky;
        const mz = dz * ky;
        if (!pinned[b]) {
          x[b] += mx;
          y[b] += my;
          z[b] += mz;
        }
        if (!pinned[a]) {
          x[a] -= mx * 0.5;
          y[a] -= my * 0.5;
          z[a] -= mz * 0.5;
        }
        if (!pinned[c]) {
          x[c] -= mx * 0.5;
          y[c] -= my * 0.5;
          z[c] -= mz * 0.5;
        }
      }
    }
  }

  /**
   * Anisotropic Long-Range Attachment (LRA) tether constraints (Kim et al.):
   * Projects free vertices onto an anisotropic rest ellipsoid around each active pin
   * (`lraX` along courses/weft, `lraY` along wales/warp), preserving realistic knit
   * horizontal stretch while eliminating elastic vertical sag from a single pin.
   */
  private applyLongRangeAttachments(lraX: number, lraY: number) {
    const x = this.x, y = this.y, z = this.z;
    const rx = this.rx, ry = this.ry;

    for (let pIdx = 0; pIdx < this.count; pIdx++) {
      if (!this.pinned[pIdx]) continue;
      const pinX = x[pIdx];
      const pinY = y[pIdx];
      const pinZ = z[pIdx];
      const rPinX = rx[pIdx];
      const rPinY = ry[pIdx];

      for (let idx = 0; idx < this.count; idx++) {
        if (this.pinned[idx]) continue;
        const maxSq = ((rx[idx] - rPinX) * lraX) ** 2 + ((ry[idx] - rPinY) * lraY) ** 2;
        const dx = x[idx] - pinX;
        const dy = y[idx] - pinY;
        const dz = z[idx] - pinZ;
        const distSq = dx * dx + dy * dy + dz * dz;
        if (distSq > maxSq) {
          const pull = 1 - Math.sqrt(maxSq / distSq);
          x[idx] -= dx * pull;
          y[idx] -= dy * pull;
          z[idx] -= dz * pull;
        }
      }
    }
  }

  /**
   * Piecewise-linear J-curve textile constraint (Wang et al. 2011 / KES-FB1):
   *  - Compression (`dist < rest`): softened by `compressScale` so fabric buckles organically
   *  - Toe/crimp tension (`rest <= dist <= rest * lockRatio`): compliant `softStiffness`
   *  - Jamming lock (`dist > rest * lockRatio`): snaps cleanly toward `rest * lockRatio`
   */
  private solveConstraint(
    a: number,
    b: number,
    rest: number,
    softStiffness: number,
    lockRatio = 1.06,
    compressScale = 0.55
  ) {
    const pinA = this.pinned[a];
    const pinB = this.pinned[b];
    if (pinA && pinB) return;

    const dx = this.x[b] - this.x[a];
    const dy = this.y[b] - this.y[a];
    const dz = this.z[b] - this.z[a];
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (dist < 1e-9) return;

    const lockLen = rest * lockRatio;
    // Apply the compliant part up to lock, then remove all excess length.
    const strain = Math.min(dist, lockLen) - rest;
    const stiffness = dist < rest ? softStiffness * compressScale : softStiffness;
    const diff = (strain * stiffness + Math.max(0, dist - lockLen)) / dist;

    if (pinA) {
      this.x[b] -= dx * diff;
      this.y[b] -= dy * diff;
      this.z[b] -= dz * diff;
    } else if (pinB) {
      this.x[a] += dx * diff;
      this.y[a] += dy * diff;
      this.z[a] += dz * diff;
    } else {
      const half = diff * 0.5;
      this.x[a] += dx * half;
      this.y[a] += dy * half;
      this.z[a] += dz * half;
      this.x[b] -= dx * half;
      this.y[b] -= dy * half;
      this.z[b] -= dz * half;
    }
  }

  private computeNormalsOnly() {
    this.normX.fill(0);
    this.normY.fill(0);
    this.normZ.fill(0);

    for (let j = 0; j < CLOTH_NY - 1; j++) {
      for (let i = 0; i < CLOTH_NX - 1; i++) {
        const a = j * CLOTH_NX + i;
        const b = a + 1;
        const c = a + CLOTH_NX;
        const d = c + 1;

        this.accumFaceNormal(a, c, b);
        this.accumFaceNormal(b, c, d);
      }
    }

    for (let idx = 0; idx < this.count; idx++) {
      const nx = this.normX[idx];
      const ny = this.normY[idx];
      const nz = this.normZ[idx];
      const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      this.normX[idx] = nx / len;
      this.normY[idx] = ny / len;
      this.normZ[idx] = nz / len;
    }
  }

  private computeNormalsAndPack() {
    this.computeNormalsOnly();

    // Pack interleaved GPU vertex buffer: pos(3), normal(3), uv(2), stretch(1)
    const out = this.vertexData;
    for (let j = 0; j < CLOTH_NY; j++) {
      const v = j / (CLOTH_NY - 1);
      for (let i = 0; i < CLOTH_NX; i++) {
        const u = i / (CLOTH_NX - 1);
        const idx = j * CLOTH_NX + i;

        // Horizontal knit-course stretch ratio so pulled stitches subtly open between wales
        const left = i > 0 ? idx - 1 : idx;
        const right = i < CLOTH_NX - 1 ? idx + 1 : idx;
        const restSpan = ((i > 0 ? 1 : 0) + (i < CLOTH_NX - 1 ? 1 : 0)) * this.dxRest;
        const curSpan = Math.hypot(
          this.x[right] - this.x[left],
          this.y[right] - this.y[left],
          this.z[right] - this.z[left]
        );
        const stretch = Math.max(0, Math.min(1, (curSpan / restSpan - 1.0) * 4.0));

        const o = idx * VERTEX_STRIDE;
        out[o] = this.x[idx];
        out[o + 1] = this.y[idx];
        out[o + 2] = this.z[idx];
        out[o + 3] = this.normX[idx];
        out[o + 4] = this.normY[idx];
        out[o + 5] = this.normZ[idx];
        out[o + 6] = u;
        out[o + 7] = v;
        out[o + 8] = stretch;
      }
    }
  }

  private accumFaceNormal(a: number, b: number, c: number) {
    const abx = this.x[b] - this.x[a];
    const aby = this.y[b] - this.y[a];
    const abz = this.z[b] - this.z[a];
    const acx = this.x[c] - this.x[a];
    const acy = this.y[c] - this.y[a];
    const acz = this.z[c] - this.z[a];
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    this.normX[a] += nx;
    this.normY[a] += ny;
    this.normZ[a] += nz;
    this.normX[b] += nx;
    this.normY[b] += ny;
    this.normZ[b] += nz;
    this.normX[c] += nx;
    this.normY[c] += ny;
    this.normZ[c] += nz;
  }
}
