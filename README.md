# knit-cloth

Zero-dependency 3D WebGL cloth physics & procedural textile shader library, with a drop-in `<knit-cloth>` Web Component.

Turn any image, SVG, `<canvas>`, `<video>`, pixel grid, or live animation into an interactive hanging **Stockinette Wool Knit**, **Cross-Stitch on Aida Linen**, **Gobelins Tapestry Weave**, or **Open-Net Filet Lace** you can grab, stretch with two hands, fold, drop to the floor and pick back up, unpin, and zoom to 12× macro yarn detail.

- **Interactive playground:** [jackoregankenny.github.io/knit-cloth](https://jackoregankenny.github.io/knit-cloth/) (drag & drop any image)
- **Full tapestry gallery:** [jackoregankenny.com/demo/knit](https://jackoregankenny.com/demo/knit/)

### Highlights

- **Zero dependencies** — ~7.9 KB gzipped for headless physics alone, ~28.5 KB gzipped for the entire library, 4 craft shaders, image dithering, and Web Component
- **Explicit-velocity PBD cloth engine (~1.0 ms/frame at 32×20)** — fixed 120 Hz substeps, allocation-free `step()`, configurable mesh resolution (`8×8`–`64×48`), anisotropic KES-FB1 / Wang et al. J-curve stretch, Long-Range Attachment (LRA) tethers, edge-sample spatial-hash self-collision, up to 4 simultaneous grabs (two-finger stretching), floor drop & top-layer pickup, and 3D gravity tilt
- **4 procedural WebGL craft shaders** (with WebGL context-loss recovery & Canvas 2D fallback) — double-sided purl/back-bars, grazing lambswool sheen, stretch-reactive knit loop opening, 3-ply yarn twist up to 12× zoom, and projected wall cast shadows (including lace-filtered light through Filet Lace)
- **Single-context gallery pooling (`createKnitPool`)** — render dozens of interactive cloths on one page while using only 1 WebGL context
- **Built-in textile quantisation** — 6 curated yarn palettes (`medieval`, `nordic`, `redwork`, `undyed`, `botanical`, `risograph`), Atkinson & 4×4 Bayer dithering, crisp pixel-art mode, inline SVG, and live `<video>` knitting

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
  wind="calm"
  show-pins
  zoomable
></knit-cloth>
```

Assign canvases, videos, `ImageData`, or animated sources directly from JavaScript:

```js
const el = document.querySelector("knit-cloth");
el.source = myCanvas; // or HTMLVideoElement / ImageData / AnimatedStitchSource
el.gust();
el.unpinAll();        // drop onto the floor, then grab a corner to lift it back up
el.setGravity(0.3, -0.95, 0.15);
```

### 2. Programmatic API (`mountKnitCloth`)

```ts
import { mountKnitCloth } from "knit-cloth";

const cloth = mountKnitCloth(document.querySelector("canvas")!, {
  source: "/tapestry.png",
  sourceOptions: {
    cols: 144,
    palette: "medieval",
    dither: "atkinson",
    filetMode: "alpha",
  },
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

### 3. Shared WebGL pool for multi-card pages (`createKnitPool`)

Browsers cap active WebGL contexts per page (typically 8–16). Pass one `createKnitPool()` to many `mountKnitCloth` instances to share a single offscreen WebGL context across an entire gallery:

```ts
import { createKnitPool, mountKnitCloth } from "knit-cloth";

const pool = createKnitPool();
const controllers = canvases.map((canvas, i) =>
  mountKnitCloth(canvas, { source: urls[i], pool })
);
```

### 4. Live animated patterns & `<video>`

```ts
import { mountKnitCloth } from "knit-cloth";

// Live procedural weave
mountKnitCloth(canvas, {
  fabric: "weave",
  source: {
    cols: 120,
    rows: 72,
    cycleSeconds: 8,
    fps: 24,
    render(phase, { cols, rows, data }) {
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const i = (y * cols + x) * 4;
          const on = Math.sin(x * 0.12 + phase * Math.PI * 2) > 0;
          data[i] = on ? 156 : 236;
          data[i + 1] = on ? 42 : 226;
          data[i + 2] = on ? 34 : 208;
          data[i + 3] = on ? 255 : 160; // 255 = solid/darned, 160 = open filet net
        }
      }
    },
  },
});

// Or knit a playing <video> / webcam stream in real time:
mountKnitCloth(canvas, {
  source: videoElement,
  sourceOptions: { cols: 112, palette: "nordic", dither: "ordered" },
});
```

### 5. Headless physics only (`knit-cloth/cloth`)

Zero DOM dependencies — usable with Three.js, WebGPU, Canvas 2D, or inside a Web Worker:

```ts
import { KnitCloth } from "knit-cloth/cloth";

const cloth = new KnitCloth(16 / 9, "rod", "breeze", { nx: 32, ny: 20 });
cloth.setFabricStyle("knit");
cloth.setGravityDirection(0.2, -0.96, 0.1);
cloth.step(0.016, 0.016, [
  { id: 1, x: -0.7, y: -0.4, vx: 0, vy: 0, down: true },
  { id: 2, x:  0.7, y: -0.4, vx: 0, vy: 0, down: true },
]);
// Read cloth.x, cloth.y, cloth.z, cloth.vertexData, cloth.indices
```

---

## Fabric craft modes

| `fabric` | Craft & procedural shader | Anisotropic physics |
| --- | --- | --- |
| `"knit"` | Stockinette V-stitch wool, 3-ply twist, stretch-reactive loop gaps, purl back-face | ~3:1 course-vs-wale stretch (~16% horizontal, ~7% vertical), plush rounded folds |
| `"cross"` | Counted cross-stitch on starched Aida linen, vertical back-bars, silky floss highlight | Crisp balanced warp/weft (~3% lock), noticeable 45° bias shear |
| `"weave"` | Gobelins weft-faced wool tapestry with knotted bottom warp fringe | Rigid vertical linen warp (~2% lock), heavily locked shear, weighty drape |
| `"filet"` | Open knotted linen mesh (~80% open air), corner knots, darned *point de toile*, filtered wall shadow | Light airy linen net, taut grid, quick gentle sway |

---

## `<knit-cloth>` attributes & events

| Attribute | Values | Default |
| --- | --- | --- |
| `src` | Image URL or inline `<svg>` | Built-in wool swatch |
| `fabric` | `"knit"` \| `"cross"` \| `"weave"` \| `"filet"` | `"knit"` |
| `pins` | `"rod"` \| `"corners"` \| `"frame"` | `"rod"` |
| `wind` | `"calm"` \| `"breeze"` \| `"gale"` | `"calm"` |
| `theme` | `"auto"` \| `"light"` \| `"dark"` | `"auto"` |
| `shadow` | `"true"` \| `"false"` | `"true"` |
| `cols` / `rows` | Positive integer stitch dimensions | Auto from image aspect |
| `nx` / `ny` | Physics grid resolution (`8`–`64` × `8`–`48`) | `32` × `20` |
| `palette` | `"medieval"` \| `"nordic"` \| `"redwork"` \| `"undyed"` \| `"botanical"` \| `"risograph"` | Original colours |
| `dither` | `"none"` \| `"ordered"` \| `"atkinson"` | `"none"` |
| `smoothing` | `"true"` \| `"false"` (`false` for crisp pixel art) | `"true"` |
| `interactive` | `"true"` \| `"false"` | `"true"` |
| `show-pins` | Boolean (renders clickable brass pin rings) | `false` |
| `zoomable` | Boolean (scroll wheel 1×–12× macro zoom + Shift-drag pan) | `false` |
| `filet-mode` | `"alpha"` \| `"luma-light"` \| `"luma-dark"` \| `"none"` | `"alpha"` |
| `filet-threshold` | `0`–`255` cutoff for open net vs darned stitch | Mode-dependent |

Events: `knit-load`, `knit-error`, `knit-pin-toggle`, `knit-zoom`.

---

## Subpath exports & bundle sizes

| Entrypoint | Contents | Minified (gzip) |
| --- | --- | --- |
| `knit-cloth/cloth` | Headless 3D PBD physics engine only (zero DOM) | ~19.4 KB (**~7.9 KB**) |
| `knit-cloth/renderer` | WebGL1 + Canvas 2D renderer, 4 shaders, `createKnitPool` | +36.5 KB (**+11.4 KB**) |
| `knit-cloth/element` | Auto-registers `<knit-cloth>` | full bundle (**~28.5 KB**) |
| `knit-cloth` | Full tree-shakeable ESM library + TypeScript declarations | ~80 KB (**~28.5 KB**) |

---

## Local development & demo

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
