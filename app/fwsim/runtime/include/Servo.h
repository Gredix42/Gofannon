// Librería Servo del simulador (misma interfaz que la de Arduino, la de Arduino-Pico y
// ESP32Servo): genera un PWM de 50 Hz con el ancho de pulso pedido.
#pragma once
#include "Arduino.h"

#define MIN_PULSE_WIDTH 544
#define MAX_PULSE_WIDTH 2400
#define DEFAULT_PULSE_WIDTH 1500
#define REFRESH_INTERVAL 20000

class Servo {
 public:
  uint8_t attach(int pin) { return attach(pin, MIN_PULSE_WIDTH, MAX_PULSE_WIDTH); }
  uint8_t attach(int pin, int minUs, int maxUs) {
    if (pin < 0 || pin >= 64) return 0;
    _pin = pin;
    _min = minUs;
    _max = maxUs;
    pinMode(pin, OUTPUT);
    apply();
    return 1;
  }
  void detach() {
    if (_pin < 0) return;
    host_pwm(_pin, -1, 0);
    digitalWrite(_pin, LOW);
    _pin = -1;
  }
  // como en Arduino: un valor < 200 es un ángulo; si no, microsegundos
  void write(int value) {
    if (value < 200) {
      if (value < 0) value = 0;
      if (value > 180) value = 180;
      _us = map(value, 0, 180, _min, _max);
    } else _us = value;
    apply();
  }
  void writeMicroseconds(int us) { _us = us; apply(); }
  int read() { return (int)map(_us, _min, _max, 0, 180); }
  int readMicroseconds() { return _us; }
  bool attached() { return _pin >= 0; }
  // ESP32Servo
  void setPeriodHertz(int hz) { if (hz > 0) _periodUs = 1000000.0 / hz; apply(); }

 private:
  void apply() {
    if (_pin < 0) return;
    host_pwm(_pin, (int)(_us / _periodUs * 65535.0 + 0.5), 1000000.0 / _periodUs);
  }
  int _pin = -1, _min = MIN_PULSE_WIDTH, _max = MAX_PULSE_WIDTH, _us = DEFAULT_PULSE_WIDTH;
  double _periodUs = REFRESH_INTERVAL;
};
