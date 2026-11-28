// Núcleo común de BMP280/BME280 para el simulador: calibración y fórmulas enteras de Bosch
// (las mismas que usan las librerías de Adafruit).
#pragma once
#include "fwsim_i2creg.h"
#include <math.h>

class FwsimBMx280 {
 public:
  bool beginCommon(uint8_t addr, TwoWire *w, uint8_t chipId, bool hum) {
    _r.w = w ? w : &Wire;
    _r.addr = addr;
    _hum = hum;
    _r.w->begin();
    if (!_r.probe()) return false;
    _id = _r.read8(0xD0);
    if (_id != chipId) return false;
    _r.write8(0xE0, 0xB6);   // reinicio
    delay(10);
    readCal();
    if (hum) _r.write8(0xF2, 0x05);
    _r.write8(0xF5, 0x00);
    _r.write8(0xF4, 0xB7);   // x16 / x16, modo normal
    delay(100);
    return true;
  }
  float readTemperature() {
    int32_t adc = read20(0xFA);
    if (adc == 0x80000) return NAN;
    int32_t v1 = ((((adc >> 3) - ((int32_t)T1 << 1))) * ((int32_t)T2)) >> 11;
    int32_t v2 = (((((adc >> 4) - ((int32_t)T1)) * ((adc >> 4) - ((int32_t)T1))) >> 12) * ((int32_t)T3)) >> 14;
    _tfine = v1 + v2;
    return ((_tfine * 5 + 128) >> 8) / 100.0f;
  }
  float readPressure() {
    readTemperature();
    int32_t adc = read20(0xF7);
    if (adc == 0x80000) return NAN;
    int64_t v1 = ((int64_t)_tfine) - 128000;
    int64_t v2 = v1 * v1 * (int64_t)P6;
    v2 = v2 + ((v1 * (int64_t)P5) << 17);
    v2 = v2 + (((int64_t)P4) << 35);
    v1 = ((v1 * v1 * (int64_t)P3) >> 8) + ((v1 * (int64_t)P2) << 12);
    v1 = (((((int64_t)1) << 47) + v1)) * ((int64_t)P1) >> 33;
    if (v1 == 0) return 0;
    int64_t p = 1048576 - adc;
    p = (((p << 31) - v2) * 3125) / v1;
    v1 = (((int64_t)P9) * (p >> 13) * (p >> 13)) >> 25;
    v2 = (((int64_t)P8) * p) >> 19;
    p = ((p + v1 + v2) >> 8) + (((int64_t)P7) << 4);
    return (float)p / 256.0f;
  }
  float readHumidity() {
    if (!_hum) return NAN;
    readTemperature();
    int32_t adc = _r.read16BE(0xFD);
    if (adc == 0x8000) return NAN;
    int32_t v = (_tfine - ((int32_t)76800));
    v = (((((adc << 14) - (((int32_t)H4) << 20) - (((int32_t)H5) * v)) + ((int32_t)16384)) >> 15) *
         (((((((v * ((int32_t)H6)) >> 10) * (((v * ((int32_t)H3)) >> 11) + ((int32_t)32768))) >> 10) + ((int32_t)2097152)) *
               ((int32_t)H2) + 8192) >> 14));
    v = (v - (((((v >> 15) * (v >> 15)) >> 7) * ((int32_t)H1)) >> 4));
    v = (v < 0) ? 0 : v;
    v = (v > 419430400) ? 419430400 : v;
    return (v >> 12) / 1024.0f;
  }
  float readAltitude(float seaLevelhPa = 1013.25f) {
    float atm = readPressure() / 100.0f;
    return 44330.0f * (1.0f - powf(atm / seaLevelhPa, 0.1903f));
  }
  float seaLevelForAltitude(float altitude, float atm) { return atm / powf(1.0f - (altitude / 44330.0f), 5.255f); }
  uint32_t sensorID() { return _id; }

 protected:
  int32_t read20(uint8_t reg) { uint8_t b[3] = {0x80, 0, 0}; _r.read(reg, b, 3); return ((int32_t)b[0] << 12) | ((int32_t)b[1] << 4) | (b[2] >> 4); }
  void readCal() {
    T1 = _r.read16LE(0x88); T2 = _r.readS16LE(0x8A); T3 = _r.readS16LE(0x8C);
    P1 = _r.read16LE(0x8E); P2 = _r.readS16LE(0x90); P3 = _r.readS16LE(0x92); P4 = _r.readS16LE(0x94); P5 = _r.readS16LE(0x96);
    P6 = _r.readS16LE(0x98); P7 = _r.readS16LE(0x9A); P8 = _r.readS16LE(0x9C); P9 = _r.readS16LE(0x9E);
    if (_hum) {
      H1 = _r.read8(0xA1); H2 = _r.readS16LE(0xE1); H3 = _r.read8(0xE3);
      uint8_t e4 = _r.read8(0xE4), e5 = _r.read8(0xE5), e6 = _r.read8(0xE6);
      H4 = ((int8_t)e4 << 4) | (e5 & 0x0F);
      H5 = ((int8_t)e6 << 4) | (e5 >> 4);
      H6 = (int8_t)_r.read8(0xE7);
    }
  }
  FwsimI2CReg _r;
  bool _hum = false;
  uint8_t _id = 0;
  int32_t _tfine = 0;
  uint16_t T1 = 0, P1 = 0;
  int16_t T2 = 0, T3 = 0, P2 = 0, P3 = 0, P4 = 0, P5 = 0, P6 = 0, P7 = 0, P8 = 0, P9 = 0;
  uint8_t H1 = 0, H3 = 0;
  int16_t H2 = 0, H4 = 0, H5 = 0;
  int8_t H6 = 0;
};
