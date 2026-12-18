# Physics & Shader Architecture

`knit-cloth` pairs a fixed-timestep explicit-velocity Position-Based Dynamics (PBD) solver with two-pass procedural WebGL1 fragment shaders. Every frame path in `KnitCloth.step()` is allocation-free and averages **~0.95–1.0 ms/frame** on a `32 × 20` mesh (`640` vertices, `1,178` triangles).

---

## 1. Explicit-velocity PBD solver (`src/cloth.ts`)

### Fixed-timestep stability
- Simulation advances in fixed **`1/120 s`** substeps (`MAX_SUBSTEPS = 3`), keeping behaviour deterministic across 60 Hz, 120 Hz, and 240 Hz displays.
- Velocities are reconstructed **once** at the end of each substep from net displacement `(x - stepStartX) / dt` rather than implicit Verlet position differencing, eliminating phantom energy injection during contacts or grabs.
- When peak velocity stays below `0.008` u/s for `30` consecutive substeps with no forcing, the sheet sleeps cleanly with zero residual jitter.

### Anisotropic J-curve fabric mechanics
Material profiles in `FABRIC_PHYSICS` are grounded in Kawabata Evaluation System (KES-FB1) measurements and Wang, O'Brien & Ramamoorthi (SIGGRAPH 2011):

- **Piecewise J-curve tension**: compliant in the yarn-crimp / loop-rotation toe region up to `courseLock` / `waleLock`, then stiff yarn jamming beyond lock.
- **Asymmetric compression**: `compressScale < 1` allows cloth to buckle smoothly into rounded sculptural folds rather than resisting compression like sheet metal.
- **Direction-specific anisotropy**:
  - `knit`: ~3:1 horizontal course vs vertical wale give (`courseLock = 1.16`, `waleLock = 1.07`)
  - `cross`: balanced starched Aida linen (`1.03 / 1.03`) with softer 45° diagonal bias shear
  - `weave`: rigid vertical Gobelins warp (`waleLock = 1.02`), locked shear, heavy areal weight
  - `filet`: airy knotted linen net (`gravity = -3.6`, low drag, taut grid)
- **Anisotropic Long-Range Attachments (LRA)**: tethers free vertices to active pins so a single-pin corner hang never turns into elastic rubber-band sag, while preserving natural horizontal knit stretch.
- **Curvature bending & twist resistance**: 3-point bending across horizontal/vertical spans plus quad twist damping prevent accordion kinks without stiffening broad folds.

### Self-collision & floor pickup
- **Instance-scaled thickness**: `selfThickness = Math.min(0.030, min(dxRest, dyRest) * 0.42)` prevents high-aspect ribbons (e.g. a `5:1` frieze) from self-repelling flat meshes.
- **Edge-midpoint spatial hash**: a flat 4,096-bucket spatial hash (`Int32Array` linked lists, zero GC) tests both vertices and triangle edge midpoints against nearby quads, using rest-space distance exclusion so adjacent patches never fight while distant folded layers separate cleanly.
- **Jacobi accumulation**: collision impulses are averaged per vertex with magnitude caps so violent whips cannot form crumpled singularities.
- **Top-layer floor pickup**: when all pins are released, a gradual floor plane catches the falling sheet into natural folds; grabbing a fallen heap selects the topmost visible layer under the pointer and keeps the grip local in material space so you can lift one corner cleanly without snagging layers underneath.

### Multi-grab hyperbolic leash
Up to **4 simultaneous grabs** (multi-touch) each track a Gaussian vertex patch and apply a smooth hyperbolic saturation leash (`maxLeash * tanh(dist / maxLeash)`) relative to the grabbed patch centroid. Slack cloth tracks 1:1; pulling past pin reach saturates smoothly into taut resistance instead of oscillating against constraints or snapping back on release.

---

## 2. Two-pass procedural WebGL renderer (`src/renderer.ts`)

1. **Pass 1 — Projected 3D wall cast shadow**: projects each cloth vertex onto `wallZ = -0.24` along the studio key light direction with lift-dependent edge feathering. In `"filet"` mode, the shadow shader samples `uPattern.a` so light filters right through the open knotted net while solid darned motifs cast crisp shadows.
2. **Pass 2 — Depth-buffered procedural craft surface**:
   - **Stockinette Knit (`uFabric = 0`)**: 2-tap vertical anti-aliasing over overlapping interlocking V-loops (front) and purl bumps (back face), 3-ply spun yarn twist normal perturbation at macro zoom, stretch-reactive loop gaps driven by `aStretch`, grazing lambswool sheen, and wispy flyaway wool fibres at 6×–12× magnification.
   - **Cross-Stitch (`uFabric = 1`)**: overlapping under-leg (`\`) and plump over-leg (`/`), 6-strand cotton embroidery floss grooves, cast shadow at the leg crossing, exposed oatmeal Aida basket-weave + corner needle eyelets, and tidy vertical back-bars on the reverse side.
   - **Gobelins Weave (`uFabric = 2`)**: 2 brick-staggered interlocking horizontal wool weft cords per stitch arching over vertical linen warp ribs, plus knotted bottom warp fringe.
   - **1913 Filet Lace (`uFabric = 3`)**: delicate knotted square linen *réseau* (~80% open air with `discard` for true depth-buffered transparency), corner knots, and densely woven *point de toile* darning where `uPattern.a >= 0.85`.
