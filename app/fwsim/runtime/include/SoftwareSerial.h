// SoftwareSerial para el simulador: lee y escribe a nivel de byte con el módulo serie del
// circuito conectado a esos pines (GPS, HC-05...). La velocidad no influye.
#pragma once
#include "Arduino.h"
#include "fwhost.h"

class SoftwareSerial : public Stream {
 public:
  SoftwareSerial(uint8_t rx, uint8_t tx, bool inverse = false) : _rx(rx), _tx(tx) {}
  void begin(long speed) { pinMode(_tx, OUTPUT); digitalWrite(_tx, HIGH); pinMode(_rx, INPUT_PULLUP); _listening = true; }
  void end() { _listening = false; }
  bool listen() { bool was = _listening; _listening = true; return !was; }
  bool isListening() { return _listening; }
  bool stopListening() { bool was = _listening; _listening = false; return was; }
  bool overflow() { return false; }
  size_t write(uint8_t c) override { host_uart_write(_tx, &c, 1); return 1; }
  size_t write(const uint8_t *b, size_t n) override { host_uart_write(_tx, b, (int)n); return n; }
  using Print::write;
  int available() override { return _listening ? host_uart_avail(_rx) : 0; }
  int read() override { return _listening ? host_uart_read(_rx) : -1; }
  int peek() override { return _listening ? host_uart_peek(_rx) : -1; }
  void flush() override {}
  operator bool() { return true; }
 private:
  uint8_t _rx, _tx;
  bool _listening = false;
};
