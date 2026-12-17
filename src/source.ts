// Converts images, URLs, SVGs, videos, canvases, ImageData or raw RGBA buffers into a
// stitch grid ready for WebGL yarn rendering (RGB = yarn colour, A = 255 solid | 160 open filet net).

export interface StitchGrid {
  readonly cols: number;
  readonly rows: number;
  /** Tightly packed RGBA bytes (`cols * rows * 4`). Alpha 255 = solid/darned, 160 = open filet net. */
  readonly data: Uint8Array;
}

export type RGB = readonly [number, number, number];
export type YarnPalette = ReadonlyArray<RGB>;
export type YarnPaletteName = keyof typeof YARN_PALETTES;
export type DitherMode = "none" | "ordered" | "atkinson";
export type FiletAlphaMode = "alpha" | "luma-light" | "luma-dark" | "none";

/** Curated historical & printmaking wool/linen yarn palettes. */
export const YARN_PALETTES = {
  /** Late-medieval millefleurs dye bath: madder, woad indigo, weld gold, moss, walnut & raw fleece */
  medieval: [
    [22, 31, 24],
    [40, 58, 78],
    [148, 42, 32],
    [194, 152, 68],
    [66, 98, 56],
    [104, 72, 46],
    [172, 118, 84],
    [234, 224, 202],
  ] as YarnPalette,
  /** Fair Isle / Nordic coastal sweater wool: deep fjord navy, rust, heather, lichen & cream */
  nordic: [
    [24, 34, 48],
    [54, 78, 104],
    [164, 62, 44],
    [206, 156, 86],
    [118, 128, 108],
    [240, 232, 214],
  ] as YarnPalette,
  /** Early-20th-century Parisian redwork: madder ruby & unbleached ecru linen */
  redwork: [
    [124, 18, 21],
    [244, 237, 224],
  ] as YarnPalette,
  /** Undyed raw sheep wool: dark Jacob fleece, grey Shetland & natural Aran cream */
  undyed: [
    [34, 31, 28],
    [112, 106, 96],
    [186, 178, 162],
    [238, 231, 216],
  ] as YarnPalette,
  /** Botanical embroidery floss on warm linen */
  botanical: [
    [28, 44, 34],
    [62, 98, 66],
    [134, 158, 92],
    [188, 92, 74],
    [224, 184, 92],
    [98, 124, 148],
    [242, 235, 220],
  ] as YarnPalette,
  /** Vibrant modern risograph ink palette */
  risograph: [
    [24, 24, 30],
    [34, 86, 186],
    [226, 72, 62],
    [240, 196, 56],
    [46, 152, 114],
    [246, 240, 228],
  ] as YarnPalette,
} as const;

export interface StitchSourceOptions {
  /** Target stitch columns (defaults to min(160, source width)). */
  cols?: number;
  /** Target stitch rows (defaults to preserving the source aspect ratio). */
  rows?: number;
  /**
   * How stitch alpha is tagged for `filet` lace mode:
   * - `"alpha"` (default): transparent pixels become open knotted net (`160`), opaque pixels become darned (`255`). If the image is completely opaque, auto-detects light vs dark ground luminance.
   * - `"luma-light"`: light pixels become open net, darker motifs become darned lace.
   * - `"luma-dark"`: dark pixels become open net, bright motifs become darned lace.
   * - `"none"`: preserve incoming alpha bytes (`< 200` -> `160`, else `255`).
   */
  filetMode?: FiletAlphaMode;
  /** Cutoff in [0..255] used by `filetMode`. */
  filetThreshold?: number;
  /** Optional yarn palette (named preset or custom `[r, g, b]` array) to quantise stitches. */
  palette?: YarnPalette | YarnPaletteName | null;
  /** Yarn dithering when `palette` is supplied (`"atkinson"`, `"ordered"`, `"none"`, or `true` for `"atkinson"`). */
  dither?: DitherMode | boolean;
  /** Smooth downsampling (`true`, default for photos) or crisp nearest-neighbour (`false`, ideal for pixel art). */
  smoothing?: boolean;
  /** Cross-origin attribute when loading an image URL (default `"anonymous"`). */
  crossOrigin?: string | null;
}

