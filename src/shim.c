/* Small libretro frontend: exposes the Snes9x core to JavaScript. */
#include <emscripten.h>
#include <stdarg.h>
#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include "libretro.h"

#define API EMSCRIPTEN_KEEPALIVE
#define AUDIO_FRAMES 8192

/* from src/snes9x.patch */
void p16_enable(int on);
void p16_cut(void);
int p16_ready(void);
const uint16_t *p16_screen(int k);
const uint8_t *p16_depth(int k);

static uint32_t fb[4][604 * 512]; /* three in-between frames, then the real one */
static int fb_n = 1;
static int fb_w = 256, fb_h = 224, fb_new;
static int16_t audio[AUDIO_FRAMES * 2];
static int audio_n;
static uint32_t pad;
static struct retro_system_av_info av;
static enum retro_pixel_format fmt = RETRO_PIXEL_FORMAT_0RGB1555;
static int loaded;

static bool environ_cb(unsigned cmd, void *data) {
  switch (cmd) {
  case RETRO_ENVIRONMENT_SET_PIXEL_FORMAT:
    fmt = *(const enum retro_pixel_format *)data;
    return fmt == RETRO_PIXEL_FORMAT_RGB565;
  case RETRO_ENVIRONMENT_GET_CAN_DUPE:
    *(bool *)data = true;
    return true;
  }
  return false;
}

/* Alpha carries the layer: 0 backdrop, 1 far, 2 near, 3 sprite, 4 in front of everything (score, text). */
static uint8_t layer[256];
static void layers(void) {
  for (int z = 0; z < 256; z++) {
    int l = z == 36 || z == 40 || z == 44 || z == 48 ? 3 : z >= 49 ? 4 : z == 47 || z == 43 ? 2 : z >= 34 ? 1 : 0;
    layer[z] = l * 60;
  }
}
static void convert(uint32_t *out, const uint16_t *in, const uint8_t *z, unsigned w, unsigned h, size_t step) {
  for (unsigned y = 0; y < h; y++, in += step, z += z ? step : 0)
    for (unsigned x = 0; x < w; x++) {
      uint32_t p = in[x], r = p >> 11, g = (p >> 5) & 63, b = p & 31;
      *out++ = (uint32_t)(z ? layer[z[x]] : 240) << 24 | (b << 3 | b >> 2) << 16 | (g << 2 | g >> 4) << 8 | (r << 3 | r >> 2);
    }
}
static void video_cb(const void *data, unsigned w, unsigned h, size_t pitch) {
  if (!data || w > 604 || h > 512) return;
  const uint16_t *s = data;
  ptrdiff_t off = s - p16_screen(-1);
  int plain = w == 256 && h <= 240 && off >= 0 && off < 1024 * 64;
  convert(fb[3], s, plain ? p16_depth(-1) + off : NULL, w, h, pitch / 2);
  fb_n = 1;
  if (plain && p16_ready()) {
    for (int k = 0; k < 3; k++) convert(fb[k], p16_screen(k) + off, p16_depth(k) + off, w, h, pitch / 2);
    fb_n = 4;
  }
  fb_w = w; fb_h = h; fb_new = 1;
}

static size_t audio_batch_cb(const int16_t *d, size_t n) {
  size_t room = AUDIO_FRAMES - audio_n, k = n < room ? n : room;
  memcpy(audio + audio_n * 2, d, k * 4);
  audio_n += k;
  return n;
}
static void audio_cb(int16_t l, int16_t r) { int16_t s[2] = {l, r}; audio_batch_cb(s, 1); }
static void poll_cb(void) {}
static int16_t input_cb(unsigned port, unsigned dev, unsigned idx, unsigned id) {
  return port == 0 && (dev & 0xff) == RETRO_DEVICE_JOYPAD && id < 16 ? (pad >> id) & 1 : 0;
}

API void core_init(void) {
  retro_set_environment(environ_cb);
  retro_set_video_refresh(video_cb);
  retro_set_audio_sample(audio_cb);
  retro_set_audio_sample_batch(audio_batch_cb);
  retro_set_input_poll(poll_cb);
  retro_set_input_state(input_cb);
  retro_init();
  layers();
}
API int core_load(const uint8_t *rom, int size) {
  if (loaded) { retro_unload_game(); loaded = 0; }
  struct retro_game_info g = {"game.sfc", rom, (size_t)size, NULL};
  if (!retro_load_game(&g)) return 0;
  retro_set_controller_port_device(0, RETRO_DEVICE_JOYPAD);
  retro_get_system_av_info(&av);
  p16_cut();
  audio_n = 0;
  return loaded = 1;
}
API void core_run(uint32_t buttons) { pad = buttons; fb_new = 0; audio_n = 0; retro_run(); }
API void core_reset(void) { retro_reset(); }
API uint32_t *core_fb(int k) { return fb[k]; } /* 0..2 in-between, 3 real */
API int core_frames(void) { return fb_n; }
API void core_inbetween(int on) { p16_enable(on); fb_n = 1; }
API uint8_t *core_ram(void) { return retro_get_memory_data(RETRO_MEMORY_SYSTEM_RAM); }
API int core_w(void) { return fb_w; }
API int core_h(void) { return fb_h; }
API int16_t *core_audio(void) { return audio; }
API int core_audio_n(void) { return audio_n; }
API double core_fps(void) { return av.timing.fps; }
API double core_rate(void) { return av.timing.sample_rate; }
API int core_state_size(void) { return retro_serialize_size(); }
API int core_state_save(uint8_t *p, int n) { return retro_serialize(p, n); }
API int core_state_load(const uint8_t *p, int n) { p16_cut(); return retro_unserialize(p, n); }
API uint8_t *core_sram(void) { return retro_get_memory_data(RETRO_MEMORY_SAVE_RAM); }
API int core_sram_size(void) { return retro_get_memory_size(RETRO_MEMORY_SAVE_RAM); }
