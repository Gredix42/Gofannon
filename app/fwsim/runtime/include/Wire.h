// Bus I2C del simulador.
// Los chips con librería propia (táctil, PMU, RTC) se simulan en sus librerías
// (TouchDrvCSTXXX, XPowersLib, SensorPCF85063). Los que el firmware maneja a mano por
// registros se simulan aquí como dispositivos I2C; hoy: el códec de audio ES8311 (0x18).
// Cualquier otra dirección no responde (NACK = 2), como un bus sin ese chip.
#pragma once
#include "Arduino.h"

class SimI2CDevice {
 public:
  virtual ~SimI2CDevice() {}
  virtual void write(const uint8_t *data, size_t n) = 0;  // una transacción de escritura
  virtual size_t read(uint8_t *out, size_t n) = 0;        // una transacción de lectura
};
SimI2CDevice *fwsimI2CDevice(uint8_t addr);  // nullptr = no hay chip en esa dirección

#ifndef I2C_BUFFER_LENGTH
#define I2C_BUFFER_LENGTH 128
#endif
class TwoWire : public Stream {
 public:
  bool begin(int sda = -1, int scl = -1, uint32_t freq = 0) { return true; }
  bool end() { return true; }
  void setClock(uint32_t) {}
  void setTimeOut(uint16_t) {}
  uint16_t getTimeOut() { return 50; }
  void beginTransmission(uint16_t addr) { _addr = (uint8_t)addr; _txLen = 0; }
  void beginTransmission(int addr) { beginTransmission((uint16_t)addr); }
  uint8_t endTransmission(bool stop = true);
  size_t requestFrom(uint16_t addr, size_t len, bool stop = true);
  size_t requestFrom(int addr, int len) { return requestFrom((uint16_t)addr, (size_t)len, true); }
  size_t requestFrom(uint8_t addr, uint8_t len, uint8_t stop) { return requestFrom((uint16_t)addr, (size_t)len, stop != 0); }
  size_t requestFrom(uint8_t addr, uint8_t len, bool stop) { return requestFrom((uint16_t)addr, (size_t)len, stop); }
  size_t write(uint8_t c) override {
    if (_txLen < sizeof(_tx)) _tx[_txLen++] = c;
    return 1;
  }
  size_t write(const uint8_t *b, size_t n) override {
    for (size_t i = 0; i < n; i++) write(b[i]);
    return n;
  }
  using Print::write;
  // como en los núcleos de Arduino: Wire.write(0) no es ambiguo
  size_t write(int n) { return write((uint8_t)n); }
  size_t write(unsigned int n) { return write((uint8_t)n); }
  size_t write(long n) { return write((uint8_t)n); }
  size_t write(unsigned long n) { return write((uint8_t)n); }
  int available() override { return (int)(_rxLen - _rxPos); }
  int read() override { return _rxPos < _rxLen ? _rx[_rxPos++] : -1; }
  int peek() override { return _rxPos < _rxLen ? _rx[_rxPos] : -1; }
  void flush() override {}

 private:
  uint8_t _addr = 0;
  uint8_t _tx[256];
  size_t _txLen = 0;
  uint8_t _rx[256];
  size_t _rxLen = 0, _rxPos = 0;
};
extern TwoWire Wire;
extern TwoWire Wire1;
