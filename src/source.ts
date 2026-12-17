// Converts images, URLs, canvases, ImageData or raw RGBA buffers into a stitch grid
// ready for WebGL yarn rendering (RGB = yarn colour, A = 255 solid/darned | 160 open filet net).

export interface StitchGrid {
  readonly cols: number;
  readonly rows: number;
  /** Tightly packed RGBA bytes (`cols * rows * 4`). Alpha 255 = solid/darned, 160 = open filet net. */
  readonly data: Uint8Array;
}

export type FiletAlphaMode = "alpha" | "luma-light" | "luma-dark" | "none";

export interface StitchSourceOptions {
  /** Target stitch columns (defaults to 128 for images, or source width for raw StitchGrid). */
  cols?: number;
  /** Target stitch rows (defaults to preserving the source aspect ratio). */
  rows?: number;
  /**
   * How stitch alpha is tagged for `filet` lace mode:
   * - `"alpha"` (default): transparent/semi-transparent pixels become open knotted net (`160`), opaque pixels become darned motifs (`255`). If the whole image is opaque, falls back cleanly to `"luma-light"` when `autoFiletFallback` is true.
   * - `"luma-light"`: light background pixels become open net, darker artwork becomes darned lace.
   * - `"luma-dark"`: dark background pixels become open net, bright artwork becomes darned lace.
   * - `"none"`: preserve incoming alpha bytes as-is (thresholding < 200 to 160, else 255).
   */
  filetMode?: FiletAlphaMode;
  /** Cutoff in [0..255] used by `filetMode` (default 140 for alpha, 195 for luma-light, 70 for luma-dark). */
  filetThreshold?: number;
  /** Optional yarn palette as `[r, g, b]` tuples to quantise stitches into a finite set of wool colours. */
  palette?: ReadonlyArray<readonly [number, number, number]>;
  /** Cross-origin attribute when loading an image URL (default `"anonymous"`). */
  crossOrigin?: string | null;
}

export type StitchImageInput =
  | HTMLImageElement
  | HTMLCanvasElement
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

/**
 * Tag RGBA bytes in-place with knit-cloth filet alpha semantics (`255` = darned/solid, `160` = open net)
 * and optional yarn palette quantisation. Works in both browser and headless JS runtimes.
 */
export function processStitchRGBA(
  rgba: Uint8Array,
  options: Pick<StitchSourceOptions, "filetMode" | "filetThreshold" | "palette"> = {}
): Uint8Array {
  const mode: FiletAlphaMode = options.filetMode ?? "alpha";
  const palette = options.palette && options.palette.length > 0 ? options.palette : null;

  // Determine whether an "alpha" source actually has transparency; if completely opaque,
  // auto-detect light vs dark background luminance so Filet Lace mode still looks lacy.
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

  for (let i = 0; i < rgba.length; i += 4) {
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

    if (palette) {
      let bestDist = Infinity;
      let br = r;
      let bg = g;
      let bb = b;
      for (let p = 0; p < palette.length; p++) {
        const [pr, pg, pb] = palette[p];
        const dr = r - pr;
        const dg = g - pg;
        const db = b - pb;
        const d = dr * dr * 0.30 + dg * dg * 0.59 + db * db * 0.11;
        if (d < bestDist) {
          bestDist = d;
          br = pr;
          bg = pg;
          bb = pb;
        }
      }
      r = br;
      g = bg;
      b = bb;
    }

    // For transparent pixels, fill unpremultiplied neutral ecru/flax behind the open net
    // so non-filet modes (knit/cross/weave) get a natural woollen ground instead of black.
    if (a < 20) {
      rgba[i] = 236;
      rgba[i + 1] = 228;
      rgba[i + 2] = 212;
      rgba[i + 3] = 160;
    } else {
      rgba[i] = r;
      rgba[i + 1] = g;
      rgba[i + 2] = b;
      rgba[i + 3] = solid ? 255 : 160;
    }
  }

  return rgba;
}

/**
 * Downsample an `ImageData`, `HTMLImageElement`, `HTMLCanvasElement`, `OffscreenCanvas`,
 * or `ImageBitmap` into a stitch grid ready for `KnitRenderer.uploadPattern`.
 */
export function imageToStitchGrid(
  input: StitchImageInput,
  options: StitchSourceOptions = {}
): StitchGrid {
  const srcW =
    input instanceof HTMLImageElement
      ? input.naturalWidth || input.width
      : input.width;
  const srcH =
    input instanceof HTMLImageElement
      ? input.naturalHeight || input.height
      : input.height;

  if (srcW <= 0 || srcH <= 0) {
    throw new Error("knit-cloth: source image has zero dimensions");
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

  // Browser canvas downsample path
  if (typeof document === "undefined") {
    throw new Error("knit-cloth: DOM canvas is required to sample HTMLImageElement/ImageBitmap");
  }
  const canvas = document.createElement("canvas");
  canvas.width = cols;
  canvas.height = rows;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("knit-cloth: failed to acquire 2D canvas context");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.clearRect(0, 0, cols, rows);
  ctx.drawImage(input as CanvasImageSource, 0, 0, cols, rows);
  const imgData = ctx.getImageData(0, 0, cols, rows);
  const data = new Uint8Array(imgData.data.buffer, imgData.data.byteOffset, imgData.data.byteLength);
  processStitchRGBA(data, options);
  return { cols, rows, data };
}

/** Pure-JS area-averaging resampler (DOM-free, works in workers & unit tests). */
export function resampleImageData(
  src: Uint8ClampedArray | Uint8Array,
  srcW: number,
  srcH: number,
  cols: number,
  rows: number,
  options: Pick<StitchSourceOptions, "filetMode" | "filetThreshold" | "palette"> = {}
): StitchGrid {
  const out = new Uint8Array(cols * rows * 4);
  const scaleX = srcW / cols;
  const scaleY = srcH / rows;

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

  processStitchRGBA(out, options);
  return { cols, rows, data: out };
}

/** Load a URL into an `HTMLImageElement` and convert it into a `StitchGrid`. */
export async function loadStitchSource(
  source: string | StitchImageInput | StitchGrid,
  options: StitchSourceOptions = {}
): Promise<StitchGrid> {
  if (isStitchGrid(source)) {
    return source;
  }
  if (typeof source === "string") {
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

/** Built-in warm Nordic/wool fallback checkerboard swatch if no source is supplied yet. */
export function createDefaultSwatch(cols = 96, rows = 64): StitchGrid {
  const data = new Uint8Array(cols * rows * 4);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const idx = (y * cols + x) * 4;
      const border = x < 3 || x >= cols - 3 || y < 3 || y >= rows - 3;
      const diamond = Math.abs(((x % 16) - 8)) + Math.abs(((y % 16) - 8)) <= 4;
      const band = y >= 6 && y <= 9 || y >= rows - 10 && y <= rows - 7;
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
