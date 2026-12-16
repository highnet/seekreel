/**
 * The shapes the tool passes around.
 *
 * These are the contract between the four halves of seekreel — config, render,
 * audio, encode — and they are written down here rather than inferred so that
 * changing the config format is a compile error in every place that reads it,
 * not a surprise twenty minutes into a render.
 */

/** Containers seekreel can write. Each one is a key of FORMATS in formats.ts. */
export type FormatName = "mp4" | "webm" | "mov" | "gif";

export interface Size {
  width: number;
  height: number;
}

export interface EncodeSettings {
  crf: number;
  preset: string;
  audioBitrate: string;
  /** Keyframe interval, in frames. */
  keyint: number;
  /** Palette size for gif variants. */
  gifColors: number;
}

/** A variant as written in a config file: everything optional but the intent. */
export interface VariantInput {
  name?: string;
  format?: FormatName;
  ratio?: string;
  size?: string;
  fit?: "contain" | "cover";
  audio?: boolean;
  fps?: number;
  background?: string;
  /** Raw ffmpeg filter strings, from before ratio/size existed. */
  scale?: string;
  pad?: string;
}

/** A variant after loadConfig has filled in the defaults and rejected mistakes. */
export interface Variant {
  name: string;
  format: FormatName;
  /** Width over height, or null to keep the render's own shape. */
  ratio: number | null;
  size: Size | null;
  fit: "contain" | "cover";
  audio: boolean;
  fps: number | null;
  background: string;
  scale: string | null;
  pad: string | null;
}

/** A JSON cue sheet, rendered by python. */
export interface CuesAudio {
  engine: "cues";
  /** Absolute path to the WAV this engine writes. */
  wav: string;
  cues: string;
}

/** A Strudel pattern, rendered offline in Chromium. */
export interface StrudelAudio {
  engine: "strudel";
  wav: string;
  pattern: string;
  /** The Strudel bundle, fetched into the project by `seekreel strudel`. */
  bundle: string;
  /** Cycles per second: the only number tying the pattern's grid to seconds. */
  cps: number;
  sampleRate: number;
  /** Normalisation target, 0 to 1. */
  peak: number;
  fadeIn: number;
  fadeOut: number;
  /** Seeds the noise voices, so two renders of one pattern are one WAV. */
  seed: number;
}

export type AudioConfig = CuesAudio | StrudelAudio;

/** A config file as written, before defaults and resolution. */
export interface ConfigInput {
  name?: string;
  stage?: string;
  /** Seconds, or "footage" to take the length of the cut footage. */
  duration?: number | "footage";
  fps?: number;
  width?: number;
  height?: number;
  out?: string;
  probe?: string;
  deliver?: string;
  readySelector?: string;
  frameTimeoutMs?: number;
  audio?: (Partial<CuesAudio> & Partial<StrudelAudio> & { engine?: string }) | null;
  background?: string;
  variants?: VariantInput[];
  encode?: Partial<EncodeSettings>;
  poster?: number | null;
  /** WebGL takes a moment to hand over a painted frame; see render.ts. */
  webgl?: boolean;
  /** Recorded video, cut into a frame sequence the stage can show. See footage.ts. */
  footage?: FootageInput | null;
}

/** How one clip enters from the one before it. */
export interface TransitionInput {
  /** An ffmpeg xfade name — fade, fadeblack, wipeleft, slideup, circleopen, zoomin… — or "cut". */
  type: string;
  /** Seconds the two clips overlap. */
  duration?: number;
}

/** One entry on the edit list. Exactly one of src, still or color says what it shows. */
export interface ClipInput {
  /** A video file, relative to the config. */
  src?: string;
  /** An image, held for `duration`. */
  still?: string;
  /** A solid colour, held for `duration`. Any ffmpeg colour. */
  color?: string;
  /** In and out points in the source, seconds. Default: the whole file. */
  from?: number;
  to?: number;
  /** Playback speed: 2 is twice as fast, 0.5 is slow motion. */
  speed?: number;
  /** Seconds to freeze on the clip's last frame. */
  hold?: number;
  /** Length of a still or colour clip. */
  duration?: number;
  /** How this clip arrives from the previous one. Default: a cut. */
  transition?: TransitionInput | string;
  /** A name the stage can find this clip by. */
  label?: string;
}

export interface FootageInput {
  /** Directory for frames and footage.json, relative to the config. */
  out?: string;
  /** cover crops to fill the frame, contain pads with `background`. */
  fit?: "cover" | "contain";
  /** JPEG quality, 2 (best) to 31. */
  quality?: number;
  /**
   * Where `seekreel dialogue` writes the conformed source audio, relative to
   * the config. Footage itself only writes pictures, so this file is how the
   * microphone comes back.
   */
  dialogue?: string;
  /** Where `seekreel faces` writes a face track. Optional; not part of build. */
  faces?: string;
  clips: ClipInput[];
}

export interface Clip {
  index: number;
  label: string;
  kind: "video" | "still" | "color";
  /** Absolute path for video and still clips; the colour for colour clips. */
  source: string;
  from: number;
  to: number | null;
  speed: number;
  hold: number;
  duration: number | null;
  transition: { type: string; duration: number };
}

export interface Footage {
  dir: string;
  fit: "cover" | "contain";
  quality: number;
  /** Absolute path of the conformed dialogue WAV. */
  dialogue: string;
  /** Absolute path of the optional face track. */
  faces: string;
  clips: Clip[];
}

/** A config after loadConfig: every path absolute, every default filled in. */
export interface Config {
  name: string;
  stage: string;
  duration: number;
  fps: number;
  width: number;
  height: number;
  out: string;
  probe: string;
  deliver: string;
  readySelector: string;
  frameTimeoutMs: number;
  audio: AudioConfig | null;
  background: string;
  variants: Variant[];
  encode: EncodeSettings;
  poster: number | null;
  webgl: boolean;
  footage: Footage | null;

  /** The directory the config file lives in. Every path resolves against it. */
  root: string;
  file: string;
  frames: number;
  stagePath: string;
  outDir: string;
  probeDir: string;
  deliverDir: string;
}

export interface Format {
  ext: string;
  /** The ffmpeg encoder name, used to check whether this build can write it. */
  encoder: string;
  audio: boolean;
  video: (config: Config) => string[];
  audioArgs: (config: Config) => string[];
}

/**
 * An error the user can fix — a bad config, a missing file, a pattern that will
 * not evaluate. These print as a message; anything else prints as a stack,
 * because anything else is this tool's bug.
 */
export interface ExpectedError extends Error {
  expected: true;
}

export function expected(message: string): ExpectedError {
  return Object.assign(new Error(message), { expected: true as const });
}
