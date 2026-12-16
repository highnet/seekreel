"""
Conform source-clip audio onto the footage edit list.

`seekreel footage` writes one JPEG per frame and drops the sound. The
microphone is still in the source files; this puts it on the same cut the
pictures landed on. Each video clip is trimmed, sped, held and faded, then
mixed into one stereo 48 kHz WAV that is the length of the film and already
sits on the film clock — a cue track at 0 lines it up.

    python3 dialogue.py --config seekreel.config.json
    python3 dialogue.py --config seekreel.config.json --out audio/dialogue.wav

Paths are relative to the config file. `--footage` may be a footage.json or
the directory that contains one; the default is the config's `footage.out`.

The picture's transition is an overlap, so the fade is a short edge on a cut
(enough that the splice does not click) and runs for the transition itself
when two clips share time. The hold is silence after that fade: the frame is
frozen, the line has finished. Peak level is brought down to about 0.9 when
the sum would exceed it, and left alone when it would not.

seekreel does not duck a score under this file. Mix it yourself.
"""
import argparse
import array
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import wave

SR = 48000
PEAK = 0.9
# Long enough to hide a hard splice, short enough to leave a consonant intact.
EDGE = 0.02
# atempo on older ffmpeg refuses anything outside this. Chain until it fits.
ATEMPO_MIN = 0.5
ATEMPO_MAX = 2.0


def fail(message):
    raise SystemExit(message)


def ffmpeg_bin():
    return os.environ.get("FFMPEG") or "ffmpeg"


def run(cmd):
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True)
    except FileNotFoundError:
        fail(
            f"Could not run ffmpeg ({cmd[0]}). Install it, or set FFMPEG=/path/to/ffmpeg."
        )
    if proc.returncode != 0:
        tail = (proc.stderr or "").strip()[-1500:]
        fail(f"ffmpeg exited {proc.returncode}\n{tail}")
    return proc


def probe_media(path):
    """Duration in seconds, and whether the file has an audio stream.

    ffmpeg writes both to stderr and exits 1 when it is only asked to look,
    which is not a failure.
    """
    bin = ffmpeg_bin()
    try:
        proc = subprocess.run([bin, "-hide_banner", "-i", path], capture_output=True, text=True)
    except FileNotFoundError:
        fail(f"Could not run ffmpeg ({bin}). Install it, or set FFMPEG=/path/to/ffmpeg.")
    text = proc.stderr or ""
    duration = None
    match = re.search(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)", text)
    if match:
        hours, minutes, seconds = match.groups()
        duration = int(hours) * 3600 + int(minutes) * 60 + float(seconds)
    has_audio = re.search(r"Stream #\d+:\d+.*Audio:", text) is not None
    return duration, has_audio


def atempo_chain(speed):
    """Factors inside [0.5, 2] whose product is `speed`.

    One atempo cannot go past that window. 4× is two of them; 0.25× is two
    the other way. 1× is no filter at all.
    """
    if not speed > 0:
        fail(f"speed must be positive, got {speed}")
    factors = []
    remaining = float(speed)
    while remaining > ATEMPO_MAX + 1e-9:
        factors.append(ATEMPO_MAX)
        remaining /= ATEMPO_MAX
    while remaining < ATEMPO_MIN - 1e-9:
        factors.append(ATEMPO_MIN)
        remaining /= ATEMPO_MIN
    if abs(remaining - 1.0) > 1e-4:
        remaining = min(ATEMPO_MAX, max(ATEMPO_MIN, remaining))
        factors.append(remaining)
    return factors


def fmt(n):
    return f"{n:.6f}".rstrip("0").rstrip(".")


def load_json(path, what):
    if not os.path.isfile(path):
        fail(f"No {what} at {path}.")
    try:
        with open(path, encoding="utf-8") as handle:
            return json.load(handle)
    except json.JSONDecodeError as error:
        fail(f"{path} is not valid JSON: {error}")


def resolve(root, value):
    if os.path.isabs(value):
        return value
    return os.path.join(root, value)


def clip_label(raw, index):
    label = raw.get("label")
    return label if isinstance(label, str) and label else f"clip{index}"


def fade_len(want, content):
    """A fade that fits in the clip: at least the soft edge, at most half."""
    if content <= 0:
        return 0.0
    return min(max(want, 0.0), content / 2.0)


