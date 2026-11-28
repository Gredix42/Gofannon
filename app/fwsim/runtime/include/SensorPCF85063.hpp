// RTC PCF85063 simulado: usa el reloj del navegador más un desfase ajustable.
#pragma once
#include "Arduino.h"
#include "Wire.h"

class RTC_DateTime {
 public:
  RTC_DateTime() {}
  RTC_DateTime(uint16_t y, uint8_t mo, uint8_t d, uint8_t h, uint8_t mi, uint8_t s)
      : _y(y), _mo(mo), _d(d), _h(h), _mi(mi), _s(s) {}
  uint16_t getYear() const { return _y; }
  uint8_t getMonth() const { return _mo; }
  uint8_t getDay() const { return _d; }
  uint8_t getHour() const { return _h; }
  uint8_t getMinute() const { return _mi; }
  uint8_t getSecond() const { return _s; }
  uint8_t getWeek() const { return _w; }
  void setWeek(uint8_t w) { _w = w; }

 private:
  uint16_t _y = 2000;
  uint8_t _mo = 1, _d = 1, _h = 0, _mi = 0, _s = 0, _w = 0;
};

class SensorPCF85063 {
 public:
  bool begin(TwoWire &w, int sda = -1, int scl = -1) { return true; }
  bool begin(TwoWire &w, uint8_t addr, int sda, int scl) { return true; }
  RTC_DateTime getDateTime() {
    time_t t = (time_t)host_epoch();
    struct tm v;
    gmtime_r(&t, &v);
    RTC_DateTime d(v.tm_year + 1900, v.tm_mon + 1, v.tm_mday, v.tm_hour, v.tm_min, v.tm_sec);
    d.setWeek(v.tm_wday);
    return d;
  }
  void setDateTime(const RTC_DateTime &d) {
    struct tm v = {};
    v.tm_year = d.getYear() - 1900;
    v.tm_mon = d.getMonth() - 1;
    v.tm_mday = d.getDay();
    v.tm_hour = d.getHour();
    v.tm_min = d.getMinute();
    v.tm_sec = d.getSecond();
    host_set_epoch((double)timegm(&v));
  }
  void setDateTime(uint16_t y, uint8_t mo, uint8_t d, uint8_t h, uint8_t mi, uint8_t s) {
    setDateTime(RTC_DateTime(y, mo, d, h, mi, s));
  }
  bool isClockIntegrityGuaranteed() { return true; }
  void start() {}
  void stop() {}
};