export type StitchImageInput =
  | HTMLImageElement
  | HTMLCanvasElement
  | HTMLVideoElement
  | OffscreenCanvas
  | ImageBitmap
  | ImageData;

/** A live animation callback writing RGBA bytes into `grid.data` for each frame. */
export type StitchFrameCallback = (phase: number, grid: StitchGrid) => void;

export interface AnimatedStitchSource {
  cols: number;
  rows: number;
  /** Full animation loop duration in seconds (default 8). */
  cycleSeconds?: number;
  /** Frame update rate in Hz (default 24). */
  fps?: number;
  render: StitchFrameCallback;
}

export type StitchSource = string | StitchImageInput | StitchGrid | AnimatedStitchSource;

// 4×4 Bayer ordered dithering matrix normalised to [-0.5, 0.5]
const BAYER4 = [
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5,
].map((v) => (v + 0.5) / 16 - 0.5);

export function resolvePalette(
  palette?: YarnPalette | YarnPaletteName | null
): YarnPalette | null {
  if (!palette) return null;
  if (typeof palette === "string") {
    return YARN_PALETTES[palette] ?? null;
  }
  return palette.length > 0 ? palette : null;
}

export function isStitchGrid(source: unknown): source is StitchGrid {
  return (
    typeof source === "object" &&
    source !== null &&
    "cols" in source &&
    "rows" in source &&
    "data" in source &&
    (source as StitchGrid).data instanceof Uint8Array
  );
}

export function isAnimatedStitchSource(source: unknown): source is AnimatedStitchSource {
  return (
    typeof source === "object" &&
    source !== null &&
    "cols" in source &&
    "rows" in source &&
    "render" in source &&
    typeof (source as AnimatedStitchSource).render === "function"
  );
}

export function isVideoInput(source: unknown): source is HTMLVideoElement {
  return typeof HTMLVideoElement !== "undefined" && source instanceof HTMLVideoElement;
}

function nearestPaletteColor(r: number, g: number, b: number, palette: YarnPalette): RGB {
  let bestDist = Infinity;
  let best = palette[0];
  for (let p = 0; p < palette.length; p++) {
    const c = palette[p];
    const dr = r - c[0];
    const dg = g - c[1];
    const db = b - c[2];
    const d = dr * dr * 0.30 + dg * dg * 0.59 + db * db * 0.11;
    if (d < bestDist) {
      bestDist = d;
      best = c;
    }
  }
  return best;
}

/**
 * Tag RGBA bytes in-place with knit-cloth filet alpha semantics (`255` = solid/darned, `160` = open net),
 * optional yarn palette quantisation, and optional Atkinson / Bayer 4×4 yarn dithering.
 */
