// Adafruit_NeoPixel para el simulador: misma API; show() manda los bytes (en el orden del
// cable, p. ej. GRB) a la tira del circuito que esté conectada a ese pin.
#pragma once
#include "Arduino.h"
#include "fwhost.h"
#include <stdlib.h>
#include <string.h>
#include <math.h>

// tipos: desplazamientos de W, R, G, B dentro de cada píxel (como la librería original)
#define NEO_RGB ((0 << 6) | (0 << 4) | (1 << 2) | (2))
#define NEO_RBG ((0 << 6) | (0 << 4) | (2 << 2) | (1))
#define NEO_GRB ((1 << 6) | (1 << 4) | (0 << 2) | (2))
#define NEO_GBR ((2 << 6) | (2 << 4) | (0 << 2) | (1))
#define NEO_BRG ((1 << 6) | (1 << 4) | (2 << 2) | (0))
#define NEO_BGR ((2 << 6) | (2 << 4) | (1 << 2) | (0))
#define NEO_WRGB ((0 << 6) | (1 << 4) | (2 << 2) | (3))
#define NEO_RGBW ((3 << 6) | (0 << 4) | (1 << 2) | (2))
#define NEO_GRBW ((3 << 6) | (1 << 4) | (0 << 2) | (2))
#define NEO_KHZ800 0x0000
#define NEO_KHZ400 0x0100
typedef uint16_t neoPixelType;

