# API Reference

## `mountKnitCloth(canvas, options?)`

High-level controller wiring physics, rendering, pointer/multi-touch interaction, zoom/pan, pin markers, theme detection, and off-screen pausing.

### Options (`MountKnitClothOptions`)

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `source` | `StitchSource` | Default swatch | URL, `<svg>` string, `<img>`, `<canvas>`, `<video>`, `ImageBitmap`, `ImageData`, `StitchGrid`, or `AnimatedStitchSource`. |
| `sourceOptions` | `StitchSourceOptions` | `{}` | Resolution (`cols`, `rows`), `palette`, `dither`, `smoothing`, `filetMode`, `filetThreshold`. |
| `mesh` | `{ nx?: number; ny?: number }` | `{ nx: 32, ny: 20 }` | Physics vertex grid resolution (`8–64` × `8–48`). |
| `fabric` | `"knit" \| "cross" \| "weave" \| "filet"` | `"knit"` | Craft shader and anisotropic physics profile. |
| `pins` | `"rod" \| "corners" \| "frame"` | `"rod"` | Hanging pin preset. |
| `wind` | `"calm" \| "breeze" \| "gale"` | `"calm"` | Ambient aerodynamic wind. |
| `theme` | `"auto" \| "light" \| "dark"` | `"auto"` | Wall shadow and filet cord lighting theme. |
| `shadow` | `boolean` | `true` | Enable projected wall cast shadow pass. |
| `pool` | `KnitPool \| null` | `null` | Optional shared WebGL renderer pool (`createKnitPool()`). |
| `interactive` | `boolean` | `true` | Enable mouse/touch drag, two-finger stretch, and hover brush. |
| `zoomable` | `boolean` | `false` | Enable scroll-wheel zoom (1×–`maxZoom`) and Shift-drag pan. |
| `maxZoom` | `number` | `12` | Upper zoom bound when `zoomable` is `true`. |
| `maxDpr` | `number` | `2` | Device pixel ratio cap for the backing canvas. |
| `minViewHalfW` | `number` | `1.36` | Minimum horizontal world half-width framing margin. |
| `heightMargin` | `number` | `0.78` | Vertical framing margin multiplier on cloth height. |
| `pinContainer` | `HTMLElement \| null` | `null` | Element where clickable brass `.knit-pin-dot` buttons are mounted. |
| `onLoad` | `(grid: StitchGrid) => void` | — | Fires after a source finishes loading and uploading. |
| `onError` | `(error: Error) => void` | — | Fires if a URL fails to load. |
| `onPinToggle` | `(markers: PinMarker[]) => void` | — | Fires when pins change. |
| `onZoomChange` | `(zoom: number) => void` | — | Fires when zoom changes. |
| `onStats` | `(stats: { fps: number; physicsMs: number }) => void` | — | Periodic (~2 Hz) FPS & average physics step telemetry. |

### Returned `KnitClothController`

- `cloth: KnitCloth` — live simulation instance
- `renderer: KnitRenderer | null` — dedicated renderer (`null` when backed by a `KnitPool`)
- `setFabric(style)` / `setPins(preset)` / `unpinAll()` / `setWind(preset)`
- `setGravity(gx, gy, gz?)` — gravity direction in multiples of fabric acceleration (`(0, -1, 0)` restores default)
- `setTheme(theme)` / `setShadow(enabled)` / `setDragMode("tug" | "pan")`
- `setZoom(zoom, anchorClientX?, anchorClientY?)`
- `setSource(source, options?)` — async swap of artwork or live animation
- `gust()` / `reset()` / `pause()` / `play()` / `renderOnce()` / `destroy()`

---

## `KnitCloth` (`knit-cloth/cloth`)

Headless explicit-velocity Position-Based Dynamics solver. Zero DOM dependencies.

