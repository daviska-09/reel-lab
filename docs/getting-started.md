# Getting Started

`knit-cloth` has **zero runtime dependencies** and ships as tree-shakeable ESM with full TypeScript declarations across four entrypoints:

| Import path | What you get | Approximate gzipped size |
| --- | --- | --- |
| `knit-cloth` | Full library (`mountKnitCloth`, `KnitCloth`, `createKnitRenderer`, `createKnitPool`, image/video/SVG adapters, `KnitClothElement`) | ~28.5 KB |
| `knit-cloth/element` | Auto-registers the `<knit-cloth>` Custom Element | ~28.5 KB |
| `knit-cloth/renderer` | WebGL1 + Canvas 2D renderer, shaders, projection helpers, and `createKnitPool` | ~19.3 KB |
| `knit-cloth/cloth` | Pure headless 3D PBD cloth physics engine (zero DOM, works in Workers/Bun/Node) | ~7.9 KB |

---

## Building from source

```bash
git clone https://github.com/jackoregankenny/knit-cloth.git
cd knit-cloth
bun install
bun run build
```

Run the interactive drag-and-drop studio locally:

```bash
bun run demo
# opens on http://localhost:4173/
```

---

## Using `<knit-cloth>` in HTML, Astro, Vue, or Svelte

Import `knit-cloth/element` once on the client to register `<knit-cloth>`:

```html
<script type="module">
  import "knit-cloth/element";
</script>

<knit-cloth
  src="/images/emblem.png"
  fabric="knit"
  cols="144"
  pins="rod"
  wind="calm"
  show-pins
  zoomable
></knit-cloth>
```

Set dimensions on `<knit-cloth>` with ordinary CSS:

```css
knit-cloth {
  width: min(90vw, 760px);
  aspect-ratio: 16 / 10;
}
```

### Reactive attributes

Changing attributes updates the live cloth without recreating the WebGL context:

```js
const el = document.querySelector("knit-cloth");
el.setAttribute("fabric", "filet");
el.setAttribute("palette", "redwork");
el.setAttribute("dither", "atkinson");
el.setAttribute("wind", "breeze");
el.gust();
```

### Passing canvases, videos, or animations

Assign non-string sources to the `.source` property:

```js
el.source = myOffscreenCanvas; // HTMLCanvasElement | HTMLImageElement | HTMLVideoElement | ImageData | StitchGrid | AnimatedStitchSource
```

### Reading back the stitches

After `knit-load` fires, `el.stitchGrid` holds the `{ cols, rows, data }` grid currently on the cloth, after resampling, palette quantisation and dithering. Use it to build pattern charts or exports. Animated sources update it in place, so copy `data` if you need a snapshot.

```js
el.addEventListener("knit-load", () => {
  const { cols, rows, data } = el.stitchGrid;
});
```

---

## Using `mountKnitCloth` in TypeScript / React

`mountKnitCloth` binds a `KnitCloth` simulation, a WebGL renderer (or shared `KnitPool`), pointer/touch handlers, `ResizeObserver`, `IntersectionObserver`, and `prefers-reduced-motion` handling to any `<canvas>`.

```tsx
import { useEffect, useRef } from "react";
import { mountKnitCloth, type FabricStyle } from "knit-cloth";

export function Tapestry({ src, fabric = "knit" }: { src: string; fabric?: FabricStyle }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!canvasRef.current) return;
    const ctrl = mountKnitCloth(canvasRef.current, {
      source: src,
      sourceOptions: { cols: 144, palette: "nordic", dither: "atkinson" },
      fabric,
      pins: "rod",
      zoomable: true,
    });
    return () => ctrl.destroy();
  }, [src, fabric]);

  return <canvas ref={canvasRef} style={{ width: "100%", aspectRatio: "16 / 10" }} />;
}
```

---

## Filet Lace & alpha channels

Every stitch in a `StitchGrid` carries an RGBA value where:

- **`R, G, B`** = yarn colour (`0–255`)
- **`A >= 200` (`255`)** = solid / darned *point de toile* stitch
- **`A < 200` (`160`)** = open knotted linen net in `"filet"` mode

When `filetMode: "alpha"` (the default) is used:
1. Transparent PNGs and SVGs automatically turn transparent areas into open knotted net and opaque pixels into darned motifs.
2. Completely opaque images automatically fall back to background luminance detection so switching to `"filet"` still produces an open lace silhouette.
3. You can override this explicitly with `filetMode: "luma-light"`, `"luma-dark"`, or `"none"`, plus `filetThreshold`.
