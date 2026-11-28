// Print de Arduino (print/println/printf) para Serial y Arduino_GFX.
#pragma once
#include <stdint.h>
#include <stddef.h>
#include <stdarg.h>
#include <stdio.h>
#include "WString.h"

#define DEC 10
#define HEX 16
#define OCT 8
#define BIN 2

class Printable;

class Print {
 public:
  virtual ~Print() {}
  virtual size_t write(uint8_t c) = 0;
  virtual size_t write(const uint8_t *buf, size_t n) {
    size_t k = 0;
    while (n--) k += write(*buf++);
    return k;
  }
  size_t write(const char *str) { return str ? write((const uint8_t *)str, strlen(str)) : 0; }
  size_t write(const char *buf, size_t n) { return write((const uint8_t *)buf, n); }
  virtual int availableForWrite() { return 0; }
  virtual void flush() {}

  size_t print(const __FlashStringHelper *s) { return write(reinterpret_cast<const char *>(s)); }
  size_t print(const String &s) { return write(s.c_str()); }
  size_t print(const char *s) { return write(s); }
  size_t print(char c) { return write((uint8_t)c); }
  size_t print(unsigned char v, int base = DEC) { return printNum((unsigned long long)v, base); }
  size_t print(int v, int base = DEC) { return printSigned(v, base); }
  size_t print(unsigned int v, int base = DEC) { return printNum(v, base); }
  size_t print(long v, int base = DEC) { return printSigned(v, base); }
  size_t print(unsigned long v, int base = DEC) { return printNum(v, base); }
  size_t print(long long v, int base = DEC) { return printSigned(v, base); }
  size_t print(unsigned long long v, int base = DEC) { return printNum(v, base); }
  size_t print(double v, int dec = 2) { char b[64]; snprintf(b, sizeof b, "%.*f", dec, v); return write(b); }

  size_t println() { return write("\r\n"); }
  template <typename T> size_t println(const T &v) { size_t n = print(v); return n + println(); }
  template <typename T> size_t println(const T &v, int b) { size_t n = print(v, b); return n + println(); }

  size_t printf(const char *fmt, ...) __attribute__((format(printf, 2, 3))) {
    char loc[256];
    va_list ap; va_start(ap, fmt);
    int len = vsnprintf(loc, sizeof loc, fmt, ap);
    va_end(ap);
    if (len < 0) return 0;
    if (len < (int)sizeof loc) return write((const uint8_t *)loc, len);
    char *big = (char *)malloc(len + 1);
    if (!big) return 0;
    va_start(ap, fmt); vsnprintf(big, len + 1, fmt, ap); va_end(ap);
    size_t n = write((const uint8_t *)big, len);
    free(big);
    return n;
  }

 private:
  size_t printSigned(long long v, int base) {
    if (base == 10 && v < 0) return write('-') + printNum((unsigned long long)(-v), base);
    return printNum((unsigned long long)v, base);
  }
  size_t printNum(unsigned long long v, int base) {
    if (base < 2) base = 10;
    char buf[70]; int i = 68; buf[69] = 0;
    if (!v) buf[i--] = '0';
    while (v) { int d = (int)(v % base); buf[i--] = (char)(d < 10 ? '0' + d : 'A' + d - 10); v /= base; }
    return write(&buf[i + 1]);
  }
};

class Stream : public Print {
 public:
  virtual int available() = 0;
  virtual int read() = 0;
  virtual int peek() = 0;
  unsigned long _timeout = 1000;
  void setTimeout(unsigned long t) { _timeout = t; }
  size_t readBytes(uint8_t *buf, size_t n);
  size_t readBytes(char *buf, size_t n) { return readBytes((uint8_t *)buf, n); }
  String readStringUntil(char term);
  String readString();
  int timedRead();
};
