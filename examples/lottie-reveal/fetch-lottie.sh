#!/bin/sh
# lottie-web, fetched rather than vendored. The SVG-only player build: smaller
# than the full one, and the SVG renderer is the one a stage should use.
set -e
D="$(cd "$(dirname "$0")" && pwd)"
V=5.12.2
curl -fsSL -o "$D/lottie_svg.min.js" "https://cdn.jsdelivr.net/npm/lottie-web@$V/build/player/lottie_svg.min.js"
echo "lottie-web $V in $D"
