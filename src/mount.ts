// High-level interactive 3D cloth controller binding KnitCloth + KnitRenderer (or KnitPool) to a canvas.

import {
  type ClothPointer,
  type FabricStyle,
  KnitCloth,
  type KnitClothOptions,
  type PinMarker,
  type PinPreset,
  type WindPreset,
} from "./cloth";
import {
  createKnitRenderer,
  type KnitPool,
  type KnitRenderer,
  screenUVToWorld,
  worldToScreenUV,
} from "./renderer";
import {
  type AnimatedStitchSource,
  createDefaultSwatch,
  isAnimatedStitchSource,
  isVideoInput,
  loadStitchSource,
  type StitchGrid,
  type StitchSource,
  type StitchSourceOptions,
  videoToAnimatedSource,
} from "./source";

export type ThemeMode = "auto" | "light" | "dark";
export type DragMode = "tug" | "pan";

export interface KnitFrameStats {
  fps: number;
  physicsMs: number;
}

export interface MountKnitClothOptions {
  /** Artwork to weave/knit: image URL, SVG string, <img>, <canvas>, <video>, ImageData, StitchGrid, or live animation. */
  source?: StitchSource;
  /** Options used when converting an image/URL/canvas/video into stitches. */
  sourceOptions?: StitchSourceOptions;
  /** Cloth simulation mesh resolution (`{ nx, ny }`, default `32 × 20`). */
  mesh?: KnitClothOptions;
  /** Fabric craft shader & anisotropic physics profile (default `"knit"`). */
  fabric?: FabricStyle;
  /** Initial hanging pin layout (default `"rod"`). */
  pins?: PinPreset;
  /** Ambient wind preset (default `"calm"`). */
  wind?: WindPreset;
  /** Surface lighting/shadow theme (default `"auto"`). */
  theme?: ThemeMode;
  /** Render the projected wall cast shadow behind the cloth (default `true`). */
  shadow?: boolean;
  /** Optional shared WebGL renderer pool for rendering many cloths with 1 WebGL context. */
  pool?: KnitPool | null;
  /** Enable pointer drag/fold, multi-touch 2-hand stretch & hover brush (default `true`). */
  interactive?: boolean;
  /** Enable scroll-wheel macro zoom up to 12× and shift-drag panning (default `false`). */
  zoomable?: boolean;
  /** Maximum zoom factor when `zoomable` is enabled (default `12`). */
  maxZoom?: number;
  /** Maximum devicePixelRatio for canvas backing store (default `2`). */
  maxDpr?: number;
  /** Minimum world half-width framing margin (default `1.36`; raise for extra swing headroom). */
  minViewHalfW?: number;
  /** Vertical framing margin multiplier on cloth height (default `0.78`). */
  heightMargin?: number;
  /** Optional DOM container where interactive brass pin buttons are rendered. */
  pinContainer?: HTMLElement | null;
  /** Called whenever a source finishes loading and is uploaded to the GPU. */
  onLoad?: (grid: StitchGrid) => void;
  /** Called if loading an image URL fails. */
  onError?: (error: Error) => void;
  /** Called when a user toggles a hanging pin. */
  onPinToggle?: (markers: PinMarker[]) => void;
  /** Called when zoom level changes. */
  onZoomChange?: (zoom: number) => void;
  /** Optional periodic telemetry callback (~2 Hz) reporting live FPS and physics solve ms/frame. */
  onStats?: (stats: KnitFrameStats) => void;
}

export interface KnitClothController {
  readonly cloth: KnitCloth;
  readonly renderer: KnitRenderer | null;
  setFabric(style: FabricStyle): void;
  setPins(preset: PinPreset): void;
  unpinAll(): void;
  setWind(preset: WindPreset): void;
  setGravity(gx: number, gy: number, gz?: number): void;
  setTheme(theme: ThemeMode): void;
  setShadow(enabled: boolean): void;
  setDragMode(mode: DragMode): void;
  setZoom(zoom: number, anchorClientX?: number, anchorClientY?: number): void;
  setSource(source: StitchSource, options?: StitchSourceOptions): Promise<void>;
  gust(): void;
  reset(): void;
  pause(): void;
  play(): void;
  renderOnce(): void;
  destroy(): void;
}

function resolveDark(theme: ThemeMode): boolean {
  if (theme === "dark") return true;
  if (theme === "light") return false;
  if (typeof document !== "undefined") {
    const attr = document.documentElement.getAttribute("data-theme");
    if (attr === "dark") return true;
    if (attr === "light") return false;
  }
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  }
  return false;
}

