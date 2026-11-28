// FastLED para el simulador: lo más usado (CRGB, CHSV, addLeds, show, brillo, fill_*,
// colores con nombre, scale8/sin8/beatsin8, EVERY_N_MILLISECONDS). show() manda los bytes en
// el orden del cable (GRB en la WS2812B) a la tira del circuito conectada a ese pin.
#pragma once
#include "Arduino.h"
#include "fwhost.h"
#include <string.h>
#include <math.h>

typedef uint8_t fract8;
inline uint8_t scale8(uint8_t i, fract8 s) { return ((uint16_t)i * (1 + (uint16_t)s)) >> 8; }
inline uint8_t scale8_video(uint8_t i, fract8 s) { return i == 0 ? 0 : (((int)i * (int)s) >> 8) + (s ? 1 : 0); }
inline uint8_t qadd8(uint8_t a, uint8_t b) { int t = a + b; return t > 255 ? 255 : t; }
inline uint8_t qsub8(uint8_t a, uint8_t b) { int t = a - b; return t < 0 ? 0 : t; }
inline uint8_t sin8(uint8_t x) { return (uint8_t)(128 + 127 * sin(x * 2 * M_PI / 256.0)); }
inline uint8_t cos8(uint8_t x) { return sin8(x + 64); }
inline uint8_t random8() { return (uint8_t)random(256); }
inline uint8_t random8(uint8_t lim) { return (uint8_t)random(lim); }
inline uint8_t random8(uint8_t a, uint8_t b) { return (uint8_t)random(a, b); }
inline uint16_t random16() { return (uint16_t)random(65536); }
inline uint16_t random16(uint16_t lim) { return (uint16_t)random(lim); }
inline uint8_t beat8(uint16_t bpm, uint32_t t0 = 0) { return (uint8_t)(((millis() - t0) * bpm * 256UL) / 60000UL); }
inline uint8_t beatsin8(uint16_t bpm, uint8_t lo = 0, uint8_t hi = 255, uint32_t t0 = 0, uint8_t ph = 0) {
  uint8_t s = sin8(beat8(bpm, t0) + ph);
  return lo + scale8(s, hi - lo);
}

struct CHSV {
  uint8_t h = 0, s = 0, v = 0;
  CHSV() {}
  CHSV(uint8_t ih, uint8_t is, uint8_t iv) : h(ih), s(is), v(iv) {}
};

struct CRGB {
  union {
    struct { uint8_t r, g, b; };
    uint8_t raw[3];
  };
  CRGB() : r(0), g(0), b(0) {}
  CRGB(uint8_t ir, uint8_t ig, uint8_t ib) : r(ir), g(ig), b(ib) {}
  CRGB(uint32_t c) : r(c >> 16), g(c >> 8), b(c) {}
  CRGB(const CHSV &hsv) { setHSV(hsv.h, hsv.s, hsv.v); }
  CRGB &operator=(uint32_t c) { r = c >> 16; g = c >> 8; b = c; return *this; }
  CRGB &operator=(const CHSV &hsv) { setHSV(hsv.h, hsv.s, hsv.v); return *this; }
  uint8_t &operator[](uint8_t i) { return raw[i]; }
  CRGB &setRGB(uint8_t ir, uint8_t ig, uint8_t ib) { r = ir; g = ig; b = ib; return *this; }
  // arco iris de FastLED (hsv2rgb_rainbow) aproximado: 8 tramos de 32
  CRGB &setHSV(uint8_t h, uint8_t s, uint8_t v) {
    uint8_t off = h & 0x1F, off8 = off << 3, third = scale8(off8, 85), twothirds = scale8(off8, 170);
    uint8_t R, G, B;
    switch (h >> 5) {
      case 0: R = 255 - third; G = third; B = 0; break;
      case 1: R = 171; G = 85 + third; B = 0; break;
      case 2: R = 171 - twothirds; G = 170 + third; B = 0; break;
      case 3: R = 0; G = 255 - third; B = third; break;
      case 4: R = 0; G = 171 - twothirds; B = 85 + twothirds; break;
      case 5: R = third; G = 0; B = 255 - third; break;
      case 6: R = 85 + third; G = 0; B = 171 - third; break;
      default: R = 170 + third; G = 0; B = 85 - third; break;
    }
    if (s != 255) {
      uint8_t desat = 255 - s;
      desat = scale8(desat, desat);
      uint8_t sat = 255 - desat;
      R = scale8(R, sat) + desat; G = scale8(G, sat) + desat; B = scale8(B, sat) + desat;
    }
    if (v != 255) { uint8_t vv = scale8(v, v); R = scale8(R, vv); G = scale8(G, vv); B = scale8(B, vv); }
    r = R; g = G; b = B;
    return *this;
  }
  CRGB &setHue(uint8_t h) { return setHSV(h, 255, 255); }
  CRGB &nscale8(uint8_t s) { r = scale8(r, s); g = scale8(g, s); b = scale8(b, s); return *this; }
  CRGB &nscale8_video(uint8_t s) { r = scale8_video(r, s); g = scale8_video(g, s); b = scale8_video(b, s); return *this; }
  CRGB &fadeToBlackBy(uint8_t f) { return nscale8(255 - f); }
  CRGB &fadeLightBy(uint8_t f) { return nscale8(255 - f); }
  CRGB &operator+=(const CRGB &o) { r = qadd8(r, o.r); g = qadd8(g, o.g); b = qadd8(b, o.b); return *this; }
  CRGB &operator-=(const CRGB &o) { r = qsub8(r, o.r); g = qsub8(g, o.g); b = qsub8(b, o.b); return *this; }
  CRGB &operator%=(uint8_t s) { return nscale8_video(s); }
  CRGB &operator/=(uint8_t d) { r /= d; g /= d; b /= d; return *this; }
  CRGB &operator|=(const CRGB &o) { if (o.r > r) r = o.r; if (o.g > g) g = o.g; if (o.b > b) b = o.b; return *this; }
  bool operator==(const CRGB &o) const { return r == o.r && g == o.g && b == o.b; }
  bool operator!=(const CRGB &o) const { return !(*this == o); }
  explicit operator bool() const { return r || g || b; }
  uint8_t getLuma() const { return scale8(r, 54) + scale8(g, 183) + scale8(b, 18); }