def render_clip(bin, src, start_at, end_at, speed, hold, fade_in, fade_out, dest):
    """atrim → atempo → fades → apad → stereo 48 kHz.

    Fades sit on the sped picture, before the hold, so the freeze is silence
    and the last word eases out instead of clicking into it.
    """
    filters = [f"atrim=start={fmt(start_at)}"]
    if end_at is not None:
        filters[0] += f":end={fmt(end_at)}"
    # atrim keeps the source timestamps. Everything after this expects 0.
    filters.append("asetpts=PTS-STARTPTS")
    filters.extend(f"atempo={fmt(factor)}" for factor in atempo_chain(speed))
    content = None
    if end_at is not None:
        content = (end_at - start_at) / speed
    if fade_in > 0.001:
        filters.append(f"afade=t=in:st=0:d={fmt(fade_in)}:curve=qsin")
    if fade_out > 0.001 and content is not None and content > fade_out:
        filters.append(f"afade=t=out:st={fmt(content - fade_out)}:d={fmt(fade_out)}:curve=qsin")
    if hold > 0.001:
        filters.append(f"apad=pad_dur={fmt(hold)}")
    filters.append("aformat=sample_fmts=fltp:sample_rates=48000")
    run([
        bin, "-hide_banner", "-loglevel", "error", "-y",
        "-i", src,
        "-map", "0:a:0",
        "-af", ",".join(filters),
        "-ac", "2",
        "-ar", str(SR),
        "-c:a", "pcm_s16le",
        dest,
    ])


def read_stereo(path):
    with wave.open(path, "rb") as handle:
        channels = handle.getnchannels()
        width = handle.getsampwidth()
        rate = handle.getframerate()
        if channels != 2 or width != 2 or rate != SR:
            fail(
                f"{path} came out as {channels}ch {rate} Hz {width * 8}-bit, "
                f"not stereo {SR} Hz 16-bit."
            )
        frames = handle.readframes(handle.getnframes())
    count = len(frames) // 4
    unpacked = array.array("h")
    unpacked.frombytes(frames)
    if sys.byteorder != "little":
        unpacked.byteswap()
    left = [unpacked[i] / 32768.0 for i in range(0, count * 2, 2)]
    right = [unpacked[i] / 32768.0 for i in range(1, count * 2, 2)]
    return left, right


def write_wav(path, left, right):
    peak = 0.0
    for sample in left:
        peak = max(peak, abs(sample))
    for sample in right:
        peak = max(peak, abs(sample))
    gain = (PEAK / peak) if peak > PEAK else 1.0
    scale = 32767.0 * gain
    interleaved = array.array("h")
    for i in range(len(left)):
        l = int(max(-32768, min(32767, round(left[i] * scale))))
        r = int(max(-32768, min(32767, round(right[i] * scale))))
        interleaved.append(l)
        interleaved.append(r)
    if sys.byteorder != "little":
        interleaved.byteswap()
    directory = os.path.dirname(os.path.abspath(path))
    if directory:
        os.makedirs(directory, exist_ok=True)
    with wave.open(path, "wb") as handle:
        handle.setnchannels(2)
        handle.setsampwidth(2)
        handle.setframerate(SR)
        handle.writeframes(interleaved.tobytes())
    return peak, gain


def show_path(path):
    try:
        return os.path.relpath(path)
    except ValueError:
        return path


def line_for(label, start, end, speed, hold):
    extra = ""
    if abs(speed - 1.0) > 1e-6:
        extra += f"  ×{fmt(speed)}"
    if hold > 1e-6:
        extra += f"  hold {fmt(hold)}s"
    return f"  {label:<14} {start:7.2f}–{end:7.2f}s{extra}"


