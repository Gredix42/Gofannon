// LedControl (Eberhard Fahle) para el simulador: manda las mismas palabras de 16 bits con
// shiftOut y LOAD/CS, así que el MAX7219 del circuito las interpreta como el real.
#pragma once
#include "Arduino.h"

class LedControl {
 public:
  LedControl(int dataPin, int clkPin, int csPin, int numDevices = 1) : _din(dataPin), _clk(clkPin), _cs(csPin) {
    _n = numDevices < 1 ? 1 : numDevices > 8 ? 8 : numDevices;
    pinMode(_din, OUTPUT); pinMode(_clk, OUTPUT); pinMode(_cs, OUTPUT);
    digitalWrite(_cs, HIGH);
    memset(_status, 0, sizeof _status);
    for (int i = 0; i < _n; i++) {
      spiTransfer(i, 15, 0);      // sin test
      setScanLimit(i, 7);
      spiTransfer(i, 9, 0);       // sin decodificación
      clearDisplay(i);
      shutdown(i, true);          // como la original: arranca apagada
    }
  }
  int getDeviceCount() { return _n; }
  void shutdown(int addr, bool b) { if (addr >= 0 && addr < _n) spiTransfer(addr, 12, b ? 0 : 1); }
  void setScanLimit(int addr, int limit) { if (addr >= 0 && addr < _n && limit >= 0 && limit < 8) spiTransfer(addr, 11, limit); }
  void setIntensity(int addr, int intensity) { if (addr >= 0 && addr < _n && intensity >= 0 && intensity < 16) spiTransfer(addr, 10, intensity); }
  void clearDisplay(int addr) {
    if (addr < 0 || addr >= _n) return;
    for (int i = 0; i < 8; i++) { _status[addr * 8 + i] = 0; spiTransfer(addr, i + 1, 0); }
  }
  void setLed(int addr, int row, int column, bool state) {
    if (addr < 0 || addr >= _n || row < 0 || row > 7 || column < 0 || column > 7) return;
    uint8_t v = 0x80 >> column;
    if (state) _status[addr * 8 + row] |= v; else _status[addr * 8 + row] &= ~v;
    spiTransfer(addr, row + 1, _status[addr * 8 + row]);
  }
  void setRow(int addr, int row, uint8_t value) {
    if (addr < 0 || addr >= _n || row < 0 || row > 7) return;
    _status[addr * 8 + row] = value;
    spiTransfer(addr, row + 1, value);
  }
  void setColumn(int addr, int col, uint8_t value) {
    if (addr < 0 || addr >= _n || col < 0 || col > 7) return;
    for (int row = 0; row < 8; row++) setLed(addr, row, col, (value >> (7 - row)) & 1);
  }
  void setDigit(int addr, int digit, uint8_t value, bool dp) {
    static const uint8_t T[] = {0x7E, 0x30, 0x6D, 0x79, 0x33, 0x5B, 0x5F, 0x70, 0x7F, 0x7B, 0x77, 0x1F, 0x0D, 0x3D, 0x4F, 0x47};
    if (addr < 0 || addr >= _n || digit < 0 || digit > 7 || value > 15) return;
    uint8_t v = T[value] | (dp ? 0x80 : 0);
    _status[addr * 8 + digit] = v;
    spiTransfer(addr, digit + 1, v);
  }
  void setChar(int addr, int digit, char value, bool dp) {
    uint8_t v = value >= '0' && value <= '9' ? 0 : 0;
    if (value >= '0' && value <= '9') { setDigit(addr, digit, value - '0', dp); return; }
    if (value == '-') v = 0x01;
    _status[addr * 8 + digit] = v | (dp ? 0x80 : 0);
    spiTransfer(addr, digit + 1, _status[addr * 8 + digit]);
  }

 private:
  void spiTransfer(int addr, uint8_t opcode, uint8_t data) {
    uint8_t buf[16];
    memset(buf, 0, sizeof buf);
    int offset = addr * 2, maxbytes = _n * 2;
    buf[offset + 1] = opcode;
    buf[offset] = data;
    digitalWrite(_cs, LOW);
    for (int i = maxbytes; i > 0; i--) shiftOut(_din, _clk, MSBFIRST, buf[i - 1]);
    digitalWrite(_cs, HIGH);
  }
  int _din, _clk, _cs, _n;
  uint8_t _status[64];
};
