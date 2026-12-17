# knit-cloth

Zero-dependency 3D WebGL cloth physics & procedural textile shader library — plus a drop-in `<knit-cloth>` Web Component.

Turn any image, canvas, pixel grid, or live animation into an interactive hanging **Stockinette Wool Knit**, **Cross-Stitch on Aida Linen**, **Gobelins Tapestry Weave**, or **Open-Net Filet Lace** you can grab, fold, unpin, and zoom to 12× macro yarn detail.

**Live showcase:** [jackoregankenny.com/demo/knit](https://jackoregankenny.com/demo/knit/)

- **Zero dependencies** — ~25 KB gzipped total (~6 KB gzipped for headless physics alone)
- **Explicit-velocity PBD cloth physics** — fixed 120 Hz substeps, anisotropic KES-FB1 / Wang et al. J-curve stretch, Long-Range Attachment (LRA) tethers, edge-sample spatial-hash self-collision, and interactive pin toggling
- **4 procedural WebGL craft shaders** (with automatic Canvas 2D fallback) — double-sided purl/back-bars, 3-ply spun yarn twist up to 12× zoom, and projected wall cast shadows (including lace-filtered light through Filet Lace)
- **Drop-in `<knit-cloth>` Custom Element** — works in plain HTML, Astro, React, Vue, and Svelte

---

## Install

Clone and build locally (zero runtime dependencies; requires [Bun](https://bun.sh) for building):

```bash
git clone https://github.com/jackoregankenny/knit-cloth.git
cd knit-cloth
bun install
bun run build
```

Or run the interactive drag-and-drop demo immediately:

```bash
bun run demo
```

---

## Quick start

### 1. Drop-in `<knit-cloth>` Web Component

```html
<script type="module">
  import "knit-cloth/element";
</script>

<knit-cloth
  src="/artwork.png"
  fabric="knit"
  cols="144"
  pins="rod"
  wind="calm"
  show-pins
  zoomable
></knit-cloth>
```

You can also assign an `HTMLCanvasElement`, `HTMLImageElement`, `ImageData`, `StitchGrid`, or animated callback directly via JS:

```js
const el = document.querySelector("knit-cloth");
el.source = myCanvas;
el.gust();
```

### 2. Programmatic API (`mountKnitCloth`)

```ts
import { mountKnitCloth } from "knit-cloth";

const cloth = mountKnitCloth(document.querySelector("canvas")!, {
  source: "/tapestry.png",
  sourceOptions: { cols: 144, filetMode: "alpha" },
  fabric: "knit", // "knit" | "cross" | "weave" | "filet"
  pins: "rod",    // "rod" | "corners" | "frame"
  wind: "breeze", // "calm" | "breeze" | "gale"
  zoomable: true,
});

cloth.setFabric("filet");
cloth.gust();
// Later:
cloth.destroy();
```

### 3. Live animated stitch patterns

```ts
import { mountKnitCloth } from "knit-cloth";

mountKnitCloth(canvas, {
  fabric: "weave",
  source: {
    cols: 120,
    rows: 72,
    cycleSeconds: 10,
    fps: 24,
    render(phase, { cols, rows, data }) {
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const i = (y * cols + x) * 4;
          const wave = Math.sin(x * 0.12 + phase * Math.PI * 2) > 0;
          data[i] = wave ? 156 : 236;
          data[i + 1] = wave ? 42 : 226;
          data[i + 2] = wave ? 34 : 208;
          data[i + 3] = wave ? 255 : 160; // 255 = solid/darned, 160 = open filet net
        }
      }
    },
  },
});
```

### 4. Headless physics only (`knit-cloth/cloth`)

```ts
import { KnitCloth } from "knit-cloth/cloth";

const cloth = new KnitCloth(16 / 9, "rod", "breeze");
cloth.setFabricStyle("knit");
cloth.step(0.016, 0.016, null);
// Read cloth.x, cloth.y, cloth.z, cloth.vertexData, cloth.indices
```

---

## Fabric craft modes

| `fabric` | Craft & shader | Anisotropic physics |
| --- | --- | --- |
| `"knit"` | Stockinette V-stitch wool, 3-ply yarn twist, purl back-face | ~3:1 course-vs-wale stretch (~16% horizontal, ~7% vertical), plush rounded folds |
| `"cross"` | Counted cross-stitch on starched Aida linen, vertical back-bars | Crisp balanced warp/weft (~3% lock), noticeable 45° bias shear |
| `"weave"` | Gobelins weft-faced wool tapestry with bottom fringe | Rigid vertical linen warp (~2% lock), heavily locked shear, weighty drape |
| `"filet"` | Open knotted linen mesh, corner knots, darned *point de toile*, filtered wall shadow | Light airy linen net, taut grid, quick gentle sway |

---

## `<knit-cloth>` attributes & events

| Attribute | Values | Default |
| --- | --- | --- |
| `src` | Image URL | Built-in wool swatch |
| `fabric` | `"knit"` \| `"cross"` \| `"weave"` \| `"filet"` | `"knit"` |
| `pins` | `"rod"` \| `"corners"` \| `"frame"` | `"rod"` |
| `wind` | `"calm"` \| `"breeze"` \| `"gale"` | `"calm"` |
| `theme` | `"auto"` \| `"light"` \| `"dark"` | `"auto"` |
| `cols` / `rows` | Positive integer stitch dimensions | Auto from image aspect |
| `interactive` | Boolean (`"false"` disables pointer drag/hover) | `true` |
| `show-pins` | Boolean (renders clickable brass pin rings) | `false` |
| `zoomable` | Boolean (scroll wheel 1×–12× macro zoom + Shift-drag pan) | `false` |
| `filet-mode` | `"alpha"` \| `"luma-light"` \| `"luma-dark"` \| `"none"` | `"alpha"` |
| `filet-threshold` | `0`–`255` cutoff for open net vs darned stitch | Mode-dependent |

Events: `knit-load`, `knit-error`, `knit-pin-toggle`, `knit-zoom`.

---

## Subpath exports

- `knit-cloth` — Full library (`mountKnitCloth`, `KnitCloth`, `createKnitRenderer`, `imageToStitchGrid`, `KnitClothElement`, `defineKnitClothElement`)
- `knit-cloth/cloth` — Headless 3D PBD physics engine only (zero DOM)
- `knit-cloth/renderer` — WebGL1 + Canvas 2D renderer & projection helpers
- `knit-cloth/element` — Auto-registers `<knit-cloth>`

---

## Development

```bash
bun install
bun run typecheck
bun test
bun run build
bun run demo   # http://localhost:4173/ (supports drag-and-drop images)
```

---

## Licence

MIT — see [LICENSE](./LICENSE).
