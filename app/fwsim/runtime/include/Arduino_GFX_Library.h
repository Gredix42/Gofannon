// Arduino_GFX en el simulador: se usa el código real de la librería (Arduino_GFX +
// Arduino_Canvas, en vendor/) y solo se sustituyen el bus y el panel físicos.
// El "panel" recibe el framebuffer completo en cada flush() y lo envía al host,
// que lo pinta en la pantalla 3D.
#pragma once
#include "Arduino.h"
#include "../../vendor/Arduino_GFX/src/Arduino_DataBus.h"
#include "../../vendor/Arduino_GFX/src/Arduino_G.h"
#include "../../vendor/Arduino_GFX/src/Arduino_GFX.h"
#include "../../vendor/Arduino_GFX/src/canvas/Arduino_Canvas.h"

#ifndef RGB565
#define RGB565(r, g, b) ((((r) & 0xF8) << 8) | (((g) & 0xFC) << 3) | ((b) >> 3))
#endif
#define RGB565_BLACK 0x0000
#define RGB565_WHITE 0xFFFF
#define RGB565_RED 0xF800
#define RGB565_GREEN 0x07E0
#define RGB565_BLUE 0x001F
#define RGB565_YELLOW 0xFFE0
#define RGB565_CYAN 0x07FF
#define RGB565_MAGENTA 0xF81F
#define RGB565_ORANGE 0xFD20
#ifndef BLACK
#define BLACK RGB565_BLACK
#define WHITE RGB565_WHITE
#define RED RGB565_RED
#define GREEN RGB565_GREEN
#define BLUE RGB565_BLUE
#define YELLOW RGB565_YELLOW
#define CYAN RGB565_CYAN
#define MAGENTA RGB565_MAGENTA
#define ORANGE RGB565_ORANGE
#endif

// Bus genérico que no hace nada: el panel simulado no lo usa.
class Arduino_SimBus : public Arduino_DataBus {
 public:
  bool begin(int32_t = SPI_DEFAULT_FREQ, int8_t = GFX_NOT_DEFINED) override { return true; }
  void beginWrite() override {}
  void endWrite() override {}
  void writeCommand(uint8_t) override {}
  void writeCommand16(uint16_t) override {}
  void writeCommandBytes(uint8_t *, uint32_t) override {}
  void write(uint8_t) override {}
  void write16(uint16_t) override {}
  void writeRepeat(uint16_t, uint32_t) override {}
  void writeBytes(uint8_t *, uint32_t) override {}
  void writePixels(uint16_t *, uint32_t) override {}
};

class Arduino_ESP32QSPI : public Arduino_SimBus {
 public:
  Arduino_ESP32QSPI(int8_t cs, int8_t sck, int8_t d0, int8_t d1, int8_t d2, int8_t d3, bool is_shared = false) {}
};
class Arduino_ESP32SPI : public Arduino_SimBus {
 public:
  Arduino_ESP32SPI(int8_t dc, int8_t cs = -1, int8_t sck = -1, int8_t mosi = -1, int8_t miso = -1, uint8_t spi_num = 0, bool is_shared = false) {}
};
class Arduino_HWSPI : public Arduino_SimBus {
 public:
  Arduino_HWSPI(int8_t dc, int8_t cs = -1, ...) {}
};

// Panel simulado: guarda una copia del último fotograma y la envía al host.
class Arduino_SimPanel : public Arduino_G {
 public:
  Arduino_SimPanel(int16_t w, int16_t h) : Arduino_G(w, h) {}
  bool begin(int32_t = GFX_NOT_DEFINED) override { host_set_brightness(_bright); return true; }
  void draw16bitRGBBitmap(int16_t x, int16_t y, uint16_t *bmp, int16_t w, int16_t h) override {
    host_fb_flush(bmp, x, y, w, h);
  }
  void drawBitmap(int16_t, int16_t, uint8_t *, int16_t, int16_t, uint16_t, uint16_t) override {}
  void drawIndexedBitmap(int16_t, int16_t, uint8_t *, uint16_t *, int16_t, int16_t, int16_t = 0) override {}
  void draw3bitRGBBitmap(int16_t, int16_t, uint8_t *, int16_t, int16_t) override {}
  void draw24bitRGBBitmap(int16_t, int16_t, uint8_t *, int16_t, int16_t) override {}
  void setBrightness(uint8_t b) { _bright = b; host_set_brightness(b); }
  void displayOn() { host_set_brightness(_bright); }
  void displayOff() { host_set_brightness(0); }
  void invertDisplay(bool) {}
  void setRotation(uint8_t) {}

 protected:
  uint8_t _bright = 255;
};

class Arduino_CO5300 : public Arduino_SimPanel {
 public:
  Arduino_CO5300(Arduino_DataBus *bus, int8_t rst = -1, uint8_t r = 0, int16_t w = 466, int16_t h = 466,
                 uint8_t col_off1 = 0, uint8_t row_off1 = 0, uint8_t col_off2 = 0, uint8_t row_off2 = 0)
      : Arduino_SimPanel(w, h) {}
};
typedef Arduino_CO5300 Arduino_SH8601;
typedef Arduino_CO5300 Arduino_RM67162;
