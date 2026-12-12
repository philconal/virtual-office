#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/out/kit/items"
gt="npx -y @gltf-transform/cli@4"
before=0 after=0
for src in */*.glb; do
  case "$src" in *.ktx2.glb) continue ;; esac
  out="${src%.glb}.ktx2.glb"
  $gt png "$src" "$out" --formats webp
  $gt etc1s "$out" "$out" --resize 1024 --quality 64
  grep -q KHR_texture_basisu "$out" || { rm "$out"; continue; }
  $gt draco "$out" "$out"
  before=$((before + $(wc -c < "$src")))
  after=$((after + $(wc -c < "$out")))
done
echo "GLB total: $((before / 1024)) KB -> KTX2 GLB total: $((after / 1024)) KB"
