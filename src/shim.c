/* Small libretro frontend: exposes the Snes9x core to JavaScript. */
#include <emscripten.h>
#include <stdarg.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include "libretro.h"

#define API EMSCRIPTEN_KEEPALIVE
#define AUDIO_FRAMES 8192

static uint32_t fb[604 * 512];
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

static void video_cb(const void *data, unsigned w, unsigned h, size_t pitch) {
  if (!data || w > 604 || h > 512) return;
  uint32_t *out = fb;
  for (unsigned y = 0; y < h; y++) {
    const uint16_t *in = (const uint16_t *)((const uint8_t *)data + y * pitch);
    for (unsigned x = 0; x < w; x++) {
      uint32_t p = in[x], r = p >> 11, g = (p >> 5) & 63, b = p & 31;
      *out++ = 0xff000000u | (b << 3 | b >> 2) << 16 | (g << 2 | g >> 4) << 8 | (r << 3 | r >> 2);
    }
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
}
API int core_load(const uint8_t *rom, int size) {
  if (loaded) { retro_unload_game(); loaded = 0; }
  struct retro_game_info g = {"game.sfc", rom, (size_t)size, NULL};
  if (!retro_load_game(&g)) return 0;
  retro_set_controller_port_device(0, RETRO_DEVICE_JOYPAD);
  retro_get_system_av_info(&av);
  audio_n = 0;
  return loaded = 1;
}
API void core_run(uint32_t buttons) { pad = buttons; fb_new = 0; audio_n = 0; retro_run(); }
API void core_reset(void) { retro_reset(); }
API uint32_t *core_fb(void) { return fb; }
API int core_w(void) { return fb_w; }
API int core_h(void) { return fb_h; }
API int16_t *core_audio(void) { return audio; }
API int core_audio_n(void) { return audio_n; }
API double core_fps(void) { return av.timing.fps; }
API double core_rate(void) { return av.timing.sample_rate; }
API int core_state_size(void) { return retro_serialize_size(); }
API int core_state_save(uint8_t *p, int n) { return retro_serialize(p, n); }
API int core_state_load(const uint8_t *p, int n) { return retro_unserialize(p, n); }
API uint8_t *core_sram(void) { return retro_get_memory_data(RETRO_MEMORY_SAVE_RAM); }
API int core_sram_size(void) { return retro_get_memory_size(RETRO_MEMORY_SAVE_RAM); }
