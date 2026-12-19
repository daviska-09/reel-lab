// Drop-in <knit-cloth> Custom Element (works in plain HTML, Astro, React, Vue, Svelte).

import type { FabricStyle, PinPreset, WindPreset } from "./cloth";
import {
  type KnitClothController,
  type KnitFrameStats,
  mountKnitCloth,
  type ThemeMode,
} from "./mount";
import {
  type DitherMode,
  type FiletAlphaMode,
  type StitchGrid,
  type StitchSource,
  type StitchSourceOptions,
  YARN_PALETTES,
  type YarnPaletteName,
} from "./source";

const SHADOW_STYLES = `
:host {
  display: block;
  position: relative;
  width: 100%;
  aspect-ratio: 16 / 10;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
}
.stage {
  position: relative;
  width: 100%;
  height: 100%;
}
canvas {
  display: block;
  width: 100%;
  height: 100%;
  cursor: grab;
}
canvas.knit-grabbing {
  cursor: grabbing;
}
:host([interactive="false"]) canvas {
  cursor: default;
}
.pins {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.knit-pin-dot {
  position: absolute;
  width: 13px;
  height: 13px;
  border-radius: 999px;
  transform: translate(-50%, -50%);
  pointer-events: auto;
  cursor: pointer;
  padding: 0;
  border: 1.5px solid rgb(58 40 16 / 0.85);
  background: radial-gradient(circle at 35% 32%, #f4dea2 0%, #c89b44 55%, #7e5a1d 100%);
  box-shadow: 0 2px 5px rgb(0 0 0 / 0.45), inset 0 1px 1px rgb(255 250 225 / 0.65);
  transition: transform 140ms ease, opacity 140ms ease;
}
.knit-pin-dot:hover {
  transform: translate(-50%, -50%) scale(1.22);
}
.knit-pin-dot[data-pinned="false"] {
  background: transparent;
  border: 1.5px dashed rgb(210 185 130 / 0.72);
  box-shadow: none;
  opacity: 0.65;
}
`;

const VALID_FABRICS = new Set<FabricStyle>(["knit", "cross", "weave", "filet"]);
const VALID_PINS = new Set<PinPreset>(["rod", "corners", "frame"]);
const VALID_WINDS = new Set<WindPreset>(["calm", "breeze", "gale"]);
const VALID_THEMES = new Set<ThemeMode>(["auto", "light", "dark"]);
const VALID_FILET_MODES = new Set<FiletAlphaMode>(["alpha", "luma-light", "luma-dark", "none"]);
const VALID_DITHERS = new Set<DitherMode>(["none", "ordered", "atkinson"]);

const BaseHTMLElement =
  typeof HTMLElement !== "undefined" ? HTMLElement : (class {} as unknown as typeof HTMLElement);

export class KnitClothElement extends BaseHTMLElement {
  static observedAttributes = [
    "src",
    "fabric",
    "pins",
    "wind",
    "theme",
    "shadow",
    "cols",
    "rows",
    "nx",
    "ny",
    "palette",
    "dither",
    "smoothing",
    "interactive",
    "zoomable",
    "show-pins",
    "filet-mode",
    "filet-threshold",
  ];

  private controller: KnitClothController | null = null;
  private canvasEl: HTMLCanvasElement | null = null;
  private pinLayerEl: HTMLDivElement | null = null;
  private customSource: StitchSource | null = null;
  private statsCb: ((stats: KnitFrameStats) => void) | null = null;
  private loadedGrid: StitchGrid | null = null;

  constructor() {
    super();
    if (typeof this.attachShadow === "function") {
      const root = this.attachShadow({ mode: "open" });
      const style = document.createElement("style");
      style.textContent = SHADOW_STYLES;
      const stage = document.createElement("div");
      stage.className = "stage";
      const canvas = document.createElement("canvas");
      const pins = document.createElement("div");
      pins.className = "pins";
      stage.append(canvas, pins);
      root.append(style, stage);
      this.canvasEl = canvas;
      this.pinLayerEl = pins;
    }
  }

  get clothController(): KnitClothController | null {
    return this.controller;
  }

  /**
   * The stitch grid currently on the cloth (after resampling, palette and dither),
   * or `null` before the first source loads. Animated sources update it in place.
   */
  get stitchGrid(): StitchGrid | null {
    return this.loadedGrid;
  }

  get source(): StitchSource | null {
    return this.customSource ?? this.getAttribute("src");
  }

  set source(value: StitchSource | null) {
    this.customSource = value;
    if (this.controller && value) {
      void this.controller.setSource(value, this.readSourceOptions());
    }
  }

  set onStats(fn: ((stats: KnitFrameStats) => void) | null) {
    this.statsCb = fn;
    if (this.controller) this.remount();
  }

  connectedCallback() {
    this.remount();
  }

  disconnectedCallback() {
    this.controller?.destroy();
    this.controller = null;
  }

  attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null) {
    if (oldValue === newValue || !this.controller) return;
    if (name === "fabric") {
      this.controller.setFabric(this.readFabric());
    } else if (name === "pins") {
      this.controller.setPins(this.readPins());
    } else if (name === "wind") {
      this.controller.setWind(this.readWind());
    } else if (name === "theme") {
      this.controller.setTheme(this.readTheme());
    } else if (name === "shadow") {
      this.controller.setShadow(this.readBool("shadow", true));
    } else if (
      name === "src" ||
      name === "cols" ||
      name === "rows" ||
      name === "palette" ||
      name === "dither" ||
      name === "smoothing" ||
      name === "filet-mode" ||
      name === "filet-threshold"
    ) {
      const src = this.customSource ?? this.getAttribute("src");
      if (src) void this.controller.setSource(src, this.readSourceOptions());
    } else if (
      name === "interactive" ||
      name === "zoomable" ||
      name === "show-pins" ||
      name === "nx" ||
      name === "ny"
    ) {
      this.remount();
    }
  }

  gust() {
    this.controller?.gust();
  }

  unpinAll() {
    this.controller?.unpinAll();
  }

  setGravity(gx: number, gy: number, gz = 0) {
    this.controller?.setGravity(gx, gy, gz);
  }

  setZoom(zoom: number) {
    this.controller?.setZoom(zoom);
  }

  reset() {
    this.controller?.reset();
  }

  pause() {
    this.controller?.pause();
  }

  play() {
    this.controller?.play();
  }

  private readFabric(): FabricStyle {
    const v = this.getAttribute("fabric") as FabricStyle | null;
    return v && VALID_FABRICS.has(v) ? v : "knit";
  }

  private readPins(): PinPreset {
    const v = this.getAttribute("pins") as PinPreset | null;
    return v && VALID_PINS.has(v) ? v : "rod";
  }

  private readWind(): WindPreset {
    const v = this.getAttribute("wind") as WindPreset | null;
    return v && VALID_WINDS.has(v) ? v : "calm";
  }

  private readTheme(): ThemeMode {
    const v = this.getAttribute("theme") as ThemeMode | null;
    return v && VALID_THEMES.has(v) ? v : "auto";
  }

  private readBool(name: string, fallback: boolean): boolean {
    if (!this.hasAttribute(name)) return fallback;
    const v = this.getAttribute(name);
    return v !== "false" && v !== "0";
  }

  private readSourceOptions(): StitchSourceOptions {
    const colsRaw = this.getAttribute("cols");
    const rowsRaw = this.getAttribute("rows");
    const threshRaw = this.getAttribute("filet-threshold");
    const modeRaw = this.getAttribute("filet-mode") as FiletAlphaMode | null;
    const palRaw = this.getAttribute("palette") as YarnPaletteName | null;
    const ditherRaw = this.getAttribute("dither") as DitherMode | null;
    return {
      cols: colsRaw ? Number(colsRaw) : undefined,
      rows: rowsRaw ? Number(rowsRaw) : undefined,
      filetMode: modeRaw && VALID_FILET_MODES.has(modeRaw) ? modeRaw : undefined,
      filetThreshold: threshRaw ? Number(threshRaw) : undefined,
      palette: palRaw && palRaw in YARN_PALETTES ? palRaw : null,
      dither: ditherRaw && VALID_DITHERS.has(ditherRaw) ? ditherRaw : "none",
      smoothing: this.readBool("smoothing", true),
    };
  }

  private remount() {
    this.controller?.destroy();
    this.controller = null;
    if (!this.canvasEl) return;

    const showPins = this.readBool("show-pins", false);
    const src = this.customSource ?? this.getAttribute("src") ?? undefined;
    const nxRaw = this.getAttribute("nx");
    const nyRaw = this.getAttribute("ny");

    this.controller = mountKnitCloth(this.canvasEl, {
      source: src,
      sourceOptions: this.readSourceOptions(),
      mesh: nxRaw || nyRaw ? { nx: nxRaw ? Number(nxRaw) : undefined, ny: nyRaw ? Number(nyRaw) : undefined } : undefined,
      fabric: this.readFabric(),
      pins: this.readPins(),
      wind: this.readWind(),
      theme: this.readTheme(),
      shadow: this.readBool("shadow", true),
      interactive: this.readBool("interactive", true),
      zoomable: this.readBool("zoomable", false),
      pinContainer: showPins ? this.pinLayerEl : null,
      onStats: this.statsCb ?? undefined,
      onLoad: (grid) => {
        this.loadedGrid = grid;
        this.dispatchEvent(new CustomEvent("knit-load", { detail: { cols: grid.cols, rows: grid.rows } }));
      },
      onError: (error) => {
        this.dispatchEvent(new CustomEvent("knit-error", { detail: { error } }));
      },
      onPinToggle: (markers) => {
        this.dispatchEvent(new CustomEvent("knit-pin-toggle", { detail: { markers } }));
      },
      onZoomChange: (zoom) => {
        this.dispatchEvent(new CustomEvent("knit-zoom", { detail: { zoom } }));
      },
    });
  }
}

export function defineKnitClothElement(tagName = "knit-cloth"): void {
  if (typeof customElements === "undefined") return;
  if (!customElements.get(tagName)) {
    customElements.define(tagName, KnitClothElement);
  }
}
