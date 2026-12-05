#!/bin/sh
# lottie-web, fetched. The animation itself (logo.json) is committed.
set -e
D="$(cd "$(dirname "$0")" && pwd)"
sh "$D/fetch-lottie.sh"
echo
echo "Ready. From the repo root:"
echo "  seekreel build -c examples/lottie-reveal/seekreel.config.json"