class Adafruit_NeoPixel {
 public:
  Adafruit_NeoPixel(uint16_t n, int16_t pin = 6, neoPixelType type = NEO_GRB + NEO_KHZ800) : _pin(pin) {
    updateType(type);
    updateLength(n);
  }
  Adafruit_NeoPixel() {}
  ~Adafruit_NeoPixel() { free(_px); }
  void begin() { if (_pin >= 0) pinMode(_pin, OUTPUT); _begun = true; }
  void show() {
    if (_pin < 0 || !_px) return;
    // la tira necesita > 50 µs en bajo entre tramas (300 µs en las nuevas)
    host_neopixel(_pin, _px, _numBytes);
  }
  void setPin(int16_t p) { _pin = p; if (_begun) pinMode(p, OUTPUT); }
  void setPixelColor(uint16_t n, uint8_t r, uint8_t g, uint8_t b) {
    if (n >= _numLEDs) return;
    if (_brightness) { r = (r * _brightness) >> 8; g = (g * _brightness) >> 8; b = (b * _brightness) >> 8; }
    uint8_t *p = &_px[n * (_wOff == _rOff ? 3 : 4)];
    if (_wOff != _rOff) p[_wOff] = 0;
    p[_rOff] = r; p[_gOff] = g; p[_bOff] = b;
  }
  void setPixelColor(uint16_t n, uint8_t r, uint8_t g, uint8_t b, uint8_t w) {
    if (n >= _numLEDs) return;
    if (_wOff == _rOff) { setPixelColor(n, r, g, b); return; }
    if (_brightness) { r = (r * _brightness) >> 8; g = (g * _brightness) >> 8; b = (b * _brightness) >> 8; w = (w * _brightness) >> 8; }
    uint8_t *p = &_px[n * 4];
    p[_wOff] = w; p[_rOff] = r; p[_gOff] = g; p[_bOff] = b;
  }
  void setPixelColor(uint16_t n, uint32_t c) {
    uint8_t r = c >> 16, g = c >> 8, b = c, w = c >> 24;
    if (_wOff == _rOff) setPixelColor(n, r, g, b); else setPixelColor(n, r, g, b, w);
  }
  void fill(uint32_t c = 0, uint16_t first = 0, uint16_t count = 0) {
    if (first >= _numLEDs) return;
    uint16_t end = count == 0 ? _numLEDs : (first + count > _numLEDs ? _numLEDs : first + count);
    for (uint16_t i = first; i < end; i++) setPixelColor(i, c);
  }
  void setBrightness(uint8_t b) {
    // como la original: reescala lo que ya hay en el búfer
    uint8_t newB = b + 1;
    if (newB != _brightness) {
      uint8_t oldB = _brightness - 1;
      uint16_t scale = oldB == 0 ? 0 : (oldB == 255 ? 65535 / newB : (((uint16_t)newB << 8) - 1) / oldB);
      for (uint16_t i = 0; i < _numBytes; i++) _px[i] = scale ? (_px[i] * scale) >> 8 : _px[i];
      _brightness = newB;
    }
  }
  void clear() { if (_px) memset(_px, 0, _numBytes); }
  void updateLength(uint16_t n) {
    free(_px);
    _numBytes = n * (_wOff == _rOff ? 3 : 4);
    _px = (uint8_t *)calloc(_numBytes ? _numBytes : 1, 1);
    _numLEDs = n;
  }
  void updateType(neoPixelType t) {
    _wOff = (t >> 6) & 3; _rOff = (t >> 4) & 3; _gOff = (t >> 2) & 3; _bOff = t & 3;
  }
  bool canShow() { return true; }
  uint8_t *getPixels() const { return _px; }
  uint8_t getBrightness() const { return _brightness - 1; }
  int16_t getPin() const { return _pin; }
  uint16_t numPixels() const { return _numLEDs; }
  uint32_t getPixelColor(uint16_t n) const {
    if (n >= _numLEDs) return 0;
    const uint8_t *p = &_px[n * (_wOff == _rOff ? 3 : 4)];
    uint32_t c = ((uint32_t)p[_rOff] << 16) | ((uint32_t)p[_gOff] << 8) | p[_bOff];
    if (_wOff != _rOff) c |= (uint32_t)p[_wOff] << 24;
    if (_brightness) {
      uint8_t r = ((c >> 16 & 255) << 8) / _brightness, g = ((c >> 8 & 255) << 8) / _brightness, b = ((c & 255) << 8) / _brightness;
      c = (c & 0xff000000) | ((uint32_t)r << 16) | ((uint32_t)g << 8) | b;
    }
    return c;
  }
  static uint32_t Color(uint8_t r, uint8_t g, uint8_t b) { return ((uint32_t)r << 16) | ((uint32_t)g << 8) | b; }
  static uint32_t Color(uint8_t r, uint8_t g, uint8_t b, uint8_t w) { return ((uint32_t)w << 24) | ((uint32_t)r << 16) | ((uint32_t)g << 8) | b; }
  static uint8_t sine8(uint8_t x) { return (uint8_t)(127.5 + 127.5 * sin((x - 64) * 2 * M_PI / 256.0) + 0.5); }
  static uint8_t gamma8(uint8_t x) { return (uint8_t)(pow(x / 255.0, 2.6) * 255.0 + 0.5); }
  static uint32_t gamma32(uint32_t c) {
    uint8_t *y = (uint8_t *)&c;
    for (int i = 0; i < 4; i++) y[i] = gamma8(y[i]);
    return c;
  }
  static uint32_t ColorHSV(uint16_t hue, uint8_t sat = 255, uint8_t val = 255) {
    uint8_t r, g, b;
    hue = (hue * 1530L + 32768) / 65536;
    if (hue < 510) { b = 0; if (hue < 255) { r = 255; g = hue; } else { r = 510 - hue; g = 255; } }
    else if (hue < 1020) { r = 0; if (hue < 765) { g = 255; b = hue - 510; } else { g = 1020 - hue; b = 255; } }
    else if (hue < 1530) { g = 0; if (hue < 1275) { r = hue - 1020; b = 255; } else { r = 255; b = 1530 - hue; } }
    else { r = 255; g = b = 0; }
    uint32_t v1 = 1 + val;
    uint16_t s1 = 1 + sat;
    uint8_t s2 = 255 - sat;
    return ((((((r * s1) >> 8) + s2) * v1) & 0xff00) << 8) | (((((g * s1) >> 8) + s2) * v1) & 0xff00) | (((((b * s1) >> 8) + s2) * v1) >> 8);
  }
  void rainbow(uint16_t first_hue = 0, int8_t reps = 1, uint8_t saturation = 255, uint8_t brightness = 255, bool gammify = true) {
    for (uint16_t i = 0; i < _numLEDs; i++) {
      uint16_t hue = first_hue + (i * reps * 65536) / _numLEDs;
      uint32_t c = ColorHSV(hue, saturation, brightness);
      if (gammify) c = gamma32(c);
      setPixelColor(i, c);
    }
  }

 private:
  int16_t _pin = -1;
  uint16_t _numLEDs = 0, _numBytes = 0;
  uint8_t *_px = nullptr;
  uint8_t _brightness = 0;   // 0 = sin escalar (como la original: guarda brillo + 1)
  uint8_t _rOff = 1, _gOff = 0, _bOff = 2, _wOff = 1;
  bool _begun = false;
};
