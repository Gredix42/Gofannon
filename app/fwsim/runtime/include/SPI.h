// SPI del simulador: cada byte va al dispositivo SPI del circuito que tenga su CS a LOW
// (MCP3008...). Los pines por defecto son los de cada placa; el reloj y el modo no influyen.
#pragma once
#include "Arduino.h"
#include "fwhost.h"

#define SPI_MODE0 0
#define SPI_MODE1 1
#define SPI_MODE2 2
#define SPI_MODE3 3
#ifndef MSBFIRST
#define MSBFIRST 1
#define LSBFIRST 0
#endif
#define SPI_CLOCK_DIV2 0
#define SPI_CLOCK_DIV4 1
#define SPI_CLOCK_DIV8 2
#define SPI_CLOCK_DIV16 3
#define SPI_CLOCK_DIV32 4
#define SPI_CLOCK_DIV64 5
#define SPI_CLOCK_DIV128 6
#define SPI_MSBFIRST 1
#define SPI_LSBFIRST 0
#ifndef FWSIM_HAS_BITORDER
#define FWSIM_HAS_BITORDER
typedef uint8_t BitOrder;
#endif

#if defined(FWSIM_BOARD_PICO)
static const uint8_t SS = 17, MOSI = 19, MISO = 16, SCK = 18;
#elif defined(FWSIM_BOARD_ESP32)
static const uint8_t SS = 5, MOSI = 23, MISO = 19, SCK = 18;
#else
static const uint8_t SS = 10, MOSI = 11, MISO = 13, SCK = 12;
#endif

struct SPISettings {
  SPISettings(uint32_t clock = 1000000, uint8_t bitOrder = MSBFIRST, uint8_t dataMode = SPI_MODE0) : order(bitOrder) {}
  uint8_t order = MSBFIRST;
};
class SPIClass {
 public:
  SPIClass(int bus = 0) {}
  void begin(int sck = -1, int miso = -1, int mosi = -1, int ss = -1) { _ss = ss; }
  void end() {}
  void beginTransaction(SPISettings s) { _order = s.order; }
  void endTransaction() {}
  void setFrequency(uint32_t) {}
  void setClockDivider(uint8_t) {}
  void setDataMode(uint8_t) {}
  void setBitOrder(uint8_t o) { _order = o; }
  void setHwCs(bool) {}
  int8_t pinSS() { return _ss; }
  uint8_t transfer(uint8_t b) {
    if (_order == LSBFIRST) return rev((uint8_t)host_spi_transfer(rev(b)));
    return (uint8_t)host_spi_transfer(b);
  }
  uint16_t transfer16(uint16_t d) { uint8_t h = transfer(d >> 8), l = transfer(d & 255); return (h << 8) | l; }
  // bloques: una sola llamada al host por bloque (las pantallas mandan miles de bytes)
  void transfer(void *buf, size_t n) {
    uint8_t *p = (uint8_t *)buf;
    if (_order == LSBFIRST) { for (size_t i = 0; i < n; i++) p[i] = transfer(p[i]); return; }
    host_spi_block(p, (int)n, 1);
  }
  void transfer(const void *out, void *in, size_t n) { transferBytes((const uint8_t *)out, (uint8_t *)in, (uint32_t)n); }
  void transferBytes(const uint8_t *out, uint8_t *in, uint32_t n) { for (uint32_t i = 0; i < n; i++) { uint8_t r = transfer(out ? out[i] : 0xFF); if (in) in[i] = r; } }
  void write(uint8_t b) { transfer(b); }
  void write16(uint16_t d) { uint8_t b[2] = {(uint8_t)(d >> 8), (uint8_t)d}; writeBytes(b, 2); }
  void write32(uint32_t d) { uint8_t b[4] = {(uint8_t)(d >> 24), (uint8_t)(d >> 16), (uint8_t)(d >> 8), (uint8_t)d}; writeBytes(b, 4); }
  uint32_t transfer32(uint32_t d) { uint32_t r = 0; for (int i = 3; i >= 0; i--) r = (r << 8) | transfer((uint8_t)(d >> (i * 8))); return r; }
  void writeBytes(const uint8_t *d, uint32_t n) {
    if (_order == LSBFIRST) { for (uint32_t i = 0; i < n; i++) transfer(d[i]); return; }
    host_spi_block((uint8_t *)d, (int)n, 0);
  }
  // como en el ESP32: píxeles de 16 bits en la memoria del micro, se mandan con el byte alto primero
  void writePixels(const void *data, uint32_t size) {
    const uint8_t *s = (const uint8_t *)data;
    uint8_t tmp[256];
    uint32_t n = 0;
    for (uint32_t i = 0; i + 1 < size; i += 2) { tmp[n++] = s[i + 1]; tmp[n++] = s[i]; if (n == sizeof tmp) { host_spi_block(tmp, n, 0); n = 0; } }
    if (n) host_spi_block(tmp, n, 0);
  }
  void writePattern(const uint8_t *data, uint8_t size, uint32_t repeat) { while (repeat--) writeBytes(data, size); }
 private:
  static uint8_t rev(uint8_t b) { b = (b & 0xF0) >> 4 | (b & 0x0F) << 4; b = (b & 0xCC) >> 2 | (b & 0x33) << 2; return (b & 0xAA) >> 1 | (b & 0x55) << 1; }
  int _ss = -1;
  uint8_t _order = MSBFIRST;
};
static SPIClass SPI;
