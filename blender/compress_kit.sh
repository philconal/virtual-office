#!/usr/bin/env bash
set -euo pipefail
command -v ktx >/dev/null || { echo "compress_kit.sh: 'ktx' from KTX-Software (https://github.com/KhronosGroup/KTX-Software/releases) must be on PATH" >&2; exit 1; }
cd "$(dirname "$0")/out/kit/items"
gt="npx -y @gltf-transform/cli@4.5.1"
before=0 after=0
for src in */*.glb; do
  case "$src" in *.ktx2.glb) continue ;; esac
  out="${src%.glb}.ktx2.glb" tmp="${src%.glb}.tmp.glb"
  rm -f "$out"
  $gt png "$src" "$tmp" --formats webp --slots '!normalTexture'
  $gt etc1s "$tmp" "$tmp" --slots '!normalTexture' --quality 64
  $gt draco "$tmp" "$tmp"
  if grep -q KHR_texture_basisu "$tmp" && [ "$(wc -c < "$tmp")" -lt "$(wc -c < "$src")" ]; then
    before=$((before + $(wc -c < "$src")))
    after=$((after + $(wc -c < "$tmp")))
    mv "$tmp" "$out"
  else
    rm "$tmp"
  fi
done
echo "GLB total: $((before / 1024)) KB -> KTX2 GLB total: $((after / 1024)) KB"
