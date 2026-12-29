# Pocket 16

**Play:** <https://asifsatt.github.io/pocket16-ios-web/>

A Super Nintendo player for iPhone and iPad that runs in the browser. Host the folder on any HTTPS static host (GitHub Pages works), open it in Safari, and choose Share, Add to Home Screen.

No games are included. You open your own `.zip`, `.sfc` or `.smc` file; it and its saves stay in the browser's storage on that device.

## Graphics modes

- **Original**: the game's own pixels at its own 50 or 60 pictures a second.
- **HD**: smooth outlines at screen resolution, and smoother motion at about 60 pictures a second.
- **Enhanced**: HD plus extra shades, depth shadows, light and glow, with motion up to the display's rate (120 at most).

The game never runs faster. For each game frame the core draws three in-between pictures with scrolling and sprites part-way (`src/snes9x.patch`); emulation is unaffected. Unlimited lives (Super Mario World only) is on by default and can be turned off in the menu.

## Files

- `video.js`: the three graphics modes (WebGL 2)
- `index.html`, `style.css`, `app.js`: the launcher, touch controls, sound and saves
- `core.js`: [libretro/snes9x](https://github.com/libretro/snes9x) compiled to WebAssembly by `tools/build-core.sh`, with `src/shim.c` as its frontend
- `sw.js`: offline copy

Keyboard: arrows, Z = B, X = A, A = Y, S = X, Q/W = L/R, Enter = Start, Shift = Select, Esc = menu.

Snes9x is free for personal, non-commercial use only: see `LICENSE-snes9x.txt`.
