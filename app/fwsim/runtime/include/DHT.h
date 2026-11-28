// Librería DHT del simulador, compatible con la de Adafruit ("DHT sensor library").
// Lee el sensor de verdad con el protocolo de un hilo (pulsos de 26/70 µs) contra el DHT
// emulado, así que si el cableado o el pull-up están mal, falla igual que en la placa.
#pragma once
#include "Arduino.h"

#define DHT11 11
#define DHT12 12
#define DHT21 21
#define DHT22 22
#define AM2301 21

class DHT {
 public:
  DHT(uint8_t pin, uint8_t type, uint8_t count = 6) : _pin(pin), _type(type) {}
  void begin(uint8_t usec = 55) {
    _pull = usec;
    pinMode(_pin, INPUT_PULLUP);
    _last = millis() - 2000;
  }
  float readTemperature(bool fahrenheit = false, bool force = false) {
    if (!read(force)) return NAN;
    float f;
    if (_type == DHT11) {
      f = _data[2] + (_data[3] & 0x0f) * 0.1f;
      if (_data[3] & 0x80) f = -f;
    } else {
      f = (((_data[2] & 0x7f) << 8) | _data[3]) * 0.1f;
      if (_data[2] & 0x80) f = -f;
    }
    return fahrenheit ? convertCtoF(f) : f;
  }
  float readHumidity(bool force = false) {
    if (!read(force)) return NAN;
    if (_type == DHT11) return _data[0] + _data[1] * 0.1f;
    return ((_data[0] << 8) | _data[1]) * 0.1f;
  }
  float convertCtoF(float c) { return c * 1.8f + 32; }
  float convertFtoC(float f) { return (f - 32) * 0.55555f; }
  float computeHeatIndex(bool isFahrenheit = true) { return computeHeatIndex(readTemperature(isFahrenheit), readHumidity(), isFahrenheit); }
  float computeHeatIndex(float t, float h, bool isFahrenheit = true) {
    float tf = isFahrenheit ? t : convertCtoF(t);
    float hi = 0.5f * (tf + 61.0f + ((tf - 68.0f) * 1.2f) + (h * 0.094f));
    if (hi > 79) {
      hi = -42.379f + 2.04901523f * tf + 10.14333127f * h - 0.22475541f * tf * h - 0.00683783f * tf * tf -
           0.05481717f * h * h + 0.00122874f * tf * tf * h + 0.00085282f * tf * h * h - 0.00000199f * tf * tf * h * h;
      if (h < 13 && tf >= 80 && tf <= 112) hi -= ((13.0f - h) * 0.25f) * sqrtf((17.0f - fabsf(tf - 95.0f)) * 0.05882f);
      else if (h > 85 && tf >= 80 && tf <= 87) hi += ((h - 85.0f) * 0.1f) * ((87.0f - tf) * 0.2f);
    }
    return isFahrenheit ? hi : convertFtoC(hi);
  }

  bool read(bool force = false) {
    uint32_t now = millis();
    if (!force && (now - _last) < 2000) return _ok;
    _last = now;
    memset(_data, 0, sizeof _data);
    // señal de inicio: LOW (DHT11 ≥ 18 ms, DHT22 ≥ 1 ms) y soltar la línea
    pinMode(_pin, INPUT_PULLUP);
    delay(1);
    pinMode(_pin, OUTPUT);
    digitalWrite(_pin, LOW);
    delay(_type == DHT11 ? 20 : 1);
    pinMode(_pin, INPUT_PULLUP);
    delayMicroseconds(_pull);
    // respuesta: 80 µs en LOW y 80 µs en HIGH; después, 40 bits
    if (pulse(LOW) == TIMEOUT || pulse(HIGH) == TIMEOUT) { _ok = false; return false; }
    for (int i = 0; i < 40; i++) {
      uint32_t lo = pulse(LOW), hi = pulse(HIGH);
      if (lo == TIMEOUT || hi == TIMEOUT) { _ok = false; return false; }
      _data[i / 8] <<= 1;
      if (hi > lo) _data[i / 8] |= 1;  // un "1" dura ~70 µs en alto; un "0", ~26 µs
    }
    _ok = _data[4] == ((_data[0] + _data[1] + _data[2] + _data[3]) & 0xff);
    return _ok;
  }

 private:
  static const uint32_t TIMEOUT = 0xffffffffu;
  uint32_t pulse(int level) {
    uint32_t t0 = micros();
    while (digitalRead(_pin) == level) {
      if (micros() - t0 > 1000) return TIMEOUT;
    }
    return micros() - t0;
  }
  uint8_t _pin, _type, _pull = 55;
  uint8_t _data[5] = {0};
  uint32_t _last = 0;
  bool _ok = false;
};
