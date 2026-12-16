"""
An optional face track for punch-ins that follow a person.

`seekreel footage` has already written one JPEG per film frame. This walks
those frames, keeps the largest face in each sample, and writes a JSON track
the stage can interpolate. It is not part of `seekreel build`: a film with no
faces in it should not have to install a detector.

    python3 faces.py --footage footage/footage.json
    python3 faces.py --footage footage/footage.json --out footage/face-track.json --step 2

Needs opencv-python. The YuNet weights are downloaded once, into src/models/,
which is gitignored — the tool stays small, and the model is fetched the
first time somebody actually asks for faces.

Sampling: every second frame when the film is 20fps or faster (the face does
not move enough in one frame to be worth a detection), every frame below that.
`--step` overrides either guess. The box is in the frame's own pixels; `label`
is the footage clip that contains `t`, the one arriving during a transition.
"""
import argparse
import json
import os
import sys
import urllib.request

MODEL_URL = (
    "https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/"
    "face_detection_yunet_2023mar.onnx"
)
MODEL_NAME = "face_detection_yunet_2023mar.onnx"
# A real download is ~230KB. Anything smaller is a failed fetch we should retry.
MODEL_MIN_BYTES = 100_000


def fail(message):
    raise SystemExit(message)


def import_cv2():
    # YuNet on a CPU build logs a harmless "targets are not supported" warning
    # from the graph engine. The detections are fine; the log line is not.
    os.environ.setdefault("OPENCV_LOG_LEVEL", "ERROR")
    try:
        import cv2
    except ImportError:
        fail(
            "seekreel faces needs opencv-python, which is optional and not installed.\n"
            "Install it with:\n"
            "  pip install opencv-python\n"
            "Then run `seekreel faces` again."
        )
    if not hasattr(cv2, "FaceDetectorYN"):
        fail(
            "opencv-python is installed, but this build has no FaceDetectorYN.\n"
            "Upgrade it with:\n"
            "  pip install -U opencv-python"
        )
    try:
        cv2.utils.logging.setLogLevel(cv2.utils.logging.LOG_LEVEL_ERROR)
    except Exception:
        pass
    return cv2


def model_path():
    here = os.path.dirname(os.path.abspath(__file__))
    return os.path.join(here, "models", MODEL_NAME)


def ensure_model():
    path = model_path()
    if os.path.isfile(path) and os.path.getsize(path) >= MODEL_MIN_BYTES:
        return path
    os.makedirs(os.path.dirname(path), exist_ok=True)
    print(f"Fetching YuNet → {path}", flush=True)
    tmp = path + ".part"
    try:
        request = urllib.request.Request(MODEL_URL, headers={"User-Agent": "seekreel"})
        with urllib.request.urlopen(request, timeout=60) as response, open(tmp, "wb") as handle:
            while True:
                chunk = response.read(64 * 1024)
                if not chunk:
                    break
                handle.write(chunk)
    except Exception as error:
        if os.path.exists(tmp):
            os.remove(tmp)
        fail(
            f"Could not download YuNet from {MODEL_URL}: {error}\n"
            f"Save that file yourself at {path} and run `seekreel faces` again."
        )
    if os.path.getsize(tmp) < MODEL_MIN_BYTES:
        os.remove(tmp)
        fail(f"The YuNet download at {path} looks incomplete. Delete it and run `seekreel faces` again.")
    os.replace(tmp, path)
    return path


def round4(n):
    return round(float(n), 4)


def round2(n):
    return round(float(n), 2)


def label_at(clips, t):
    """The clip on screen at t. During a transition, the one arriving."""
    found = None
    for clip in clips:
        if t + 1e-6 >= float(clip.get("start") or 0):
            found = clip.get("label")
    return found


def multiple_of_32(n):
    """YuNet rejects an input size that is not a multiple of 32."""
    snapped = max(32, int(round(n / 32.0)) * 32)
    return snapped