  enum HTMLColorCode : uint32_t {
    Black = 0x000000, White = 0xFFFFFF, Red = 0xFF0000, Green = 0x008000, Lime = 0x00FF00, Blue = 0x0000FF,
    Yellow = 0xFFFF00, Cyan = 0x00FFFF, Aqua = 0x00FFFF, Magenta = 0xFF00FF, Fuchsia = 0xFF00FF, Orange = 0xFFA500,
    OrangeRed = 0xFF4500, Purple = 0x800080, Pink = 0xFFC0CB, HotPink = 0xFF69B4, DeepPink = 0xFF1493,
    Gold = 0xFFD700, Grey = 0x808080, Gray = 0x808080, DarkGreen = 0x006400, DarkBlue = 0x00008B, DarkRed = 0x8B0000,
    Navy = 0x000080, Teal = 0x008080, Violet = 0xEE82EE, Indigo = 0x4B0082, Brown = 0xA52A2A, Coral = 0xFF7F50,
    Crimson = 0xDC143C, SkyBlue = 0x87CEEB, Turquoise = 0x40E0D0, Salmon = 0xFA8072, Chartreuse = 0x7FFF00,
    LightBlue = 0xADD8E6, LightGreen = 0x90EE90, Amethyst = 0x9966CC, Maroon = 0x800000, Olive = 0x808000,
    Plaid = 0xCC5533, FairyLight = 0xFFE42D, Silver = 0xC0C0C0, Tomato = 0xFF6347, Wheat = 0xF5DEB3,
  };
};
inline CRGB operator+(const CRGB &a, const CRGB &b) { CRGB t = a; t += b; return t; }
inline CRGB operator-(const CRGB &a, const CRGB &b) { CRGB t = a; t -= b; return t; }

enum EOrder { RGB = 0012, RBG = 0021, GRB = 0102, GBR = 0120, BRG = 0201, BGR = 0210 };
// chips (todos se tratan igual: una línea de datos)
enum ESPIChipsets { APA102, SK9822, WS2801, LPD8806, P9813 };
template <uint8_t D, EOrder O> struct _fwChipDummy {};
#define WS2812 WS2812B
#define WS2812B WS2812B
#define NEOPIXEL WS2812B
#define SK6812 WS2812B
#define WS2811 WS2812B
#define WS2813 WS2812B
#define TM1803 WS2812B
#define UCS1903 WS2812B
enum EClockless { WS2812B = 100 };

class CLEDController {
 public:
  CRGB *leds = nullptr;
  int n = 0, pin = -1;
  int order = GRB;
  CLEDController &setCorrection(uint32_t) { return *this; }
  CLEDController &setTemperature(uint32_t) { return *this; }
  CLEDController &setDither(uint8_t = 0) { return *this; }
  void show(uint8_t bright) {
    if (pin < 0 || !leds) return;
    static uint8_t out[1024];
    int m = n * 3 > (int)sizeof out ? (int)sizeof out / 3 : n;
    int o0 = (order >> 6) & 7, o1 = (order >> 3) & 7, o2 = order & 7;
    for (int i = 0; i < m; i++) {
      uint8_t c[3] = {leds[i].r, leds[i].g, leds[i].b};
      if (bright != 255) for (int k = 0; k < 3; k++) c[k] = scale8(c[k], bright);
      out[i * 3] = c[o0]; out[i * 3 + 1] = c[o1]; out[i * 3 + 2] = c[o2];
    }
    host_neopixel(pin, out, m * 3);
  }
};

