# examples/lottie-reveal

Three seconds of Lottie: a ring draws itself, a diamond mark spins and scales
in, and a bar slides up underneath. The animation is `logo.json`, written by
hand — shapes only, no images, no fonts — at 30 fps over 90 frames.

```sh
sh examples/lottie-reveal/setup.sh        # lottie-web, fetched
seekreel build -c examples/lottie-reveal/seekreel.config.json
```

## What makes it work

**It never plays.** `autoplay: false`, no `play()`, no `setSpeed()`. Once the
animation fires `DOMLoaded`, the stage converts `t` to a frame with the
animation's own rate (`animationData.fr`), clamps it to `totalFrames - 1`, and
calls `anim.goToAndStop(frame, true)`. The `true` says "frames"; without it the
first argument is milliseconds. Then it sets `data-seekreel-ready`.

**The SVG renderer.** It is plain DOM, so the config needs no `"webgl"` flag,
and rendering one timestamp twice gives the same PNG byte for byte.

**`fetch` works** because seekreel serves the stage over loopback, so
`logo.json` sits beside the stage and is loaded at runtime.

## Where to take it

Swap `logo.json` for your own export. To recolour or retitle it, edit
`animationData` before `loadAnimation`. A `.lottie` file is a zip: unzip it and
use the JSON inside. Any images or fonts it references must live in this folder.