```ts
new KnitCloth(
  aspect?: number,            // width / height (default 144 / 84)
  preset?: PinPreset,         // "rod" | "corners" | "frame" (default "rod")
  wind?: WindPreset,          // "calm" | "breeze" | "gale" (default "calm")
  options?: { nx?: number; ny?: number }
)
```

### Key properties

- `nx`, `ny`, `count` (`nx * ny`), `width` (`2.0`), `height` (`2.0 / Math.max(0.5, aspect)`)
- `x`, `y`, `z`, `vx`, `vy`, `vz`, `normX`, `normY`, `normZ` — `Float32Array(count)`
- `rx`, `ry` — rest-pose coordinates
- `pinned` — `Uint8Array(count)` (`1` = pinned, `0` = free)
- `vertexData` — interleaved GPU buffer (`count * 9` floats: `px, py, pz, nx, ny, nz, u, v, stretch`)
- `indices` — `Uint16Array` triangle list (`(nx - 1) * (ny - 1) * 6`)

### Key methods

- `step(timeSec, dtSec, pointer: ClothPointer | readonly ClothPointer[] | null)` — advances fixed 120 Hz substeps and repacks `vertexData`
- `beginGrab(wx, wy, id = 0)` / `endGrab(id?)` — up to 4 simultaneous grabs
- `setGrabBounds(bounds: GrabBounds | null)` — prevents dragging vertices outside a viewport
- `setFabricStyle(style)` / `getFabricStyle()`
- `setPinPreset(preset)` / `setPinSlots(slots)` / `setPinned(vertexIndex, pinned)` / `togglePinNear(wx, wy, hitRadius?)` / `unpinAll()` / `getPinMarkers()`
- `setWindPreset(wind)` / `triggerGust()`
- `setGravityDirection(gx, gy, gz = 0)`
- `impulse(u, v, dz, radius?)` — subtle local Z wave
- `reset(preset?)` — re-settles cleanly into calm gravity equilibrium

---

## `createKnitRenderer` & `createKnitPool` (`knit-cloth/renderer`)

```ts
const renderer = createKnitRenderer(canvas, cols?, rows?);
renderer.resize(widthPx, heightPx);
renderer.setGridSize(cols, rows);
renderer.uploadPattern(rgbaUint8Array);
renderer.render({
  cloth,
  dark: true,
  lightX: 0,
  lightY: 0,
  zoom: 1,
  panX: 0,
  panY: 0,
  fabric: "knit",
  viewHalfW: 1.36,
  shadow: true,
});
renderer.destroy();
```

`createKnitPool()` creates one offscreen WebGL renderer and exposes `renderToCanvas(targetCanvas, cols, rows, pattern, params)` plus `destroy()`.

Projection helpers:
- `screenUVToWorld(sx, sy, canvasAspect, zoom?, panX?, panY?, clothHeight?, viewHalfW?)`
- `worldToScreenUV(wx, wy, canvasAspect, zoom?, panX?, panY?, clothHeight?, viewHalfW?)`

---

## Source adapters (`knit-cloth`)

- `YARN_PALETTES` — `{ medieval, nordic, redwork, undyed, botanical, risograph }`
- `imageToStitchGrid(input, options?)` — converts `<img>`, `<canvas>`, `<video>`, `OffscreenCanvas`, `ImageBitmap`, or `ImageData`
- `resampleImageData(src, srcW, srcH, cols, rows, options?)` — pure-JS box-filter or nearest-neighbour (`smoothing: false`) resampler
- `processStitchRGBA(rgba, options?)` — in-place filet alpha tagging, palette quantisation, and Atkinson / Bayer 4×4 dithering
- `svgToStitchGrid(svgMarkup, options?)` — async inline SVG rasteriser
- `videoToAnimatedSource(video, options?)` — wraps a playing `<video>` as a live `AnimatedStitchSource`
- `loadStitchSource(source, options?)` — unified async loader for URLs, inline SVGs, and media inputs
- `createDefaultSwatch(cols?, rows?)` — built-in Nordic diamond wool swatch