export function processStitchRGBA(
  rgba: Uint8Array,
  options: Pick<StitchSourceOptions, "filetMode" | "filetThreshold" | "palette" | "dither"> & {
    cols?: number;
    rows?: number;
  } = {}
): Uint8Array {
  const mode: FiletAlphaMode = options.filetMode ?? "alpha";
  const palette = resolvePalette(options.palette);
  const ditherMode: DitherMode =
    options.dither === true
      ? "atkinson"
      : options.dither === false || !options.dither
        ? "none"
        : options.dither;

  let effectiveMode: FiletAlphaMode = mode;
  if (mode === "alpha") {
    let hasTransparency = false;
    let lumaSum = 0;
    let lumaCount = 0;
    const pixelCount = rgba.length >> 2;
    const stride = Math.max(1, Math.floor(pixelCount / 256));
    for (let p = 0; p < pixelCount; p++) {
      const i = p * 4;
      if (rgba[i + 3] < 245) {
        hasTransparency = true;
        break;
      }
      if (p % stride === 0) {
        lumaSum += 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
        lumaCount++;
      }
    }
    if (!hasTransparency) {
      const avgLuma = lumaCount > 0 ? lumaSum / lumaCount : 128;
      effectiveMode = avgLuma >= 135 ? "luma-light" : "luma-dark";
    }
  }

  const threshold =
    options.filetThreshold ??
    (effectiveMode === "alpha" ? 140 : effectiveMode === "luma-light" ? 195 : 70);

  const cols = options.cols ?? 0;
  const rows = options.rows ?? 0;
  const can2D = cols > 0 && rows > 0 && cols * rows * 4 === rgba.length;

  // Optional Atkinson error-diffusion buffer for photographic yarn dithering
  let errR: Float32Array | null = null;
  let errG: Float32Array | null = null;
  let errB: Float32Array | null = null;
  if (palette && ditherMode === "atkinson" && can2D) {
    errR = new Float32Array(cols * rows);
    errG = new Float32Array(cols * rows);
    errB = new Float32Array(cols * rows);
  }

  const pixelCount = rgba.length >> 2;
  for (let p = 0; p < pixelCount; p++) {
    const i = p * 4;
    let r = rgba[i];
    let g = rgba[i + 1];
    let b = rgba[i + 2];
    const a = rgba[i + 3];

    let solid = true;
    if (effectiveMode === "alpha") {
      solid = a >= threshold;
    } else if (effectiveMode === "luma-light") {
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      solid = a >= 128 && luma < threshold;
    } else if (effectiveMode === "luma-dark") {
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      solid = a >= 128 && luma > threshold;
    } else {
      solid = a >= 200;
    }

    if (a < 20) {
      rgba[i] = 236;
      rgba[i + 1] = 228;
      rgba[i + 2] = 212;
      rgba[i + 3] = 160;
      continue;
    }

    if (palette) {
      let qr = r;
      let qg = g;
      let qb = b;
      if (ditherMode === "ordered" && can2D) {
        const x = p % cols;
        const y = (p / cols) | 0;
        const bias = BAYER4[((y & 3) << 2) | (x & 3)] * 54;
        qr = Math.max(0, Math.min(255, r + bias));
        qg = Math.max(0, Math.min(255, g + bias));
        qb = Math.max(0, Math.min(255, b + bias));
      } else if (errR && errG && errB) {
        qr = Math.max(0, Math.min(255, r + errR[p]));
        qg = Math.max(0, Math.min(255, g + errG[p]));
        qb = Math.max(0, Math.min(255, b + errB[p]));
      }

      const [nr, ng, nb] = nearestPaletteColor(qr, qg, qb, palette);
      if (errR && errG && errB) {
        // Atkinson diffuses 6/8 of quantisation error — crisp, high-contrast textile feel
        const dr = (qr - nr) * 0.125;
        const dg = (qg - ng) * 0.125;
        const db = (qb - nb) * 0.125;
        const x = p % cols;
        const y = (p / cols) | 0;
        const spread = (dx: number, dy: number) => {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || nx >= cols || ny >= rows) return;
          const np = ny * cols + nx;
          errR![np] += dr;
          errG![np] += dg;
          errB![np] += db;
        };
        spread(1, 0);
        spread(2, 0);
        spread(-1, 1);
        spread(0, 1);
        spread(1, 1);
        spread(0, 2);
      }
      r = nr;
      g = ng;
      b = nb;
    }

    rgba[i] = r;
    rgba[i + 1] = g;
    rgba[i + 2] = b;
    rgba[i + 3] = solid ? 255 : 160;
  }

  return rgba;
}

/**
 * Downsample an `ImageData`, `HTMLImageElement`, `HTMLCanvasElement`, `HTMLVideoElement`,
 * `OffscreenCanvas`, or `ImageBitmap` into a stitch grid ready for `KnitRenderer.uploadPattern`.
 */
