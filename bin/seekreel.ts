#!/usr/bin/env node
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../src/config.ts";
import type { Config } from "../src/types.ts";
import { expected } from "../src/types.ts";

/*
 * The renderer and the encoder are imported when they are needed, not at
 * start-up, so that `--help`, `init` and `doctor` all work on a checkout with
 * nothing installed — which is exactly the state somebody is in when they need
 * those three.
 */
const renderer = () => import("../src/render.ts");
const encoder = () => import("../src/encode.ts");
const cutter = () => import("../src/footage.ts");

const here = path.dirname(fileURLToPath(import.meta.url));
const PACKAGE = path.resolve(here, "..");

const USAGE = `seekreel — turn an animated web page into a video, one frame at a time

Commands
  seekreel init [dir]            create a new project from the starter template
  seekreel probe <t,t,...>       render just those timestamps, into probe/
  seekreel render [a] [b]        render every frame, or only frames a..b, in place
  seekreel footage               cut the config's recorded clips into frames
  seekreel dialogue              conform source-clip audio onto that cut (python3 + ffmpeg)
  seekreel faces                 optional YuNet face track (python3 + opencv)
  seekreel audio                 render the soundtrack to a WAV file
  seekreel strudel               fetch the Strudel bundle the audio engine needs
  seekreel encode                turn frames (plus the WAV) into deliver/*.mp4
  seekreel build                 footage, dialogue, audio, render, then encode
  seekreel doctor                check Chromium, ffmpeg, python, and optional opencv

Options
  -c, --config <path>            which config to use (default: ./seekreel.config.json)
  --out <path>                   where dialogue or faces writes (optional)

Example
  seekreel init my-film && cd my-film && seekreel build
`;

function arg(argv: string[], ...names: string[]): string | null {
  for (const name of names) {
    const at = argv.indexOf(name);
    if (at !== -1 && argv[at + 1]) return argv[at + 1];
  }
  return null;
}

async function doFootage(config: Config): Promise<void> {
  if (!config.footage) throw expected("This config has no footage section to cut.");
  const started = Date.now();
  const result = await (await cutter()).cutFootage(config, {
    onClip: (clip) =>
      console.log(
        `  ${clip.label.padEnd(14)} ${clip.start.toFixed(2).padStart(7)}–${clip.end.toFixed(2).padStart(7)}s` +
          `${clip.speed !== 1 ? `  ×${clip.speed}` : ""}` +
          `${clip.transition.duration ? `  ${clip.transition.type} ${clip.transition.duration}s` : ""}`,
      ),
  });
  console.log(
    `${result.frames} frames, ${result.duration.toFixed(2)}s -> ` +
      `${path.relative(process.cwd(), config.footage.dir)} in ${Math.round((Date.now() - started) / 1000)}s`,
  );
}

function python(script: string, args: string[], asExpected = false): Promise<void> {
  return new Promise((resolve, reject) => {
    const bin = process.env.PYTHON ?? "python3";
    const child = spawn(bin, [script, ...args], { stdio: "inherit" });
    child.on("error", (error: Error) =>
      reject(expected(`Could not run ${bin}: ${error.message}. Point PYTHON at a python3 binary.`)),
    );
    child.on("close", (code) => {
      if (code === 0) resolve();
      else if (asExpected) reject(expected(`${path.basename(script)} failed.`));
      else reject(new Error(`${path.basename(script)} exited ${code}`));
    });
  });
}

/** A path flag is relative to the config file, same as every path inside it. */
function resolveAgainstRoot(config: Config, given: string | null, fallback: string): string {
  if (!given) return fallback;
  return path.resolve(config.root, given);
}

/**
 * dialogue.py shells out to ffmpeg. Hand it the same binary the rest of the
 * tool found, including ffmpeg-static when that is what `FFMPEG` is not.
 */
async function withFfmpeg(run: () => Promise<void>): Promise<void> {
  const { ffmpegPath } = await encoder();
  const previous = process.env.FFMPEG;
  const found = previous || ffmpegPath();
  // A missing ffmpeg-static binary should fall through to `ffmpeg` on PATH
  // rather than being handed to the script as a path that will not run.
  const usable = Boolean(found) && (previous != null || found === "ffmpeg" || existsSync(found));
  if (usable && found) process.env.FFMPEG = found;
  try {
    await run();
  } finally {
    if (previous === undefined) delete process.env.FFMPEG;
    else process.env.FFMPEG = previous;
  }
}