#define TypicalLEDStrip 0xFFB0F0
#define TypicalSMD5050 0xFFB0F0
#define UncorrectedColor 0xFFFFFF

class CFastLED {
 public:
  template <int CHIPSET, uint8_t PIN, EOrder ORDER = GRB>
  CLEDController &addLeds(CRGB *leds, int n, int offset = 0) { return add(leds + offset, n, PIN, ORDER); }
  template <ESPIChipsets CHIPSET, uint8_t DATA, uint8_t CLK, EOrder ORDER = RGB>
  CLEDController &addLeds(CRGB *leds, int n, int offset = 0) { return add(leds + offset, n, DATA, ORDER); }
  void show() { for (int i = 0; i < _count; i++) _c[i].show(_bright); }
  void show(uint8_t b) { for (int i = 0; i < _count; i++) _c[i].show(b); }
  void setBrightness(uint8_t b) { _bright = b; }
  uint8_t getBrightness() { return _bright; }
  void clear(bool writeData = false) {
    for (int i = 0; i < _count; i++) memset(_c[i].leds, 0, _c[i].n * sizeof(CRGB));
    if (writeData) show();
  }
  void clearData() { clear(false); }
  void delay(unsigned long ms) { show(); ::delay(ms); }
  void setMaxPowerInVoltsAndMilliamps(uint8_t, uint32_t) {}
  void setMaxRefreshRate(uint16_t, bool = false) {}
  void setCorrection(uint32_t) {}
  void setTemperature(uint32_t) {}
  void setDither(uint8_t = 0) {}
  int count() { return _count; }
  int size() { return _count ? _c[0].n : 0; }
  CRGB *leds() { return _count ? _c[0].leds : nullptr; }
  CLEDController &operator[](int i) { return _c[i]; }

 private:
  CLEDController &add(CRGB *leds, int n, int pin, int order) {
    CLEDController &c = _c[_count < 8 ? _count++ : 7];
    c.leds = leds; c.n = n; c.pin = pin; c.order = order;
    pinMode(pin, OUTPUT);
    return c;
  }
  CLEDController _c[8];
  int _count = 0;
  uint8_t _bright = 255;
};
static CFastLED FastLED;

inline void fill_solid(CRGB *leds, int n, const CRGB &c) { for (int i = 0; i < n; i++) leds[i] = c; }
inline void fill_rainbow(CRGB *leds, int n, uint8_t hue, uint8_t delta = 5) {
  for (int i = 0; i < n; i++) { leds[i] = CHSV(hue, 240, 255); hue += delta; }
}
inline void fill_gradient_RGB(CRGB *leds, uint16_t a, CRGB c1, uint16_t b, CRGB c2) {
  if (b < a) return;
  for (uint16_t i = a; i <= b; i++) {
    uint8_t f = b == a ? 0 : (uint8_t)(((i - a) * 255) / (b - a));
    leds[i] = CRGB(c1.r + (((int)c2.r - c1.r) * f) / 255, c1.g + (((int)c2.g - c1.g) * f) / 255, c1.b + (((int)c2.b - c1.b) * f) / 255);
  }
}
inline void fadeToBlackBy(CRGB *leds, int n, uint8_t f) { for (int i = 0; i < n; i++) leds[i].fadeToBlackBy(f); }
inline void fadeLightBy(CRGB *leds, int n, uint8_t f) { fadeToBlackBy(leds, n, f); }
inline void nscale8(CRGB *leds, int n, uint8_t s) { for (int i = 0; i < n; i++) leds[i].nscale8(s); }
inline void hsv2rgb_rainbow(const CHSV &h, CRGB &c) { c = h; }
inline CRGB blend(const CRGB &a, const CRGB &b, fract8 f) {
  return CRGB(a.r + (((int)b.r - a.r) * f) / 255, a.g + (((int)b.g - a.g) * f) / 255, a.b + (((int)b.b - a.b) * f) / 255);
}

#define FASTLED_CAT_(a, b) a##b
#define FASTLED_CAT(a, b) FASTLED_CAT_(a, b)
#define EVERY_N_MILLISECONDS(N) \
  static unsigned long FASTLED_CAT(_every_, __LINE__) = 0; \
  if (millis() - FASTLED_CAT(_every_, __LINE__) >= (unsigned long)(N) && ((FASTLED_CAT(_every_, __LINE__) = millis()), true))
#define EVERY_N_SECONDS(N) EVERY_N_MILLISECONDS((N) * 1000UL)
