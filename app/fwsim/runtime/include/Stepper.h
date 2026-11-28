// Librería Stepper de Arduino en el simulador (misma interfaz y misma secuencia de bobinas).
// Para el 28BYJ-48 con ULN2003: Stepper motor(2048, IN1, IN3, IN2, IN4);
#pragma once
#include "Arduino.h"

class Stepper {
 public:
  Stepper(int steps, int p1, int p2) : _steps(steps), _n(2) { _p[0] = p1; _p[1] = p2; init(); }
  Stepper(int steps, int p1, int p2, int p3, int p4) : _steps(steps), _n(4) { _p[0] = p1; _p[1] = p2; _p[2] = p3; _p[3] = p4; init(); }
  void setSpeed(long rpm) { if (rpm > 0) _delayUs = 60L * 1000L * 1000L / _steps / rpm; }
  void step(int count) {
    int left = abs(count);
    int dir = count > 0 ? 1 : -1;
    while (left-- > 0) {
      _num = (_num + dir + _steps) % _steps;
      write(_num % 4);
      if (_delayUs >= 1000) delay(_delayUs / 1000);
      else delayMicroseconds(_delayUs);
    }
  }
  int version() { return 5; }

 private:
  void init() { for (int i = 0; i < _n; i++) pinMode(_p[i], OUTPUT); }
  void write(int k) {
    static const uint8_t S4[4] = {0b1010, 0b0110, 0b0101, 0b1001};
    static const uint8_t S2[4] = {0b01, 0b11, 0b10, 0b00};
    uint8_t v = _n == 4 ? S4[k] : S2[k];
    for (int i = 0; i < _n; i++) digitalWrite(_p[i], (v >> (_n - 1 - i)) & 1);
  }
  int _steps, _n, _p[4] = {0}, _num = 0;
  unsigned long _delayUs = 2000;
};
