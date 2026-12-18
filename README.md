<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/images/hero-dark.png">
    <img src="./docs/images/hero-light.png" width="100%" alt="knit-cloth — 3D WebGL cloth physics and procedural knitted wool tapestry studio">
  </picture>
</p>

<p align="center">
  <a href="https://jackoregankenny.github.io/knit-cloth/"><img src="https://img.shields.io/badge/Live_Playground-Try_in_Browser-169B62?style=for-the-badge" alt="Live Playground"></a>
  <a href="https://jackoregankenny.com/toys/knit-cloth/"><img src="https://img.shields.io/badge/Website-Full_Gallery-1c1b17?style=for-the-badge" alt="Website Showcase"></a>
  <a href="https://github.com/jackoregankenny/knit-cloth/blob/main/docs/getting-started.md"><img src="https://img.shields.io/badge/Docs-Read_Guide-982a20?style=for-the-badge" alt="Documentation"></a>
</p>

<p align="center">
  <a href="https://github.com/jackoregankenny/knit-cloth/actions/workflows/ci.yml"><img src="https://github.com/jackoregankenny/knit-cloth/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <img src="https://img.shields.io/badge/physics-7.9%20KB%20gzip-2c5e3b?style=flat-square" alt="Physics 7.9 KB gzip">
  <img src="https://img.shields.io/badge/full%20bundle-28.5%20KB%20gzip-3a5678?style=flat-square" alt="Full bundle 28.5 KB gzip">
  <img src="https://img.shields.io/badge/dependencies-0-1c1b17?style=flat-square" alt="Zero dependencies">
  <img src="https://img.shields.io/badge/solver-~1.0%20ms%2Fframe-8f641c?style=flat-square" alt="1.0 ms per frame">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/licence-MIT-6b675d?style=flat-square" alt="MIT Licence"></a>
</p>

<p align="center">
  <strong><a href="https://jackoregankenny.github.io/knit-cloth/">Live Playground</a></strong> ·
  <a href="https://jackoregankenny.com/toys/knit-cloth/">Website Showcase</a> ·
  <a href="docs/getting-started.md">Getting Started</a> ·
  <a href="docs/api.md">API Reference</a> ·
  <a href="docs/physics-and-shaders.md">Physics &amp; Shaders</a> ·
  <a href="docs/recipes.md">Recipes</a>
</p>

# knit-cloth

**Zero-dependency 3D WebGL cloth physics and procedural textile shaders — plus a drop-in `<knit-cloth>` Web Component.**

Turn any PNG, JPG, SVG, `<canvas>`, `<video>`, or live procedural pattern into an interactive hanging **Stockinette Wool Knit**, **Counted Cross-Stitch on Aida Linen**, **Gobelins Tapestry Weave**, or **Open-Net Filet Lace**. Grab and fold it in 3D, stretch it with two fingers on touchscreens, click brass pins to release corners, drop the whole sheet onto the floor and pick it back up by a corner, or scroll in to 12× macro yarn twist.