export function imageToStitchGrid(
  input: StitchImageInput,
  options: StitchSourceOptions = {}
): StitchGrid {
  const srcW =
    typeof HTMLImageElement !== "undefined" && input instanceof HTMLImageElement
      ? input.naturalWidth || input.width
      : isVideoInput(input)
        ? input.videoWidth || input.width
        : input.width;
  const srcH =
    typeof HTMLImageElement !== "undefined" && input instanceof HTMLImageElement
      ? input.naturalHeight || input.height
      : isVideoInput(input)
        ? input.videoHeight || input.height
        : input.height;

  if (srcW <= 0 || srcH <= 0) {
    throw new Error("knit-cloth: source media has zero dimensions");
  }

  const cols = Math.max(8, Math.round(options.cols ?? Math.min(160, srcW)));
  const rows = Math.max(
    8,
    Math.round(options.rows ?? Math.max(8, Math.round((cols * srcH) / srcW)))
  );

  // Pure JS box-filter path for ImageData (works in Node/Bun without DOM)
  if (typeof ImageData !== "undefined" && input instanceof ImageData) {
    return resampleImageData(input.data, srcW, srcH, cols, rows, options);
  }
  if (
    "data" in input &&
    (input as ImageData).data instanceof Uint8ClampedArray &&
    !("getContext" in input)
  ) {
    const id = input as ImageData;
    return resampleImageData(id.data, srcW, srcH, cols, rows, options);
  }

  if (typeof document === "undefined") {
    throw new Error("knit-cloth: DOM canvas is required to sample HTMLImageElement/Video/ImageBitmap");
  }
  const canvas = document.createElement("canvas");
  canvas.width = cols;
  canvas.height = rows;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("knit-cloth: failed to acquire 2D canvas context");
  const smoothing = options.smoothing ?? true;
  ctx.imageSmoothingEnabled = smoothing;
  if (smoothing) ctx.imageSmoothingQuality = "high";
  ctx.clearRect(0, 0, cols, rows);
  ctx.drawImage(input as CanvasImageSource, 0, 0, cols, rows);
  const imgData = ctx.getImageData(0, 0, cols, rows);
  const data = new Uint8Array(imgData.data.buffer, imgData.data.byteOffset, imgData.data.byteLength);
  processStitchRGBA(data, { ...options, cols, rows });
  return { cols, rows, data };
}

/** Pure-JS resampler (box-average when `smoothing !== false`, nearest-neighbour for crisp pixel art). */
export function resampleImageData(
  src: Uint8ClampedArray | Uint8Array,
  srcW: number,
  srcH: number,
  cols: number,
  rows: number,
  options: Pick<StitchSourceOptions, "filetMode" | "filetThreshold" | "palette" | "dither" | "smoothing"> = {}
): StitchGrid {
  const out = new Uint8Array(cols * rows * 4);
  const smoothing = options.smoothing ?? true;
  const scaleX = srcW / cols;
  const scaleY = srcH / rows;

  if (!smoothing) {
    for (let y = 0; y < rows; y++) {
      const sy = Math.min(srcH - 1, Math.floor((y + 0.5) * scaleY));
      for (let x = 0; x < cols; x++) {
        const sx = Math.min(srcW - 1, Math.floor((x + 0.5) * scaleX));
        const si = (sy * srcW + sx) * 4;
        const di = (y * cols + x) * 4;
        out[di] = src[si];
        out[di + 1] = src[si + 1];
        out[di + 2] = src[si + 2];
        out[di + 3] = src[si + 3];
      }
    }
  } else {
    for (let y = 0; y < rows; y++) {
      const sy0 = Math.floor(y * scaleY);
      const sy1 = Math.max(sy0 + 1, Math.min(srcH, Math.ceil((y + 1) * scaleY)));
      for (let x = 0; x < cols; x++) {
        const sx0 = Math.floor(x * scaleX);
        const sx1 = Math.max(sx0 + 1, Math.min(srcW, Math.ceil((x + 1) * scaleX)));
        let r = 0;
        let g = 0;
        let b = 0;
        let a = 0;
        let count = 0;
        for (let sy = sy0; sy < sy1; sy++) {
          for (let sx = sx0; sx < sx1; sx++) {
            const idx = (sy * srcW + sx) * 4;
            r += src[idx];
            g += src[idx + 1];
            b += src[idx + 2];
            a += src[idx + 3];
            count++;
          }
        }
        const dst = (y * cols + x) * 4;
        out[dst] = Math.round(r / count);
        out[dst + 1] = Math.round(g / count);
        out[dst + 2] = Math.round(b / count);
        out[dst + 3] = Math.round(a / count);
      }
    }
  }

  processStitchRGBA(out, { ...options, cols, rows });
  return { cols, rows, data: out };
}

