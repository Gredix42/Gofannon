// Táctil CST9217/CST816 simulado: el host entrega directamente coordenadas de
// pantalla (ya con la orientación correcta), así que el espejo se ignora.
#pragma once
#include "Arduino.h"
#include "Wire.h"

class TouchDrvCSTXXX {
 public:
  void setPins(int rst, int irq) {}
  bool begin(TwoWire &w, uint8_t addr = 0x5A, int sda = -1, int scl = -1) { return true; }
  bool init() { return true; }
  void reset() {}
  void sleep() {}
  void wakeup() {}
  void setMaxCoordinates(uint16_t w, uint16_t h) {}
  void setMirrorXY(bool mx, bool my) {}
  void setSwapXY(bool s) {}
  uint8_t getSupportTouchPoint() { return 1; }
  bool isPressed() { int16_t x, y; return host_touch(&x, &y) != 0; }
  uint8_t getPoint(int16_t *x, int16_t *y, uint8_t max = 1) {
    int16_t tx = 0, ty = 0;
    if (!host_touch(&tx, &ty)) return 0;
    if (x) *x = tx;
    if (y) *y = ty;
    return 1;
  }
  const char *getModelName() { return "CST9217 (simulado)"; }
};
typedef TouchDrvCSTXXX TouchDrvCST92xx;
typedef TouchDrvCSTXXX TouchDrvCST816;
typedef TouchDrvCSTXXX TouchDrvCST226;
