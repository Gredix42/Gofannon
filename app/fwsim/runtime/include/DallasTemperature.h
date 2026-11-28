// DallasTemperature (Miles Burton) para el simulador: lo más usado, sobre OneWire.h.
#pragma once
#include "OneWire.h"

#define DEVICE_DISCONNECTED_C -127
#define DEVICE_DISCONNECTED_F -196.6
#define DEVICE_DISCONNECTED_RAW -7040
typedef uint8_t DeviceAddress[8];

class DallasTemperature {
 public:
  DallasTemperature() {}
  explicit DallasTemperature(OneWire *w) : _w(w) {}
  void setOneWire(OneWire *w) { _w = w; }
  void begin() {
    DeviceAddress a;
    _count = 0;
    _w->reset_search();
    while (_w->search(a)) if (OneWire::crc8(a, 7) == a[7]) _count++;
  }
  uint8_t getDeviceCount() { return _count; }
  uint8_t getDS18Count() { return _count; }
  bool validAddress(const uint8_t *a) { return OneWire::crc8(a, 7) == a[7]; }
  bool validFamily(const uint8_t *a) { return a[0] == 0x28 || a[0] == 0x10 || a[0] == 0x22 || a[0] == 0x3B; }
  bool getAddress(uint8_t *a, uint8_t index) {
    uint8_t n = 0;
    _w->reset_search();
    while (n <= index && _w->search(a)) { if (n == index && validAddress(a)) return true; n++; }
    return false;
  }
  bool isConnected(const uint8_t *a) { uint8_t sp[9]; return readScratchPad(a, sp); }
  void setWaitForConversion(bool f) { _wait = f; }
  bool getWaitForConversion() { return _wait; }
  void setCheckForConversion(bool) {}
  bool isConversionComplete() { return _w->read_bit() == 1; }
  bool isParasitePowerMode() { return false; }
  uint8_t getResolution() { return _res; }
  bool setResolution(uint8_t r, bool = false) {
    _res = r < 9 ? 9 : r > 12 ? 12 : r;
    DeviceAddress a;
    for (uint8_t i = 0; i < _count; i++) if (getAddress(a, i)) setResolution(a, _res);
    return true;
  }
  bool setResolution(const uint8_t *a, uint8_t r, bool = false) {
    uint8_t sp[9];
    if (!readScratchPad(a, sp)) return false;
    _w->reset(); _w->select(a); _w->write(0x4E);
    _w->write(sp[2]); _w->write(sp[3]); _w->write(((r - 9) << 5) | 0x1F);
    _w->reset();
    return true;
  }
  uint8_t getResolution(const uint8_t *a) { uint8_t sp[9]; return readScratchPad(a, sp) ? 9 + ((sp[4] >> 5) & 3) : 0; }
  int16_t millisToWaitForConversion(uint8_t r) { return r == 9 ? 94 : r == 10 ? 188 : r == 11 ? 375 : 750; }
  struct request_t { bool result; unsigned long timestamp; operator bool() { return result; } };
  request_t requestTemperatures() {
    _w->reset(); _w->skip(); _w->write(0x44);
    if (_wait) delay(millisToWaitForConversion(_res));
    return {true, millis()};
  }
  request_t requestTemperaturesByAddress(const uint8_t *a) {
    _w->reset(); _w->select(a); _w->write(0x44);
    if (_wait) delay(millisToWaitForConversion(_res));
    return {true, millis()};
  }
  request_t requestTemperaturesByIndex(uint8_t i) { DeviceAddress a; if (!getAddress(a, i)) return {false, millis()}; return requestTemperaturesByAddress(a); }
  int32_t getTemp(const uint8_t *a) {
    uint8_t sp[9];
    if (!readScratchPad(a, sp)) return DEVICE_DISCONNECTED_RAW;
    return (int32_t)(int16_t)((sp[1] << 8) | sp[0]) << 3;
  }
  float getTempC(const uint8_t *a) { int32_t r = getTemp(a); return r <= DEVICE_DISCONNECTED_RAW ? DEVICE_DISCONNECTED_C : r * 0.0078125f; }
  float getTempF(const uint8_t *a) { float c = getTempC(a); return c <= DEVICE_DISCONNECTED_C ? DEVICE_DISCONNECTED_F : toFahrenheit(c); }
  float getTempCByIndex(uint8_t i) { DeviceAddress a; if (!getAddress(a, i)) return DEVICE_DISCONNECTED_C; return getTempC(a); }
  float getTempFByIndex(uint8_t i) { DeviceAddress a; if (!getAddress(a, i)) return DEVICE_DISCONNECTED_F; return getTempF(a); }
  bool readScratchPad(const uint8_t *a, uint8_t *sp) {
    if (!_w->reset()) return false;
    _w->select(a); _w->write(0xBE);
    for (int i = 0; i < 9; i++) sp[i] = _w->read();
    _w->reset();
    return OneWire::crc8(sp, 8) == sp[8] && !(sp[0] == 0 && sp[1] == 0 && sp[4] == 0);
  }
  static float toFahrenheit(float c) { return c * 1.8f + 32.0f; }
  static float toCelsius(float f) { return (f - 32.0f) * 0.555555556f; }
 private:
  OneWire *_w = nullptr;
  uint8_t _count = 0, _res = 12;
  bool _wait = true;
};