/** Rasterise an inline SVG markup string into a `StitchGrid`. */
export async function svgToStitchGrid(
  svgMarkup: string,
  options: StitchSourceOptions = {}
): Promise<StitchGrid> {
  const blob = new Blob([svgMarkup], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  try {
    const img = await loadImage(url, null);
    return imageToStitchGrid(img, options);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Wrap a playing `HTMLVideoElement` as a live `AnimatedStitchSource` knitted in real time. */
export function videoToAnimatedSource(
  video: HTMLVideoElement,
  options: StitchSourceOptions & { fps?: number } = {}
): AnimatedStitchSource {
  const srcW = video.videoWidth || video.width || 320;
  const srcH = video.videoHeight || video.height || 180;
  const cols = Math.max(8, Math.round(options.cols ?? 112));
  const rows = Math.max(8, Math.round(options.rows ?? Math.round((cols * srcH) / srcW)));
  const scratch = document.createElement("canvas");
  scratch.width = cols;
  scratch.height = rows;
  const ctx = scratch.getContext("2d", { willReadFrequently: true });
  const smoothing = options.smoothing ?? true;

  return {
    cols,
    rows,
    fps: options.fps ?? 20,
    cycleSeconds: 1,
    render(_phase, grid) {
      if (!ctx || video.readyState < 2) return;
      ctx.imageSmoothingEnabled = smoothing;
      ctx.drawImage(video, 0, 0, cols, rows);
      const img = ctx.getImageData(0, 0, cols, rows);
      grid.data.set(img.data);
      processStitchRGBA(grid.data, { ...options, cols, rows });
    },
  };
}

/** Load a URL (or inline `<svg ...>` string) into a `StitchGrid`. */
export async function loadStitchSource(
  source: string | StitchImageInput | StitchGrid,
  options: StitchSourceOptions = {}
): Promise<StitchGrid> {
  if (isStitchGrid(source)) {
    return source;
  }
  if (typeof source === "string") {
    if (source.trimStart().startsWith("<svg")) {
      return svgToStitchGrid(source, options);
    }
    const img = await loadImage(source, options.crossOrigin === undefined ? "anonymous" : options.crossOrigin);
    return imageToStitchGrid(img, options);
  }
  return imageToStitchGrid(source, options);
}

function loadImage(url: string, crossOrigin: string | null): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (crossOrigin !== null) img.crossOrigin = crossOrigin;
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`knit-cloth: failed to load image "${url}"`));
    img.src = url;
  });
}

/** Built-in Nordic diamond wool swatch if no source is supplied yet. */
export function createDefaultSwatch(cols = 96, rows = 64): StitchGrid {
  const data = new Uint8Array(cols * rows * 4);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const idx = (y * cols + x) * 4;
      const border = x < 3 || x >= cols - 3 || y < 3 || y >= rows - 3;
      const diamond = Math.abs((x % 16) - 8) + Math.abs((y % 16) - 8) <= 4;
      const band = (y >= 6 && y <= 9) || (y >= rows - 10 && y <= rows - 7);
      if (border) {
        data[idx] = 152;
        data[idx + 1] = 44;
        data[idx + 2] = 36;
        data[idx + 3] = 255;
      } else if (band) {
        data[idx] = 196;
        data[idx + 1] = 152;
        data[idx + 2] = 68;
        data[idx + 3] = 255;
      } else if (diamond) {
        data[idx] = 36;
        data[idx + 1] = 64;
        data[idx + 2] = 92;
        data[idx + 3] = 255;
      } else {
        data[idx] = 238;
        data[idx + 1] = 230;
        data[idx + 2] = 214;
        data[idx + 3] = 160;
      }
    }
  }
  return { cols, rows, data };
}
