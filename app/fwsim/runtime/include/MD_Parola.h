// MD_Parola (MajicDesigns) para el simulador: texto fijo con print() y displayText() +
// displayAnimate() con desplazamiento a izquierda/derecha (el resto de efectos se muestran
// como PA_PRINT). Usa la fuente 5×7 y MD_MAX72XX por debajo.
#pragma once
#include "MD_MAX72xx.h"

enum textPosition_t { PA_LEFT, PA_CENTER, PA_RIGHT };
enum textEffect_t { PA_NO_EFFECT, PA_PRINT, PA_SCROLL_UP, PA_SCROLL_DOWN, PA_SCROLL_LEFT, PA_SCROLL_RIGHT, PA_SPRITE, PA_SLICE, PA_MESH,
  PA_FADE, PA_DISSOLVE, PA_BLINDS, PA_RANDOM, PA_WIPE, PA_WIPE_CURSOR, PA_SCAN_HORIZ, PA_SCAN_HORIZX, PA_SCAN_VERT, PA_SCAN_VERTX,
  PA_OPENING, PA_OPENING_CURSOR, PA_CLOSING, PA_CLOSING_CURSOR, PA_SCROLL_UP_LEFT, PA_SCROLL_UP_RIGHT, PA_SCROLL_DOWN_LEFT,
  PA_SCROLL_DOWN_RIGHT, PA_GROW_UP, PA_GROW_DOWN };

class MD_Parola : public Print {
 public:
  MD_Parola(MD_MAX72XX::moduleType_t t, uint8_t dataPin, uint8_t clkPin, uint8_t csPin, uint8_t numDevices = 1) : _mx(t, dataPin, clkPin, csPin, numDevices) {}
  MD_Parola(MD_MAX72XX::moduleType_t t, uint8_t csPin, uint8_t numDevices = 1) : _mx(t, csPin, numDevices) {}
  MD_Parola(MD_MAX72XX::moduleType_t t, SPIClass &spi, uint8_t csPin, uint8_t numDevices = 1) : _mx(t, csPin, numDevices) {}
  bool begin(uint8_t numZones = 1) { _mx.begin(); return true; }
  MD_MAX72XX *getGraphicObject() { return &_mx; }
  void displayClear() { _mx.clear(); }
  void displayClear(uint8_t) { _mx.clear(); }
  void displayShutdown(bool b) { _mx.control(MD_MAX72XX::SHUTDOWN, b ? MD_MAX72XX::ON : MD_MAX72XX::OFF); }
  void displaySuspend(bool b) { _suspend = b; }
  void setIntensity(uint8_t v) { _mx.control(MD_MAX72XX::INTENSITY, v); }
  void setIntensity(uint8_t, uint8_t v) { setIntensity(v); }
  void setTextAlignment(textPosition_t a) { _align = a; }
  void setSpeed(uint16_t s) { _speed = s; }
  void setPause(uint16_t p) { _pause = p; }
  void setTextEffect(textEffect_t in, textEffect_t out) { _in = in; _out = out; }
  void setCharSpacing(uint8_t s) { _space = s; }
  void setInvert(bool) {}
  void setZone(uint8_t, uint8_t, uint8_t) {}
  uint16_t getSpeed() { return _speed; }
  uint16_t getPause() { return _pause; }
  void setTextBuffer(const char *t) { _text = t; }
  bool displayText(const char *t, textPosition_t align, uint16_t speed, uint16_t pause, textEffect_t in, textEffect_t out = PA_NO_EFFECT) {
    _text = t; _align = align; _speed = speed; _pause = pause; _in = in; _out = out;
    displayReset();
    return true;
  }
  void displayScroll(const char *t, textPosition_t align, textEffect_t effect, uint16_t speed) { displayText(t, align, speed, 0, effect, effect); }
  void displayReset() { _phase = 0; _t = millis(); build(); _off = startOffset(_in); }
  void displayReset(uint8_t) { displayReset(); }
  bool getZoneStatus(uint8_t) { return _phase == 3; }
  // avanza la animación; devuelve true cuando ha terminado (como la original)
  bool displayAnimate() {
    if (_suspend || !_text) return _phase == 3;
    uint32_t now = millis();
    if (_phase == 3) return true;
    if (now - _t < (_phase == 1 ? _pause : _speed)) return false;
    _t = now;
    int target = alignedOffset();
    if (_phase == 0) {
      if (isScroll(_in) && _off != target) _off += _off < target ? 1 : -1;
      else { _off = target; _phase = 1; }
    } else if (_phase == 1) {
      _phase = 2;
      if (!isScroll(_out)) { _phase = 3; if (_out != PA_NO_EFFECT) _mx.clear(); return true; }
    } else if (_phase == 2) {
      int end = _out == PA_SCROLL_LEFT ? -(int)_cols : (int)_mx.getColumnCount();
      if (_off == end) { _phase = 3; return true; }
      _off += _out == PA_SCROLL_LEFT ? -1 : 1;
    }
    draw();
    return _phase == 3;
  }
  // texto fijo (sin animación)
  void print(const char *t) { _text = t; build(); _off = alignedOffset(); draw(); _phase = 3; }
  void print(const String &t) { _str = t; print(_str.c_str()); }
  void print(int v) { print(String(v)); }
  void print(long v) { print(String(v)); }
  void print(unsigned long v) { print(String(v)); }
  void print(double v, int d = 2) { print(String(v, d)); }
  size_t write(uint8_t c) override { return 0; }
  using Print::write;

 private:
  static bool isScroll(textEffect_t e) { return e == PA_SCROLL_LEFT || e == PA_SCROLL_RIGHT; }
  // columnas del texto, de izquierda a derecha
  void build() {
    _cols = 0;
    for (const char *p = _text; p && *p && _cols < sizeof(_bits) - 8; p++) {
      for (int i = 0; i < 5; i++) _bits[_cols++] = font[(uint8_t)*p * 5 + i];
      for (int i = 0; i < _space && p[1]; i++) _bits[_cols++] = 0;
    }
  }
  int alignedOffset() {
    int W = _mx.getColumnCount();
    if (_align == PA_LEFT) return 0;
    if (_align == PA_RIGHT) return W - (int)_cols;
    return (W - (int)_cols) / 2;
  }
  int startOffset(textEffect_t e) { return e == PA_SCROLL_LEFT ? (int)_mx.getColumnCount() : e == PA_SCROLL_RIGHT ? -(int)_cols : alignedOffset(); }
  // _off = columna de pantalla (desde la izquierda) donde empieza el texto
  void draw() {
    int W = _mx.getColumnCount();
    _mx.control(MD_MAX72XX::UPDATE, MD_MAX72XX::OFF);
    for (int x = 0; x < W; x++) {
      int i = x - _off;
      _mx.setColumn((uint16_t)(W - 1 - x), i >= 0 && i < (int)_cols ? _bits[i] : 0);
    }
    _mx.control(MD_MAX72XX::UPDATE, MD_MAX72XX::ON);
  }
  MD_MAX72XX _mx;
  const char *_text = nullptr;
  String _str;
  textPosition_t _align = PA_LEFT;
  textEffect_t _in = PA_PRINT, _out = PA_NO_EFFECT;
  uint16_t _speed = 50, _pause = 1000;
  uint8_t _space = 1, _phase = 3;
  bool _suspend = false;
  uint32_t _t = 0;
  int _off = 0;
  uint8_t _bits[512];
  uint16_t _cols = 0;
};