export function mountKnitCloth(
  canvas: HTMLCanvasElement,
  options: MountKnitClothOptions = {}
): KnitClothController {
  let fabric: FabricStyle = options.fabric ?? "knit";
  let pinPreset: PinPreset = options.pins ?? "rod";
  let windPreset: WindPreset = options.wind ?? "calm";
  let theme: ThemeMode = options.theme ?? "auto";
  let dark = resolveDark(theme);
  let shadow = options.shadow ?? true;
  const meshOpts = options.mesh;
  const pool = options.pool ?? null;
  const interactive = options.interactive ?? true;
  const zoomable = options.zoomable ?? false;
  const maxZoom = Math.max(1, options.maxZoom ?? 12);
  const maxDpr = Math.max(1, options.maxDpr ?? 2);
  const minViewHalfW = options.minViewHalfW ?? 1.36;
  const heightMargin = options.heightMargin ?? 0.78;
  const pinContainer = options.pinContainer ?? null;

  let grid: StitchGrid = createDefaultSwatch();
  let animated: AnimatedStitchSource | null = null;
  let cloth = new KnitCloth(grid.cols / grid.rows, pinPreset, windPreset, meshOpts);
  cloth.setFabricStyle(fabric);
  const renderer = pool ? null : createKnitRenderer(canvas, grid.cols, grid.rows);

  let destroyed = false;
  let paused = false;
  let visible = true;
  let rafId = 0;
  let lastTime = 0;
  let elapsed = 0;
  let lastAnimStep = -1;
  let canvasAspect = grid.cols / grid.rows;
  let viewHalfW = minViewHalfW;
  let zoom = 1;
  let panX = 0;
  let panY = 0;
  let dragMode: DragMode = "tug";

  let lightX = 0;
  let lightY = 0;
  let targetLightX = 0;
  let targetLightY = 0;

  // Multi-touch / simultaneous pointer state (up to 4 simultaneous grabs + hover)
  const downPointers = new Map<number, ClothPointer>();
  const stepPointers: ClothPointer[] = [];
  let hoverPointer: ClothPointer | null = null;
  let panPointerId: number | null = null;
  let panStartX = 0;
  let panStartY = 0;
  let panOriginX = 0;
  let panOriginY = 0;
  let sourceGen = 0;

  // Lightweight telemetry accumulator (fires at ~2 Hz when onStats is provided)
  let statsFrames = 0;
  let statsPhysicsMs = 0;
  let statsWindowStart = 0;

  const reducedMotion =
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)")
      : null;

  function clampPan() {
    const maxPan = Math.max(0, 0.5 - 0.5 / zoom);
    panX = Math.max(-maxPan, Math.min(maxPan, panX));
    panY = Math.max(-maxPan, Math.min(maxPan, panY));
  }

  function syncFramingAndBounds() {
    const rect = canvas.getBoundingClientRect();
    const cssW = Math.max(2, rect.width || canvas.clientWidth || 320);
    const cssH = Math.max(2, rect.height || canvas.clientHeight || 200);
    canvasAspect = cssW / cssH;
    const minHalfWForHeight = cloth.height * heightMargin * canvasAspect;
    viewHalfW = Math.max(minViewHalfW, minHalfWForHeight);

    const viewHalfH = viewHalfW / Math.max(0.25, canvasAspect);
    const yBias = -0.035 * cloth.height;
    cloth.setGrabBounds({
      minX: -viewHalfW * 0.86,
      maxX: viewHalfW * 0.86,
      minY: yBias - viewHalfH * 0.82,
      maxY: yBias + viewHalfH * 0.80,
    });

    const dpr = Math.min((typeof window !== "undefined" ? window.devicePixelRatio : 1) || 1, maxDpr);
    const wPx = Math.max(2, Math.round(cssW * dpr));
    const hPx = Math.max(2, Math.round(cssH * dpr));
    if (renderer) {
      renderer.resize(wPx, hPx);
    } else if (canvas.width !== wPx || canvas.height !== hPx) {
      canvas.width = wPx;
      canvas.height = hPx;
    }
    renderPinDots();
  }

  function worldXY(clientX: number, clientY: number) {
    const rect = canvas.getBoundingClientRect();
    const sx = (clientX - rect.left) / Math.max(1, rect.width);
    const sy = (clientY - rect.top) / Math.max(1, rect.height);
    return screenUVToWorld(sx, sy, canvasAspect, zoom, panX, panY, cloth.height, viewHalfW);
  }

  function renderPinDots() {
    if (!pinContainer) return;
    pinContainer.innerHTML = "";
    const markers = cloth.getPinMarkers();
    for (const m of markers) {
      const { sx, sy } = worldToScreenUV(
        m.x,
        m.y,
        canvasAspect,
        zoom,
        panX,
        panY,
        cloth.height,
        viewHalfW
      );
      if (sx < -0.02 || sx > 1.02 || sy < -0.02 || sy > 1.02) continue;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "knit-pin-dot";
      btn.dataset.pinned = String(m.pinned);
      btn.style.left = `${(sx * 100).toFixed(2)}%`;
      btn.style.top = `${(sy * 100).toFixed(2)}%`;
      btn.setAttribute("aria-label", m.pinned ? "Unpin tapestry point" : "Re-pin tapestry point");
      btn.title = m.pinned ? "Click to unpin" : "Click to re-pin";
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        cloth.setPinned(m.index, !m.pinned);
        renderPinDots();
        options.onPinToggle?.(cloth.getPinMarkers());
        if (paused || reducedMotion?.matches) renderOnce();
      });
      pinContainer.appendChild(btn);
    }
  }

  function renderOnce() {
    if (destroyed) return;
    const params = {
      cloth,
      dark,
      lightX,
      lightY,
      zoom,
      panX,
      panY,
      fabric,
      viewHalfW,
      shadow,
    };
    if (pool) {
      pool.renderToCanvas(canvas, grid.cols, grid.rows, grid.data, params);
    } else {
      renderer?.render(params);
    }
  }

  function tick(now: number) {
    rafId = 0;
    if (destroyed || paused || !visible || (typeof document !== "undefined" && document.hidden)) return;
    if (reducedMotion?.matches) {
      renderOnce();
      return;
    }

    const dt = lastTime ? Math.min((now - lastTime) / 1000, 0.035) : 1 / 60;
    lastTime = now;
    elapsed += dt;

    if (animated) {
      const fps = animated.fps ?? 24;
      const cycle = animated.cycleSeconds ?? 8;
      const step = Math.floor(elapsed * fps);
      if (step !== lastAnimStep) {
        lastAnimStep = step;
        const phase = cycle > 0 ? (elapsed / cycle) % 1 : 0;
        animated.render(phase, grid);
        renderer?.uploadPattern(grid.data);
      }
    }

    stepPointers.length = 0;
    if (downPointers.size > 0) {
      for (const p of downPointers.values()) stepPointers.push(p);
    } else if (hoverPointer) {
      stepPointers.push(hoverPointer);
    }

    const t0 = options.onStats ? performance.now() : 0;
    cloth.step(elapsed, dt, stepPointers.length > 0 ? stepPointers : null);
    if (options.onStats) {
      statsPhysicsMs += performance.now() - t0;
      statsFrames++;
      if (!statsWindowStart) statsWindowStart = now;
      else if (now - statsWindowStart >= 500) {
        const secs = (now - statsWindowStart) / 1000;
        options.onStats({
          fps: Math.round(statsFrames / secs),
          physicsMs: Number((statsPhysicsMs / statsFrames).toFixed(2)),
        });
        statsFrames = 0;
        statsPhysicsMs = 0;
        statsWindowStart = now;
      }
    }

    if (hoverPointer) {
      hoverPointer.vx *= 0.45;
      hoverPointer.vy *= 0.45;
    }
    lightX += (targetLightX - lightX) * 0.08;
    lightY += (targetLightY - lightY) * 0.08;

    renderOnce();
    rafId = requestAnimationFrame(tick);
  }

  function ensureRunning() {
    if (destroyed || paused || !visible) return;
    if (reducedMotion?.matches) {
      renderOnce();
      return;
    }
    if (!rafId && (typeof document === "undefined" || !document.hidden)) {
      lastTime = 0;
      rafId = requestAnimationFrame(tick);
    }
  }

  function applyGrid(next: StitchGrid, nextAnimated: AnimatedStitchSource | null) {
    const aspectChanged = Math.abs(next.cols / next.rows - grid.cols / grid.rows) > 0.01;
    grid = next;
    animated = nextAnimated;
    lastAnimStep = -1;
    if (aspectChanged) {
      cloth = new KnitCloth(grid.cols / grid.rows, pinPreset, windPreset, meshOpts);
      cloth.setFabricStyle(fabric);
    }
    if (renderer) {
      renderer.setGridSize(grid.cols, grid.rows);
      renderer.uploadPattern(grid.data);
    }
    syncFramingAndBounds();
    renderOnce();
    options.onLoad?.(grid);
  }

  async function setSource(source: StitchSource, sourceOpts?: StitchSourceOptions) {
    const gen = ++sourceGen;
    const opts = sourceOpts ?? options.sourceOptions;
    try {
      if (isVideoInput(source)) {
        const videoAnim = videoToAnimatedSource(source, opts);
        const nextGrid: StitchGrid = {
          cols: videoAnim.cols,
          rows: videoAnim.rows,
          data: new Uint8Array(videoAnim.cols * videoAnim.rows * 4),
        };
        videoAnim.render(0, nextGrid);
        if (destroyed || gen !== sourceGen) return;
        applyGrid(nextGrid, videoAnim);
        return;
      }
      if (isAnimatedStitchSource(source)) {
        const nextGrid: StitchGrid = {
          cols: source.cols,
          rows: source.rows,
          data: new Uint8Array(source.cols * source.rows * 4),
        };
        source.render(0, nextGrid);
        if (destroyed || gen !== sourceGen) return;
        applyGrid(nextGrid, source);
        return;
      }
      const nextGrid = await loadStitchSource(source, opts);
      if (destroyed || gen !== sourceGen) return;
      applyGrid(nextGrid, null);
    } catch (err) {
      if (destroyed || gen !== sourceGen) return;
      const error = err instanceof Error ? err : new Error(String(err));
      options.onError?.(error);
    }
  }

  function setZoom(nextZoom: number, anchorClientX?: number, anchorClientY?: number) {
    const prevZoom = zoom;
    zoom = Math.max(1, Math.min(maxZoom, Math.round(nextZoom * 10) / 10));
    if (anchorClientX !== undefined && anchorClientY !== undefined && prevZoom !== zoom) {
      const rect = canvas.getBoundingClientRect();
      const sx = (anchorClientX - rect.left) / Math.max(1, rect.width) - 0.5;
      const sy = 0.5 - (anchorClientY - rect.top) / Math.max(1, rect.height);
      panX += sx * (1 / prevZoom - 1 / zoom);
      panY += sy * (1 / prevZoom - 1 / zoom);
    }
    clampPan();
    renderPinDots();
    options.onZoomChange?.(zoom);
    renderOnce();
  }

  // Multi-touch + mouse pointer listeners
  const onPointerDown = (e: PointerEvent) => {
    if (!interactive) return;
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic pointer events in tests may not support capture
    }
    const wantPan =
      zoomable &&
      zoom > 1 &&
      downPointers.size === 0 &&
      (dragMode === "pan" || e.shiftKey || e.button === 1);
    if (wantPan) {
      panPointerId = e.pointerId;
      panStartX = e.clientX;
      panStartY = e.clientY;
      panOriginX = panX;
      panOriginY = panY;
      canvas.classList.add("knit-grabbing");
      return;
    }
    if (e.button > 0) return;
    const pt = worldXY(e.clientX, e.clientY);
    canvas.classList.add("knit-grabbing");
    hoverPointer = null;
    downPointers.set(e.pointerId, { id: e.pointerId, x: pt.x, y: pt.y, vx: 0, vy: 0, down: true });
    cloth.beginGrab(pt.x, pt.y, e.pointerId);
  };

  const onPointerMove = (e: PointerEvent) => {
    if (!interactive) return;
    if (panPointerId === e.pointerId) {
      const rect = canvas.getBoundingClientRect();
      panX = panOriginX - (e.clientX - panStartX) / (Math.max(1, rect.width) * zoom);
      panY = panOriginY + (e.clientY - panStartY) / (Math.max(1, rect.height) * zoom);
      clampPan();
      renderPinDots();
      renderOnce();
      return;
    }
    const pt = worldXY(e.clientX, e.clientY);
    const active = downPointers.get(e.pointerId);
    if (active) {
      active.x = pt.x;
      active.y = pt.y;
      active.vx = 0;
      active.vy = 0;
    } else if (downPointers.size === 0) {
      const prevX = hoverPointer ? hoverPointer.x : pt.x;
      const prevY = hoverPointer ? hoverPointer.y : pt.y;
      hoverPointer = {
        id: e.pointerId,
        x: pt.x,
        y: pt.y,
        vx: Math.max(-0.18, Math.min(0.18, pt.x - prevX)),
        vy: Math.max(-0.18, Math.min(0.18, pt.y - prevY)),
        down: false,
      };
    }
    targetLightX = pt.x * 0.65;
    targetLightY = -pt.y * 0.65;
  };

  const endPointer = (e: PointerEvent) => {
    if (panPointerId === e.pointerId) {
      panPointerId = null;
      canvas.classList.remove("knit-grabbing");
      return;
    }
    if (!downPointers.has(e.pointerId)) return;
    downPointers.delete(e.pointerId);
    cloth.endGrab(e.pointerId);
    if (downPointers.size === 0) {
      canvas.classList.remove("knit-grabbing");
      hoverPointer = null;
    }
  };

  const onPointerLeave = () => {
    if (downPointers.size > 0 || panPointerId !== null) return;
    hoverPointer = null;
    targetLightX = 0;
    targetLightY = 0;
  };

  const onWheel = (e: WheelEvent) => {
    if (!zoomable) return;
    e.preventDefault();
    setZoom(zoom * (e.deltaY < 0 ? 1.18 : 1 / 1.18), e.clientX, e.clientY);
  };

  if (interactive) {
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", endPointer);
    canvas.addEventListener("pointercancel", endPointer);
    canvas.addEventListener("pointerleave", onPointerLeave);
  }
  if (zoomable) {
    canvas.addEventListener("wheel", onWheel, { passive: false });
  }

  const ro =
    typeof ResizeObserver !== "undefined"
      ? new ResizeObserver(() => {
          syncFramingAndBounds();
          renderOnce();
        })
      : null;
  ro?.observe(canvas);

  const io =
    typeof IntersectionObserver !== "undefined"
      ? new IntersectionObserver(
          (entries) => {
            for (const entry of entries) {
              if (entry.target === canvas) visible = entry.isIntersecting;
            }
            if (visible) ensureRunning();
          },
          { threshold: 0.01 }
        )
      : null;
  io?.observe(canvas);

  const onVisibilityChange = () => {
    if (typeof document !== "undefined" && !document.hidden) ensureRunning();
  };
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onVisibilityChange);
  }

  const colorSchemeMedia =
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-color-scheme: dark)")
      : null;
  const onThemeChange = () => {
    if (theme !== "auto") return;
    dark = resolveDark("auto");
    renderOnce();
  };
  colorSchemeMedia?.addEventListener("change", onThemeChange);
  const themeObserver =
    typeof MutationObserver !== "undefined" && typeof document !== "undefined"
      ? new MutationObserver(onThemeChange)
      : null;
  if (themeObserver && typeof document !== "undefined") {
    themeObserver.observe(document.documentElement, { attributeFilter: ["data-theme"] });
  }

  renderer?.uploadPattern(grid.data);
  syncFramingAndBounds();
  renderOnce();
  if (options.source) {
    void setSource(options.source, options.sourceOptions);
  }
  ensureRunning();

  return {
    get cloth() {
      return cloth;
    },
    renderer,
    setFabric(style) {
      fabric = style;
      cloth.setFabricStyle(style);
      renderOnce();
    },
    setPins(preset) {
      pinPreset = preset;
      cloth.setPinPreset(preset);
      renderPinDots();
      renderOnce();
    },
    unpinAll() {
      cloth.unpinAll();
      renderPinDots();
      options.onPinToggle?.(cloth.getPinMarkers());
      renderOnce();
    },
    setWind(preset) {
      windPreset = preset;
      cloth.setWindPreset(preset);
    },
    setGravity(gx, gy, gz = 0) {
      cloth.setGravityDirection(gx, gy, gz);
    },
    setTheme(nextTheme) {
      theme = nextTheme;
      dark = resolveDark(nextTheme);
      renderOnce();
    },
    setShadow(enabled) {
      shadow = enabled;
      renderOnce();
    },
    setDragMode(mode) {
      dragMode = mode;
    },
    setZoom,
    setSource,
    gust() {
      cloth.triggerGust();
    },
    reset() {
      zoom = 1;
      panX = 0;
      panY = 0;
      cloth.reset(pinPreset);
      renderPinDots();
      options.onZoomChange?.(zoom);
      renderOnce();
    },
    pause() {
      paused = true;
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    },
    play() {
      paused = false;
      ensureRunning();
    },
    renderOnce,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
      ro?.disconnect();
      io?.disconnect();
      themeObserver?.disconnect();
      colorSchemeMedia?.removeEventListener("change", onThemeChange);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibilityChange);
      }
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", endPointer);
      canvas.removeEventListener("pointercancel", endPointer);
      canvas.removeEventListener("pointerleave", onPointerLeave);
      canvas.removeEventListener("wheel", onWheel);
      if (pinContainer) pinContainer.innerHTML = "";
      renderer?.destroy();
    },
  };
}
