// ESP32Servo en el simulador: la misma clase Servo; los temporizadores no hacen falta.
#pragma once
#include "Servo.h"

class ESP32PWM {
 public:
  static void allocateTimer(int) {}
};
