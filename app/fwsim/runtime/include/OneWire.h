// OneWire (Paul Stoffregen) para el simulador: el mismo protocolo por bit-banging con los
// tiempos de la librería original, así que el DS18B20 del circuito contesta de verdad.
// Necesita la pull-up de 4,7 kΩ en la línea, como en la realidad.
#pragma once
#include "Arduino.h"

class OneWire {
 public:
  OneWire() {}
  explicit OneWire(uint8_t pin) { begin(pin); }
  void begin(uint8_t pin) { _pin = pin; pinMode(_pin, INPUT); reset_search(); }
  uint8_t reset() {
    pinMode(_pin, INPUT);
    uint8_t retries = 125;
    do { if (--retries == 0) return 0; delayMicroseconds(2); } while (!digitalRead(_pin));
    digitalWrite(_pin, LOW); pinMode(_pin, OUTPUT);
    delayMicroseconds(480);
    pinMode(_pin, INPUT);
    delayMicroseconds(70);
    uint8_t r = !digitalRead(_pin);
    delayMicroseconds(410);
    return r;
  }
  void write_bit(uint8_t v) {
    digitalWrite(_pin, LOW); pinMode(_pin, OUTPUT);
    if (v & 1) { delayMicroseconds(10); pinMode(_pin, INPUT); delayMicroseconds(55); }
    else { delayMicroseconds(65); pinMode(_pin, INPUT); delayMicroseconds(5); }
  }
  uint8_t read_bit() {
    digitalWrite(_pin, LOW); pinMode(_pin, OUTPUT);
    delayMicroseconds(3);
    pinMode(_pin, INPUT);
    delayMicroseconds(10);
    uint8_t r = digitalRead(_pin);
    delayMicroseconds(53);
    return r;
  }
  void write(uint8_t v, uint8_t power = 0) { for (uint8_t m = 1; m; m <<= 1) write_bit(v & m ? 1 : 0); }
  void write_bytes(const uint8_t *b, uint16_t n, bool power = 0) { for (uint16_t i = 0; i < n; i++) write(b[i]); }
  uint8_t read() { uint8_t r = 0; for (uint8_t m = 1; m; m <<= 1) if (read_bit()) r |= m; return r; }
  void read_bytes(uint8_t *b, uint16_t n) { for (uint16_t i = 0; i < n; i++) b[i] = read(); }
  void select(const uint8_t rom[8]) { write(0x55); for (int i = 0; i < 8; i++) write(rom[i]); }
  void skip() { write(0xCC); }
  void depower() { pinMode(_pin, INPUT); }
  void reset_search() { _lastDisc = 0; _lastDevice = false; _lastFamDisc = 0; for (int i = 7; i >= 0; i--) _rom[i] = 0; }
  void target_search(uint8_t family) { _rom[0] = family; for (int i = 1; i < 8; i++) _rom[i] = 0; _lastDisc = 64; _lastFamDisc = 0; _lastDevice = false; }
  bool search(uint8_t *newAddr, bool searchMode = true) {
    uint8_t idBit = 1, lastZero = 0, romByte = 0, romMask = 1, dir;
    bool result = false;
    if (!_lastDevice) {
      if (!reset()) { _lastDisc = 0; _lastDevice = false; _lastFamDisc = 0; return false; }
      write(searchMode ? 0xF0 : 0xEC);
      do {
        uint8_t b = read_bit(), cb = read_bit();
        if (b && cb) break;
        if (b != cb) dir = b;
        else {
          if (idBit < _lastDisc) dir = (_rom[romByte] & romMask) > 0;
          else dir = idBit == _lastDisc;
          if (dir == 0) { lastZero = idBit; if (lastZero < 9) _lastFamDisc = lastZero; }
        }
        if (dir) _rom[romByte] |= romMask; else _rom[romByte] &= ~romMask;
        write_bit(dir);
        idBit++; romMask <<= 1;
        if (romMask == 0) { romByte++; romMask = 1; }
      } while (romByte < 8);
      if (!(idBit < 65)) { _lastDisc = lastZero; if (_lastDisc == 0) _lastDevice = true; result = true; }
    }
    if (!result || !_rom[0]) { _lastDisc = 0; _lastDevice = false; _lastFamDisc = 0; result = false; }
    else for (int i = 0; i < 8; i++) newAddr[i] = _rom[i];
    return result;
  }
  static uint8_t crc8(const uint8_t *addr, uint8_t len) {
    uint8_t crc = 0;
    while (len--) {
      uint8_t in = *addr++;
      for (uint8_t i = 8; i; i--) { uint8_t mix = (crc ^ in) & 0x01; crc >>= 1; if (mix) crc ^= 0x8C; in >>= 1; }
    }
    return crc;
  }
  static bool check_crc16(const uint8_t *, uint16_t, const uint8_t *, uint16_t = 0) { return true; }
 private:
  uint8_t _pin = 255;
  uint8_t _rom[8];
  uint8_t _lastDisc = 0, _lastFamDisc = 0;
  bool _lastDevice = false;
};
