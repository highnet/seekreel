/**
 * Types for the browser-side stage helpers served at /_seekreel/stage.js.
 *
 * The implementation is JavaScript because it runs in a page; this is how a
 * TypeScript stage — one going through a bundler — still gets to see it.
 */

export declare function time(): number;
export declare function span(a: number, b: number, t?: number): number;
export declare function frame(fps: number, t?: number): number;
export declare function markReady(): void;
export declare function markReadyWhenLoaded(): Promise<void>;

export interface ReactHandles {
  /** A root from react-dom/client's createRoot. */
  root: { render: (element: unknown) => void };
  /** react-dom's flushSync. Required: React 19 will not commit without it. */
  flushSync: (callback: () => void) => void;
}

export declare function renderReact(
  handles: ReactHandles,
  element: unknown,
  options?: { ready?: boolean },
): void;

export declare function ease(k: number): number;
export declare function shown(a: number, b: number, fade?: number, t?: number): number;

export interface FootageClip {
  index: number;
  label: string;
  kind: "video" | "still" | "color";
  start: number;
  end: number;
  from: number;
  to: number | null;
  speed: number;
  hold: number;
  transition: { type: string; duration: number };
}

export interface LoadedFootage {
  fps: number;
  width: number;
  height: number;
  frames: number;
  duration: number;
  clips: FootageClip[];
  frameAt(t?: number): number;
  url(t?: number): string;
  image(t?: number): Promise<HTMLImageElement>;
  clip(t?: number): FootageClip;
  byLabel(label: string): FootageClip | undefined;
  toFilm(label: string, sourceSeconds: number): number | null;
}

export declare function loadFootage(dir?: string): Promise<LoadedFootage>;

/** Cel clock: `Math.floor(t * fps + 1e-6) / fps`. Default 12fps. */
export declare function onTwos(t?: number, fps?: number): number;

export interface PunchPoint {
  t: number;
  x: number;
  y: number;
  /** Overrides the options' scale for this punch only. */
  scale?: number;
  lead?: number;
  hold?: number;
  /** Seconds the ease in and out takes, not an easing function. */
  ease?: number;
  /** While this punch is the active one, aim at follow(t) instead of x, y. */
  follow?: (t: number) => { x: number; y: number } | null | undefined;
}

export interface PunchOptions {
  scale?: number;
  lead?: number;
  hold?: number;
  ease?: number;
  t?: number;
  /** Used for whichever punch is active, unless the point has its own follow. */
  follow?: (t: number) => { x: number; y: number } | null | undefined;
}

export declare function punchIn(points: PunchPoint[], options?: PunchOptions): string;

export interface Boil {
  x: number;
  y: number;
  /** Degrees. */
  rot: number;
  /** Line-weight wobble. plateJitter does not apply it. */
  fat: number;
}

export declare function boil(t?: number, seed?: number, fps?: number): Boil;

/** CSS `translate(...) rotate(...)` from boil, scaled by amount. */
export declare function plateJitter(t?: number, seed?: number, amount?: number, fps?: number): string;

/**
 * A caption placed on the film clock, or against a footage clip.
 * No label: `start`/`end` are film seconds. `src0`/`src1` are source seconds.
 * `rel0`/`rel1` are offsets from the clip start, or from the end of its
 * transition when `afterArrive` is set.
 */
export interface CaptionCue {
  start?: number;
  end?: number;
  label?: string;
  src0?: number;
  src1?: number;
  rel0?: number;
  rel1?: number;
  afterArrive?: boolean;
}

export interface CaptionFilm {
  clips?: FootageClip[];
  byLabel?(label: string): FootageClip | undefined;
}

export declare function captionWindow(film: CaptionFilm, cap: CaptionCue): { start: number; end: number };

export declare function captionOpacity(film: CaptionFilm, cap: CaptionCue, fade?: number, t?: number): number;

export declare function captionAt<C extends CaptionCue>(cues: C[], t?: number, film?: CaptionFilm | null): C | null;

export interface FacePoint {
  i: number;
  t: number;
  /** Box corner, in frame pixels. faceAt returns the centre instead. */
  x: number;
  y: number;
  w: number;
  h: number;
  area: number;
  score: number;
  label: string | null;
}

/** Interpolated face. `x` and `y` are the centre. */
export interface FaceHit {
  x: number;
  y: number;
  w: number;
  h: number;
  label: string | null;
}

export declare function faceAt(points: FacePoint[], t?: number): FaceHit | null;

export interface LoadedFaceTrack {
  fps: number;
  width: number;
  height: number;
  step: number;
  count: number;
  points: FacePoint[];
  at(t?: number): FaceHit | null;
}

export declare function loadFaceTrack(url?: string): Promise<LoadedFaceTrack>;

export interface Glyph {
  ch: string;
  /** SVG path data, baseline at y = 0. */
  d: string;
  x: number;
  width: number;
}

export interface GlyphLayout {
  glyphs: Glyph[];
  width: number;
  height: number;
  /** Translate paths by this so the em box starts at y = 0. */
  baseline: number;
}

/** The slice of an opentype.js Font this helper actually calls. */
export interface GlyphFont {
  unitsPerEm: number;
  ascender?: number;
  descender?: number;
  charToGlyph(char: string): {
    advanceWidth?: number;
    getPath(x: number, y: number, fontSize: number): { toPathData(decimals?: number): string };
  };
  getKerningValue?(left: unknown, right: unknown): number;
}

export declare function layoutGlyphs(font: GlyphFont, text: string, fontSize: number): GlyphLayout;