[Open the **Live Playground**](https://jackoregankenny.github.io/knit-cloth/) (drop any image to knit it in 3D) or browse the [15-piece **Website Showcase**](https://jackoregankenny.com/toys/knit-cloth/).

---

## Why knit-cloth

- **Zero dependencies, small footprint**: **~7.9 KB gzipped** for the headless PBD physics engine alone (`knit-cloth/cloth`), and **~28.5 KB gzipped** for the full library including all 4 procedural craft shaders, image dithering, multi-touch controller, and `<knit-cloth>` Web Component.
- **~1.0 ms/frame cloth solver**: fixed 120 Hz explicit-velocity PBD substeps, allocation-free `step()`, configurable mesh resolution (`8×8`–`64×48`), anisotropic KES-FB1 / Wang et al. J-curve elasticity, Long-Range Attachment (LRA) tethers, and edge-midpoint spatial-hash self-collision (verified across 239,000+ assertions with 0 self-intersections).
- **True tactile interactions**: up to 4 simultaneous grabs (two-finger stretching opens stockinette loops cleanly up to yarn lock), smooth hyperbolic grab leash (no overstretch jitter or release snap-back), top-layer floor pickup, and 3D gravity direction for tilt/scroll sway.
- **4 procedural WebGL1 craft shaders** (with `webglcontextlost` recovery and Canvas 2D fallback): double-sided purl & cross-stitch back-bars, grazing lambswool sheen, macro flyaway fibres up to 12× zoom, and projected wall cast shadows (including lace-filtered shadows in Filet Lace mode).
- **Single-context gallery pooling**: `createKnitPool()` renders dozens of interactive canvases on a page using **1 WebGL context**.
- **Built-in textile quantisation**: 6 curated palettes (`medieval`, `nordic`, `redwork`, `undyed`, `botanical`, `risograph`), Atkinson & 4×4 Bayer yarn dithering, crisp pixel-art mode (`smoothing: false`), inline `<svg>`, and live `<video>` knitting.

---

## Quick start

### 1. Drop-in `<knit-cloth>` Web Component

Works in plain HTML, Astro, React, Vue, and Svelte:

```html
<script type="module">
  import "knit-cloth/element";
</script>

<knit-cloth
  src="/artwork.png"
  fabric="knit"
  cols="144"
  palette="nordic"
  dither="atkinson"
  pins="rod"
  show-pins
  zoomable
></knit-cloth>
```

### 2. Programmatic API (`mountKnitCloth`)

```ts
import { mountKnitCloth } from "knit-cloth";

const cloth = mountKnitCloth(document.querySelector("canvas")!, {
  source: "/tapestry.png",
  sourceOptions: { cols: 144, palette: "medieval", dither: "atkinson" },
  mesh: { nx: 36, ny: 24 },
  fabric: "knit", // "knit" | "cross" | "weave" | "filet"
  pins: "rod",    // "rod" | "corners" | "frame"
  wind: "breeze", // "calm" | "breeze" | "gale"
  zoomable: true,
});

cloth.setFabric("filet");
cloth.gust();
// Cleanup:
cloth.destroy();
```

### 3. Headless physics only (`knit-cloth/cloth`)

Zero DOM dependencies — drive Three.js, WebGPU, Canvas 2D, or a Web Worker:

```ts
import { KnitCloth } from "knit-cloth/cloth";

const cloth = new KnitCloth(16 / 9, "rod", "breeze", { nx: 32, ny: 20 });
cloth.setFabricStyle("knit");
cloth.step(0.016, 0.016, [
  { id: 1, x: -0.7, y: -0.4, vx: 0, vy: 0, down: true },
  { id: 2, x:  0.7, y: -0.4, vx: 0, vy: 0, down: true },
]);
// Read cloth.x, cloth.y, cloth.z, cloth.vertexData, cloth.indices
```

---

## Four craft shaders

| `fabric` | Procedural shader & finish | Anisotropic physics |
| --- | --- | --- |
| `"knit"` | Stockinette V-stitch wool, 3-ply yarn twist, stretch-reactive loop gaps, purl back-face, scalloped cast-on border | ~3:1 course-vs-wale stretch (~16% horizontal, ~7% vertical), plush rounded folds |
| `"cross"` | Counted cross-stitch X with over/under leg shadow, 6-strand cotton gloss, exposed Aida eyelets, vertical back-bars | Balanced crisp warp/weft (~3% lock), noticeable 45° diagonal bias shear |
| `"weave"` | Gobelins weft-faced tapestry: staggered horizontal wool weft cords over vertical warp ribs, knotted bottom fringe | Rigid vertical linen warp (~2% lock), locked shear, weighty drape |
| `"filet"` | Open knotted linen *réseau* (~80% transparent air), corner knots, darned *point de toile*, lace-filtered wall shadow | Airy knotted linen net, taut grid, quick gentle sway |

<p align="center">
  <img src="./docs/images/filet-lace.png" width="88%" alt="knit-cloth Filet Lace mode showing open knotted linen net, solid crimson darning, and lace-filtered wall shadow">
</p>

---

## Subpath exports & bundle sizes

| Entrypoint | Contents | Minified (gzip) |
| --- | --- | --- |
| `knit-cloth/cloth` | Headless 3D PBD physics engine only (zero DOM) | ~19.4 KB (**~7.9 KB**) |
| `knit-cloth/renderer` | WebGL1 + Canvas 2D renderer, 4 shaders, `createKnitPool` | +36.5 KB (**+11.4 KB**) |
| `knit-cloth/element` | Auto-registers `<knit-cloth>` Custom Element | full bundle (**~28.5 KB**) |
| `knit-cloth` | Full tree-shakeable ESM library + TypeScript declarations | ~80 KB (**~28.5 KB**) |

---

## Documentation

- [**Getting Started**](docs/getting-started.md) — installation, `<knit-cloth>`, React/Astro/Vue usage, and Filet Lace alpha semantics
- [**API Reference**](docs/api.md) — complete options, methods, events, and source helpers
- [**Physics & Shaders**](docs/physics-and-shaders.md) — solver architecture, anisotropic J-curve model, self-collision, and GLSL shader passes
- [**Recipes**](docs/recipes.md) — single-context gallery pooling, Atkinson Fair Isle dithering, live webcam knitting, crisp pixel art, phone tilt gravity, and Three.js integration

---

## Local development

```bash
git clone https://github.com/jackoregankenny/knit-cloth.git
cd knit-cloth
bun install
bun run typecheck
bun test
bun run build
bun run demo   # http://localhost:4173/ (drag & drop any image)
```

---

## Licence

MIT — see [LICENSE](./LICENSE).
