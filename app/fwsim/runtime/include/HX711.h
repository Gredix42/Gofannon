// HX711 (bogde) para el simulador: lee los 24 bits por SCK/DOUT como la original.
#pragma once
#include "Arduino.h"

class HX711 {
 public:
  void begin(uint8_t dout, uint8_t sck, uint8_t gain = 128) {
    _dout = dout; _sck = sck;
    pinMode(_sck, OUTPUT); pinMode(_dout, INPUT_PULLUP);
    set_gain(gain);
  }
  bool is_ready() { return digitalRead(_dout) == LOW; }
  void wait_ready(unsigned long d = 0) { while (!is_ready()) delay(d); }
  bool wait_ready_retry(int retries = 3, unsigned long d = 0) { for (int i = 0; i < retries; i++) { if (is_ready()) return true; delay(d); } return false; }
  bool wait_ready_timeout(unsigned long timeout = 1000, unsigned long d = 0) { unsigned long t = millis(); while (millis() - t < timeout) { if (is_ready()) return true; delay(d); } return false; }
  void set_gain(uint8_t gain = 128) { _gain = gain == 64 ? 3 : gain == 32 ? 2 : 1; digitalWrite(_sck, LOW); read(); }
  long read() {
    wait_ready();
    uint32_t v = 0;
    for (int i = 0; i < 24; i++) {
      digitalWrite(_sck, HIGH); delayMicroseconds(1);
      v = (v << 1) | (digitalRead(_dout) ? 1 : 0);
      digitalWrite(_sck, LOW); delayMicroseconds(1);
    }
    for (int i = 0; i < _gain; i++) { digitalWrite(_sck, HIGH); delayMicroseconds(1); digitalWrite(_sck, LOW); delayMicroseconds(1); }
    if (v & 0x800000) v |= 0xFF000000;
    return (long)(int32_t)v;
  }
  long read_average(uint8_t times = 10) { long s = 0; for (uint8_t i = 0; i < times; i++) { s += read(); delay(0); } return s / times; }
  double get_value(uint8_t times = 1) { return read_average(times) - _offset; }
  float get_units(uint8_t times = 1) { return get_value(times) / _scale; }
  void tare(uint8_t times = 10) { set_offset(read_average(times)); }
  void set_scale(float s = 1.f) { _scale = s; }
  float get_scale() { return _scale; }
  void set_offset(long o = 0) { _offset = o; }
  long get_offset() { return _offset; }
  void power_down() { digitalWrite(_sck, LOW); digitalWrite(_sck, HIGH); delayMicroseconds(70); }
  void power_up() { digitalWrite(_sck, LOW); }
 private:
  uint8_t _dout = 0, _sck = 0, _gain = 1;
  long _offset = 0;
  float _scale = 1.f;
};
