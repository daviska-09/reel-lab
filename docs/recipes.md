# Recipes

## 1. Multi-cloth gallery with 1 WebGL context (`createKnitPool`)

Browsers cap simultaneous WebGL contexts per tab (often 8–16). Share one offscreen WebGL context across any number of gallery cards:

```ts
import { createKnitPool, mountKnitCloth } from "knit-cloth";

const pool = createKnitPool();
const cards = Array.from(document.querySelectorAll<HTMLCanvasElement>("[data-tapestry]")).map(
  (canvas) =>
    mountKnitCloth(canvas, {
      source: canvas.dataset.tapestry!,
      fabric: "knit",
      pool,
      maxDpr: 1.5,
    })
);

// On unmount:
cards.forEach((c) => c.destroy());
pool.destroy();
```

---

## 2. Turn any photo into Fair Isle knit with Atkinson dithering

```html
<knit-cloth
  src="/portrait.jpg"
  cols="132"
  fabric="knit"
  palette="nordic"
  dither="atkinson"
  show-pins
  zoomable
></knit-cloth>
```

Or in TypeScript with a custom yarn palette:

```ts
mountKnitCloth(canvas, {
  source: "/portrait.jpg",
  sourceOptions: {
    cols: 128,
    palette: [
      [20, 26, 36],
      [168, 46, 34],
      [216, 174, 86],
      [242, 234, 218],
    ],
    dither: "atkinson", // or "ordered" for 4×4 Bayer crosshatch
  },
});
```

---

## 3. Knit a live webcam or `<video>` stream in real time

```ts
import { mountKnitCloth } from "knit-cloth";

const video = document.createElement("video");
video.srcObject = await navigator.mediaDevices.getUserMedia({ video: true });
video.muted = true;
await video.play();

mountKnitCloth(canvas, {
  source: video,
  sourceOptions: {
    cols: 104,
    palette: "medieval",
    dither: "ordered",
  },
  fabric: "knit",
  pins: "rod",
});
```

---

## 4. Crisp pixel-art sprites & logos (`smoothing: false`)

Prevent blurry downsampling on small pixel art or crisp icons:

```html
<knit-cloth
  src="/sprite-64x64.png"
  cols="64"
  rows="64"
  smoothing="false"
  fabric="cross"
  show-pins
></knit-cloth>
```

---

## 5. Phone tilt / scroll-momentum gravity sway

```ts
const ctrl = mountKnitCloth(canvas, { source: "/banner.png", fabric: "weave" });

// Tilt with device orientation:
window.addEventListener("deviceorientation", (e) => {
  const gx = Math.max(-0.7, Math.min(0.7, (e.gamma ?? 0) / 45));
  const gz = Math.max(-0.5, Math.min(0.5, ((e.beta ?? 45) - 45) / 60));
  ctrl.setGravity(gx, -1, gz);
});
```

---

## 6. Headless physics inside Three.js or WebGPU

Import only `knit-cloth/cloth` (~7.9 KB gzipped, zero DOM):

```ts
import { KnitCloth, VERTEX_STRIDE } from "knit-cloth/cloth";

const cloth = new KnitCloth(16 / 9, "corners", "breeze", { nx: 40, ny: 24 });

function animate(timeSec: number, dtSec: number) {
  cloth.step(timeSec, dtSec, null);
  // Copy cloth.x / cloth.y / cloth.z and cloth.normX / normY / normZ into your BufferGeometry,
  // or bind cloth.vertexData directly (9 floats/vertex: px,py,pz, nx,ny,nz, u,v, stretch)
}
```