async function doDialogue(config: Config, out: string | null): Promise<void> {
  const footage = config.footage;
  if (!footage) throw expected("This config has no footage section, so there is no dialogue to conform.");
  const videos = footage.clips.filter((clip) => clip.kind === "video");
  if (videos.length === 0) {
    console.log("No video clips in the edit list, so there is no source audio to conform.");
    return;
  }
  const destination = resolveAgainstRoot(config, out, footage.dialogue);
  await withFfmpeg(() =>
    python(path.join(PACKAGE, "src/audio/dialogue.py"), [
      "--config", config.file,
      "--out", destination,
      "--footage", path.join(footage.dir, "footage.json"),
    ], true),
  );
}

async function doFaces(config: Config, out: string | null, step: string | null): Promise<void> {
  const footage = config.footage;
  if (!footage) throw expected("This config has no footage section, so there are no frames to scan for faces.");
  if (step != null && !/^[1-9]\d*$/.test(step)) {
    throw expected(`--step must be a positive integer, got ${JSON.stringify(step)}`);
  }
  const args = [
    "--footage", path.join(footage.dir, "footage.json"),
    "--out", resolveAgainstRoot(config, out, footage.faces),
  ];
  if (step) args.push("--step", step);
  await python(path.join(PACKAGE, "src/faces.py"), args, true);
}

function pythonImports(module: string): Promise<boolean> {
  const bin = process.env.PYTHON ?? "python3";
  return new Promise((resolve) => {
    const child = spawn(bin, ["-c", `import ${module}`], { stdio: "ignore" });
    child.on("error", () => resolve(false));
    child.on("close", (code) => resolve(code === 0));
  });
}

const strudelEngine = () => import("../src/audio/strudel.ts");

/*
 * Strudel, pinned. It is an 850KB bundle and it is not a dependency of this
 * package: a project renders against the version it fetched, and upgrading is
 * a decision with an audible result rather than whatever `npm install` brought
 * in this week.
 */
const STRUDEL_VERSION = "1.3.0";
const STRUDEL_URL = `https://cdn.jsdelivr.net/npm/@strudel/web@${STRUDEL_VERSION}/dist/index.mjs`;

async function doStrudelFetch(config: Config): Promise<void> {
  const target =
    config.audio?.engine === "strudel"
      ? config.audio.bundle
      : path.resolve(config.root, "strudel.mjs");

  let body: Buffer;
  try {
    const response = await fetch(STRUDEL_URL);
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
    body = Buffer.from(await response.arrayBuffer());
  } catch (error) {
    throw expected(
      `Could not fetch Strudel from ${STRUDEL_URL}: ${(error as Error).message}\n` +
        `Download it by hand and put it at ${target}.`,
    );
  }

  await writeFile(target, body);
  console.log(
    `${path.relative(process.cwd(), target)}  @strudel/web ${STRUDEL_VERSION}  ` +
      `${Math.round(body.length / 1024)}KB`,
  );
}