def conform(config_path, out_path, footage_path):
    root = os.path.dirname(os.path.abspath(config_path))
    config = load_json(config_path, "config")
    footage_cfg = config.get("footage")
    if not isinstance(footage_cfg, dict) or not isinstance(footage_cfg.get("clips"), list):
        fail("This config has no footage.clips to conform.")
    raw_clips = footage_cfg["clips"]

    if footage_path is None:
        out_dir = footage_cfg.get("out") or "footage"
        footage_path = resolve(root, os.path.join(out_dir, "footage.json"))
    else:
        footage_path = resolve(root, footage_path)
        if os.path.isdir(footage_path):
            footage_path = os.path.join(footage_path, "footage.json")
    if not os.path.isfile(footage_path):
        fail(f"No footage index at {footage_path}. Run `seekreel footage` first.")
    footage = load_json(footage_path, "footage index")
    placed_clips = footage.get("clips") or []
    if len(placed_clips) != len(raw_clips):
        fail(
            f"The edit list has {len(raw_clips)} clips but {footage_path} has {len(placed_clips)}. "
            "Run `seekreel footage` again so the cut matches the config."
        )

    if out_path is None:
        out_path = footage_cfg.get("dialogue") or os.path.join("audio", "dialogue.wav")
    out_path = resolve(root, out_path)

    duration = float(footage.get("duration") or 0)
    total = int(round(duration * SR))
    if total <= 0:
        fail("The footage cut is empty. Run `seekreel footage` first.")

    bin = ffmpeg_bin()
    probed = {}
    left = [0.0] * total
    right = [0.0] * total
    placed = 0
    work = tempfile.mkdtemp(prefix="seekreel-dialogue-")
    try:
        for index, raw in enumerate(raw_clips):
            if not isinstance(raw, dict) or raw.get("src") is None:
                continue
            label = clip_label(raw, index)
            entry = placed_clips[index]
            if entry.get("label") != label:
                fail(
                    f'Clip {index} is "{label}" in the config and "{entry.get("label")}" in the cut. '
                    "Run `seekreel footage` again."
                )
            src = resolve(root, raw["src"])
            if not os.path.isfile(src):
                fail(f'Clip "{label}": source not found: {src}')
            if src not in probed:
                probed[src] = probe_media(src)
            media_duration, has_audio = probed[src]
            if not has_audio:
                print(f"  {label:<14} (no audio in {os.path.basename(src)})")
                continue

            start_at = float(raw["from"]) if raw.get("from") is not None else 0.0
            end_at = float(raw["to"]) if raw.get("to") is not None else None
            speed = float(raw["speed"]) if raw.get("speed") is not None else 1.0
            hold = float(raw["hold"]) if raw.get("hold") is not None else 0.0
            if not speed > 0:
                fail(f'Clip "{label}": speed must be positive')
            if end_at is None:
                if media_duration is None:
                    fail(f'Clip "{label}": the source has no duration, so give it a `to`.')
                end_at = media_duration
            if not end_at > start_at:
                fail(f'Clip "{label}": to must be after from')

            content = (end_at - start_at) / speed
            arrival = float((entry.get("transition") or {}).get("duration") or 0)
            departure = 0.0
            if index + 1 < len(placed_clips):
                departure = float((placed_clips[index + 1].get("transition") or {}).get("duration") or 0)
            # The hold is silence at the tail. A transition that fits inside it
            # never reaches the words, so the speech only needs the soft edge.
            fade_in = fade_len(max(EDGE, arrival), content)
            fade_out = fade_len(max(EDGE, departure - hold), content)

            dest = os.path.join(work, f"{index:03d}.wav")
            try:
                render_clip(bin, src, start_at, end_at, speed, hold, fade_in, fade_out, dest)
            except SystemExit as error:
                fail(f'Clip "{label}": {error}')

            add_l, add_r = read_stereo(dest)
            at = int(round(float(entry["start"]) * SR))
            for i, sample in enumerate(add_l):
                j = at + i
                if 0 <= j < total:
                    left[j] += sample
                    right[j] += add_r[i]
            print(line_for(label, float(entry["start"]), float(entry["end"]), speed, hold))
            placed += 1
    finally:
        shutil.rmtree(work, ignore_errors=True)

    if placed == 0:
        print("No audio streams in the video clips, so no dialogue was written.")
        return

    peak, gain = write_wav(out_path, left, right)
    limited = "  (limited)" if gain < 1 else ""
    noun = "clip" if placed == 1 else "clips"
    print(f"{show_path(out_path)}  {duration:.2f}s  {placed} {noun}  peak {peak:.3f}{limited}")


def main():
    parser = argparse.ArgumentParser(description="Conform source-clip audio onto a seekreel footage cut.")
    parser.add_argument("--config", required=True)
    parser.add_argument("--out", default=None)
    parser.add_argument("--footage", default=None)
    args = parser.parse_args()
    conform(args.config, args.out, args.footage)


if __name__ == "__main__":
    main()