def detect_best(cv2, detector, image, frame_w, frame_h):
    height, width = image.shape[:2]
    in_w = multiple_of_32(width)
    in_h = multiple_of_32(height)
    view = image if (in_w, in_h) == (width, height) else cv2.resize(image, (in_w, in_h))
    detector.setInputSize((in_w, in_h))
    _retval, faces = detector.detect(view)
    if faces is None or len(faces) == 0:
        return None
    best = max(faces, key=lambda face: float(face[2]) * float(face[3]))
    sx = frame_w / float(in_w)
    sy = frame_h / float(in_h)
    x = float(best[0]) * sx
    y = float(best[1]) * sy
    w = float(best[2]) * sx
    h = float(best[3]) * sy
    return {
        "x": round2(x),
        "y": round2(y),
        "w": round2(w),
        "h": round2(h),
        "area": round2(w * h),
        "score": round4(best[-1]),
    }


def show_path(path):
    try:
        return os.path.relpath(path)
    except ValueError:
        return path


def track(footage_path, out_path, step):
    footage_path = os.path.abspath(footage_path)
    if os.path.isdir(footage_path):
        footage_path = os.path.join(footage_path, "footage.json")
    if not os.path.isfile(footage_path):
        fail(f"No footage index at {footage_path}. Run `seekreel footage` first.")
    with open(footage_path, encoding="utf-8") as handle:
        footage = json.load(handle)

    fps = float(footage.get("fps") or 0)
    width = int(footage.get("width") or 0)
    height = int(footage.get("height") or 0)
    frames = int(footage.get("frames") or 0)
    if not fps > 0 or width <= 0 or height <= 0 or frames <= 0:
        fail(f"{footage_path} has no frames to scan. Run `seekreel footage` first.")

    if step is None:
        step = 2 if fps >= 20 else 1
    if step < 1:
        fail(f"--step must be a positive integer, got {step}")

    frames_dir = os.path.join(os.path.dirname(footage_path), "frames")
    if not os.path.isdir(frames_dir):
        fail(f"No frames at {frames_dir}. Run `seekreel footage` first.")

    if out_path is None:
        out_path = os.path.join(os.path.dirname(footage_path), "face-track.json")
    elif not os.path.isabs(out_path):
        out_path = os.path.join(os.path.dirname(footage_path), out_path)

    cv2 = import_cv2()
    weights = ensure_model()
    # 0.6 rather than the library default of 0.9: a face small in a screen
    # recording is still the face a punch-in should follow.
    detector = cv2.FaceDetectorYN.create(weights, "", (multiple_of_32(width), multiple_of_32(height)), 0.6, 0.3, 5000)

    clips = footage.get("clips") or []
    points = []
    sampled = list(range(0, frames, step))
    for n, i in enumerate(sampled):
        file = os.path.join(frames_dir, f"{i:05d}.jpg")
        if not os.path.isfile(file):
            fail(f"Missing frame {file}. Run `seekreel footage` again.")
        image = cv2.imread(file)
        if image is None:
            fail(f"Could not read {file}.")
        t = i / fps
        hit = detect_best(cv2, detector, image, width, height)
        if hit is not None:
            hit.update({"i": i, "t": round4(t), "label": label_at(clips, t)})
            points.append(hit)
        if len(sampled) > 40 and (n % 25 == 0 or n + 1 == len(sampled)):
            print(f"\r  {n + 1}/{len(sampled)} frames", end="", flush=True)

    if len(sampled) > 40:
        print("\r" + " " * 24 + "\r", end="")

    payload = {
        "fps": fps,
        "width": width,
        "height": height,
        "step": step,
        "count": len(points),
        "points": points,
    }
    directory = os.path.dirname(os.path.abspath(out_path))
    if directory:
        os.makedirs(directory, exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as handle:
        json.dump(payload, handle, indent=2)
        handle.write("\n")
    print(f"{show_path(out_path)}  {len(points)} faces  step {step}  {frames} frames")


def main():
    parser = argparse.ArgumentParser(description="Write a YuNet face track for a seekreel footage cut.")
    parser.add_argument("--footage", required=True, help="footage.json, or the directory that contains it")
    parser.add_argument("--out", default=None)
    parser.add_argument("--step", type=int, default=None)
    args = parser.parse_args()
    track(args.footage, args.out, args.step)


if __name__ == "__main__":
    main()
