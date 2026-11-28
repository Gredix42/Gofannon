// TM1637Display (avishorp) para el simulador: mismo protocolo por bit-banging (pinMode como
// drenador abierto), así que el TM1637 del circuito lo decodifica como el real.
#pragma once
#include "Arduino.h"

#define SEG_A 0b00000001
#define SEG_B 0b00000010
#define SEG_C 0b00000100
#define SEG_D 0b00001000
#define SEG_E 0b00010000
#define SEG_F 0b00100000
#define SEG_G 0b01000000
#define SEG_DP 0b10000000
#define DEFAULT_BIT_DELAY 100

class TM1637Display {
 public:
  TM1637Display(uint8_t clk, uint8_t dio, unsigned int bitDelay = DEFAULT_BIT_DELAY) : _clk(clk), _dio(dio), _bd(bitDelay) {
    pinMode(_clk, INPUT); pinMode(_dio, INPUT);
    digitalWrite(_clk, LOW); digitalWrite(_dio, LOW);
  }
  void setBrightness(uint8_t b, bool on = true) { _br = (b & 0x7) | (on ? 0x08 : 0x00); }
  void setSegments(const uint8_t segments[], uint8_t length = 4, uint8_t pos = 0) {
    start(); writeByte(0x40); stop();
    start(); writeByte(0xC0 + (pos & 0x03));
    for (uint8_t k = 0; k < length; k++) writeByte(segments[k]);
    stop();
    start(); writeByte(0x80 + (_br & 0x0f)); stop();
  }
  void clear() { uint8_t d[] = {0, 0, 0, 0}; setSegments(d); }
  void showNumberDec(int num, bool leading_zero = false, uint8_t length = 4, uint8_t pos = 0) { showNumberDecEx(num, 0, leading_zero, length, pos); }
  void showNumberDecEx(int num, uint8_t dots = 0, bool leading_zero = false, uint8_t length = 4, uint8_t pos = 0) { showNumberBaseEx(num < 0 ? -10 : 10, num < 0 ? -num : num, dots, leading_zero, length, pos); }
  void showNumberHexEx(uint16_t num, uint8_t dots = 0, bool leading_zero = false, uint8_t length = 4, uint8_t pos = 0) { showNumberBaseEx(16, num, dots, leading_zero, length, pos); }
  static uint8_t encodeDigit(uint8_t d) { static const uint8_t T[] = {0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f, 0x77, 0x7c, 0x39, 0x5e, 0x79, 0x71}; return T[d & 0x0f]; }

 private:
  void showNumberBaseEx(int8_t base, uint16_t num, uint8_t dots, bool lz, uint8_t length, uint8_t pos) {
    bool neg = false;
    if (base < 0) { base = -base; neg = true; }
    uint8_t digits[4];
    if (num == 0 && !lz) {
      for (uint8_t i = 0; i < (length - 1); i++) digits[i] = 0;
      digits[length - 1] = encodeDigit(0);
    } else {
      for (int i = length - 1; i >= 0; --i) {
        uint8_t digit = num % base;
        if (digit == 0 && num == 0 && !lz) digits[i] = 0;
        else digits[i] = encodeDigit(digit);
        if (digit == 0 && num == 0 && neg) { digits[i] = SEG_G; neg = false; }
        num /= base;
      }
    }
    if (dots != 0) for (int i = 0; i < length; ++i) { digits[i] |= (dots & 0x80); dots <<= 1; }
    setSegments(digits, length, pos);
  }
  void bitDelay() { delayMicroseconds(_bd); }
  void start() { pinMode(_dio, OUTPUT); bitDelay(); }
  void stop() { pinMode(_dio, OUTPUT); bitDelay(); pinMode(_clk, INPUT); bitDelay(); pinMode(_dio, INPUT); bitDelay(); }
  bool writeByte(uint8_t b) {
    uint8_t data = b;
    for (uint8_t i = 0; i < 8; i++) {
      pinMode(_clk, OUTPUT); bitDelay();
      if (data & 0x01) pinMode(_dio, INPUT); else pinMode(_dio, OUTPUT);
      bitDelay();
      pinMode(_clk, INPUT); bitDelay();
      data = data >> 1;
    }
    pinMode(_clk, OUTPUT); pinMode(_dio, INPUT); bitDelay();
    pinMode(_clk, INPUT); bitDelay();
    uint8_t ack = digitalRead(_dio);
    if (ack == 0) pinMode(_dio, OUTPUT);
    bitDelay();
    pinMode(_clk, OUTPUT); bitDelay();
    return ack;
  }
  uint8_t _clk, _dio;
  unsigned int _bd;
  uint8_t _br = 0x0f;
};