async function doAudio(config: Config): Promise<void> {
  if (!config.audio) {
    console.log("No audio is configured in this project, so there is nothing to render.");
    return;
  }

  if (config.audio.engine === "strudel") {
    const { renderStrudel } = await strudelEngine();
    const result = await renderStrudel(config);
    console.log(
      `${path.relative(process.cwd(), config.audio.wav)}  ${result.seconds.toFixed(0)}s  ` +
        `${result.events} events  peak ${result.peak.toFixed(3)}`,
    );
    if (result.failures.length) console.warn(`pattern errors:\n  ${result.failures.join("\n  ")}`);
    return;
  }

  await python(path.join(PACKAGE, "src/audio/render.py"), [
    "--cues", config.audio.cues,
    "--out", config.audio.wav,
  ]);
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const command = argv[0];
  if (!command || command === "-h" || command === "--help") {
    process.stdout.write(USAGE);
    return;
  }

  if (command === "init") {
    const target = path.resolve(argv.find((a, i) => i > 0 && !a.startsWith("-")) ?? ".");
    await mkdir(target, { recursive: true });
    const from = path.join(PACKAGE, "templates/starter");
    for (const entry of await readdir(from)) {
      await cp(path.join(from, entry), path.join(target, entry), { recursive: true });
    }
    console.log(
      `Scaffolded into ${target}\n\n  cd ${path.relative(process.cwd(), target) || "."}\n` +
        `  seekreel strudel   # fetch the audio engine's bundle, once\n` +
        `  seekreel build\n\n` +
        `The starter renders sound from music.strudel.js. It also ships cues.json —\n` +
        `set audio.engine to "cues" in the config to use that instead, which needs\n` +
        `python3 rather than the bundle.\n`,
    );
    return;
  }

  if (command === "doctor") {
    const browser = await renderer()
      .then(() => "playwright-core installed")
      .catch(() => "playwright-core is missing — run npm install");
    let ffmpeg = "no ffmpeg found — neither ffmpeg-static nor one on your PATH";
    let formats = null;
    try {
      const { checkEncoder, ffmpegPath } = await encoder();
      const found = await checkEncoder();
      ffmpeg = `${ffmpegPath()} — ${found.ok ? "ok, has libx264" : `found, but not usable: ${found.reason}`}`;
      formats = found.formats;
      if (!found.ok) process.exitCode = 1;
    } catch {
      process.exitCode = 1;
    }
    const opencv = await pythonImports("cv2");
    console.log(`chromium   ${process.env.CHROMIUM ?? "(auto-detected)"} — ${browser}`);
    console.log(`ffmpeg     ${ffmpeg}`);
    console.log(`python     ${process.env.PYTHON ?? "python3"} — cues audio, and dialogue (with ffmpeg)`);
    console.log(`strudel    the strudel audio engine needs no python — it renders in the same chromium`);
    console.log(`opencv     ${opencv ? "available" : "not installed"} (optional)`);
    if (formats) {
      const list = Object.entries(formats)
        .map(([name, ok]) => `${name} ${ok ? "yes" : "NO"}`)
        .join("   ");
      console.log(`formats    ${list}`);
    }
    return;
  }

  const configFile = arg(argv, "-c", "--config") ?? path.resolve("seekreel.config.json");
  let config = await loadConfig(configFile);

  if (command === "footage" || (command === "build" && config.footage)) {
    await doFootage(config);
    // The cut may have changed the film's length ("duration": "footage").
    config = await loadConfig(configFile);
    /*
     * Footage writes pictures only. When the edit list has video, conform the
     * source audio onto the same cut so the microphone is not thrown away.
     * Stills and colour cards have nothing to conform.
     */
    if (command === "build" && config.footage?.clips.some((clip) => clip.kind === "video")) {
      await doDialogue(config, null);
    }
    if (command === "footage") return;
  }

  if (command === "dialogue") return doDialogue(config, arg(argv, "--out"));
  if (command === "faces") return doFaces(config, arg(argv, "--out"), arg(argv, "--step"));

  if (config.frames === 0 && command !== "audio" && command !== "strudel") {
    throw expected(`The film is 0 frames long. Run \`seekreel footage\` first, or set a duration.`);
  }

  if (command === "probe") {
    const list = (argv[1] ?? "").split(",").map(Number).filter((n) => !Number.isNaN(n));
    if (list.length === 0) {
      throw expected("This command needs timestamps, for example: seekreel probe 1.2,4.5");
    }
    const result = await (await renderer()).renderFrames(config, { times: list });
    console.log(`${result.written} frame(s) -> ${path.relative(process.cwd(), result.dir)}`);
    if (result.errors.length) console.warn(`page errors:\n  ${result.errors.join("\n  ")}`);
    return;
  }

  if (command === "strudel") return doStrudelFetch(config);

  if (command === "audio") return doAudio(config);

  if (command === "render" || command === "build") {
    if (command === "build") await doAudio(config);
    const numbers = argv.slice(1).filter((a) => /^\d+$/.test(a)).map(Number);
    const [from = null, to = null]: (number | null)[] = numbers;
    const started = Date.now();
    const result = await (await renderer()).renderFrames(config, {
      from, to,
      onProgress: (index, last) =>
        process.stdout.write(`\r  ${index}/${last} frames`),
    });
    process.stdout.write(
      `\r  ${result.written} frames in ${Math.round((Date.now() - started) / 1000)}s` +
        `${" ".repeat(20)}\n`,
    );
    if (result.errors.length) console.warn(`page errors:\n  ${result.errors.join("\n  ")}`);
    if (command === "build") {
      const files = await (await encoder()).encode(config, {
        onVariant: (file) => console.log(`  ${path.relative(process.cwd(), file)}`),
      });
      console.log(`${files.length} file(s) in ${path.relative(process.cwd(), config.deliverDir)}`);
    }
    return;
  }

  if (command === "encode") {
    const files = await (await encoder()).encode(config, {
      onVariant: (file) => console.log(`  ${path.relative(process.cwd(), file)}`),
    });
    console.log(`${files.length} file(s) in ${path.relative(process.cwd(), config.deliverDir)}`);
    return;
  }

  throw expected(`Unknown command "${command}"\n\n${USAGE}`);
}

main().catch((error: unknown) => {
  // An expected failure is the user's problem to fix and does not need a stack;
  // anything else is this tool's problem and does.
  const isExpected = Boolean(error && typeof error === "object" && "expected" in error);
  console.error(isExpected ? `\n${(error as Error).message}\n` : error);
  process.exitCode = 1;
});
