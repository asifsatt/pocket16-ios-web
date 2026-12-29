#!/bin/sh
# Rebuilds core.js. Needs git and an activated Emscripten SDK (emcc on PATH).
# Usage: tools/build-core.sh [existing snes9x checkout]
set -e
ROOT=$(cd "$(dirname "$0")/.." && pwd)
REV=af870e0e46e02c64818d02db221040cc06d4aafc
S9X=${1:-$ROOT/build/snes9x}
if [ ! -d "$S9X" ]; then
  git init -q "$S9X"
  git -C "$S9X" fetch -q --depth 1 https://github.com/libretro/snes9x.git $REV
  git -C "$S9X" checkout -q FETCH_HEAD
fi
# In-between frame rendering
if ! grep -q P16 "$S9X/gfx.cpp"; then git -C "$S9X" apply "$ROOT/src/snes9x.patch"; fi
(cd "$S9X/libretro" && emmake make -j"$(nproc)" platform=emscripten)
LIB=$(mktemp -d)/libsnes9x.a
cp "$S9X/libretro/snes9x_libretro_emscripten.bc" "$LIB"
LRC=$S9X/libretro/libretro-common
# RetroArch normally supplies these helpers to a statically linked core.
COMMON=$(for f in compat/compat_posix_string compat/compat_strcasestr compat/compat_strl compat/fopen_utf8 \
  encodings/encoding_utf encodings/encoding_crc32 encodings/encoding_deflate file/file_path file/file_path_io streams/file_stream streams/file_stream_transforms \
  string/stdstring time/rtime vfs/vfs_implementation; do [ -f "$LRC/$f.c" ] && echo "$LRC/$f.c"; done)
emcc -O3 -I"$S9X/libretro" -I"$LRC/include" "$ROOT/src/shim.c" $COMMON "$LIB" -lc++ -lc++abi -o "$ROOT/core.js" \
  -sMODULARIZE -sEXPORT_NAME=SnesCore -sSINGLE_FILE -sENVIRONMENT=web,node \
  -sALLOW_MEMORY_GROWTH -sINITIAL_MEMORY=64MB -sSTACK_SIZE=1MB -sFILESYSTEM=0 \
  -sEXPORTED_FUNCTIONS=_malloc,_free -sEXPORTED_RUNTIME_METHODS=HEAPU8,HEAP16
ls -l "$ROOT/core.js"
