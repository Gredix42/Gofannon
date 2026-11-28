// Ayudas de las librerías de sensores del simulador: leer/escribir registros por I2C.
// Usan el bus de verdad, así que el chip simulado del circuito es el que contesta.
#pragma once
#include "Wire.h"

struct FwsimI2CReg {
  TwoWire *w = &Wire;
  uint8_t addr = 0;
  bool probe() { w->beginTransmission(addr); return w->endTransmission() == 0; }
  void write8(uint8_t reg, uint8_t v) { w->beginTransmission(addr); w->write(reg); w->write(v); w->endTransmission(); }
  bool read(uint8_t reg, uint8_t *buf, size_t n) {
    w->beginTransmission(addr); w->write(reg);
    if (w->endTransmission(false) != 0) return false;
    if (w->requestFrom((uint16_t)addr, n, true) != n) return false;
    for (size_t i = 0; i < n; i++) buf[i] = (uint8_t)w->read();
    return true;
  }
  uint8_t read8(uint8_t reg) { uint8_t v = 0; read(reg, &v, 1); return v; }
  uint16_t read16LE(uint8_t reg) { uint8_t b[2] = {0, 0}; read(reg, b, 2); return b[0] | (b[1] << 8); }
  int16_t readS16LE(uint8_t reg) { return (int16_t)read16LE(reg); }
  uint16_t read16BE(uint8_t reg) { uint8_t b[2] = {0, 0}; read(reg, b, 2); return (b[0] << 8) | b[1]; }
};
