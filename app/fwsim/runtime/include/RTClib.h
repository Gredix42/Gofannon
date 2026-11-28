// RTClib (Adafruit) para el simulador: DateTime, TimeSpan y RTC_DS3231 (lee el DS3231 del
// circuito por I2C). RTC_DS1307 y RTC_Millis también existen; el primero habla con 0x68 igual.
#pragma once
#include "fwsim_i2creg.h"
#include <stdio.h>
#include <string.h>

#define SECONDS_PER_DAY 86400L
#define SECONDS_FROM_1970_TO_2000 946684800

class TimeSpan {
 public:
  TimeSpan(int32_t s = 0) : _s(s) {}
  TimeSpan(int16_t d, int8_t h, int8_t m, int8_t s) : _s((int32_t)d * 86400L + (int32_t)h * 3600 + (int32_t)m * 60 + s) {}
  int16_t days() const { return _s / 86400L; }
  int8_t hours() const { return _s / 3600 % 24; }
  int8_t minutes() const { return _s / 60 % 60; }
  int8_t seconds() const { return _s % 60; }
  int32_t totalseconds() const { return _s; }
  TimeSpan operator+(const TimeSpan &r) const { return TimeSpan(_s + r._s); }
  TimeSpan operator-(const TimeSpan &r) const { return TimeSpan(_s - r._s); }
 private:
  int32_t _s;
};

class DateTime {
 public:
  DateTime(uint32_t t = SECONDS_FROM_1970_TO_2000) {
    t -= SECONDS_FROM_1970_TO_2000;
    ss = t % 60; t /= 60; mm = t % 60; t /= 60; hh = t % 24;
    uint16_t days = t / 24, leap;
    for (yOff = 0;; ++yOff) { leap = yOff % 4 == 0; if (days < 365U + leap) break; days -= 365 + leap; }
    for (m = 1; m < 12; ++m) { uint8_t dpm = dim(m); if (leap && m == 2) ++dpm; if (days < dpm) break; days -= dpm; }
    d = days + 1;
  }
  DateTime(uint16_t year, uint8_t month, uint8_t day, uint8_t hour = 0, uint8_t min = 0, uint8_t sec = 0) {
    if (year >= 2000U) year -= 2000U;
    yOff = year; m = month; d = day; hh = hour; mm = min; ss = sec;
  }
  DateTime(const DateTime &c) = default;
  DateTime &operator=(const DateTime &c) = default;
  // DateTime(F(__DATE__), F(__TIME__)): "Nov 16 2026", "21:30:00"
  DateTime(const char *date, const char *time) { parse(date, time); }
  DateTime(const __FlashStringHelper *date, const __FlashStringHelper *time) { parse((const char *)date, (const char *)time); }
  bool isValid() const { return yOff < 100 && m >= 1 && m <= 12 && d >= 1 && d <= 31 && hh < 24 && mm < 60 && ss < 60; }
  uint16_t year() const { return 2000U + yOff; }
  uint8_t month() const { return m; }
  uint8_t day() const { return d; }
  uint8_t hour() const { return hh; }
  uint8_t twelveHour() const { return hh == 0 || hh == 12 ? 12 : hh % 12; }
  uint8_t isPM() const { return hh >= 12; }
  uint8_t minute() const { return mm; }
  uint8_t second() const { return ss; }
  uint8_t dayOfTheWeek() const { return (date2days() + 6) % 7; }   // 0 = domingo
  uint32_t secondstime() const { return time2ulong(date2days(), hh, mm, ss); }
  uint32_t unixtime() const { return secondstime() + SECONDS_FROM_1970_TO_2000; }
  String timestamp(int opt = 0) const {
    char b[25];
    if (opt == 1) snprintf(b, sizeof b, "%02d:%02d:%02d", hh, mm, ss);
    else if (opt == 2) snprintf(b, sizeof b, "%04u-%02d-%02d", year(), m, d);
    else snprintf(b, sizeof b, "%04u-%02d-%02dT%02d:%02d:%02d", year(), m, d, hh, mm, ss);
    return String(b);
  }
  enum timestampOpt { TIMESTAMP_FULL, TIMESTAMP_TIME, TIMESTAMP_DATE };
  // toString("hh:mm:ss DD/MM/YYYY") sustituye los marcadores en el propio búfer
  char *toString(char *buf) const {
    for (size_t i = 0; buf[i]; i++) {
      auto two = [&](uint8_t v) { buf[i] = '0' + v / 10; buf[i + 1] = '0' + v % 10; i++; };
      if (!strncmp(buf + i, "hh", 2)) two(hh);
      else if (!strncmp(buf + i, "mm", 2)) two(mm);
      else if (!strncmp(buf + i, "ss", 2)) two(ss);
      else if (!strncmp(buf + i, "DD", 2)) two(d);
      else if (!strncmp(buf + i, "MM", 2)) two(m);
      else if (!strncmp(buf + i, "YYYY", 4)) { two(20); i++; two(yOff); }
      else if (!strncmp(buf + i, "YY", 2)) two(yOff);
    }
    return buf;
  }
  DateTime operator+(const TimeSpan &s) const { return DateTime(unixtime() + s.totalseconds()); }
  DateTime operator-(const TimeSpan &s) const { return DateTime(unixtime() - s.totalseconds()); }
  TimeSpan operator-(const DateTime &r) const { return TimeSpan((int32_t)(unixtime() - r.unixtime())); }
  bool operator<(const DateTime &r) const { return unixtime() < r.unixtime(); }
  bool operator>(const DateTime &r) const { return r < *this; }
  bool operator==(const DateTime &r) const { return unixtime() == r.unixtime(); }
  bool operator!=(const DateTime &r) const { return !(*this == r); }

 protected:
  static uint8_t dim(uint8_t mo) { static const uint8_t D[] = {31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31}; return D[mo - 1]; }
  uint16_t date2days() const {
    uint16_t days = d;
    for (uint8_t i = 1; i < m; ++i) days += dim(i);
    if (m > 2 && yOff % 4 == 0) ++days;
    return days + 365 * yOff + (yOff + 3) / 4 - 1;
  }
  static uint32_t time2ulong(uint16_t days, uint8_t h, uint8_t mi, uint8_t s) { return ((days * 24UL + h) * 60 + mi) * 60 + s; }
  void parse(const char *date, const char *time) {
    yOff = (date[9] - '0') * 10 + (date[10] - '0');
    static const char *M = "JanFebMarAprMayJunJulAugSepOctNovDec";
    m = 1;
    for (int i = 0; i < 12; i++) if (!strncmp(date, M + i * 3, 3)) m = i + 1;
    d = (date[4] == ' ' ? 0 : date[4] - '0') * 10 + (date[5] - '0');
    hh = (time[0] - '0') * 10 + time[1] - '0';
    mm = (time[3] - '0') * 10 + time[4] - '0';
    ss = (time[6] - '0') * 10 + time[7] - '0';
  }
  uint8_t yOff = 0, m = 1, d = 1, hh = 0, mm = 0, ss = 0;
};

enum Ds3231SqwPinMode { DS3231_OFF = 0x1C, DS3231_SquareWave1Hz = 0x00, DS3231_SquareWave1kHz = 0x08, DS3231_SquareWave4kHz = 0x10, DS3231_SquareWave8kHz = 0x18 };

class RTC_I2C {
 protected:
  FwsimI2CReg _r;
  static uint8_t bcd2bin(uint8_t v) { return v - 6 * (v >> 4); }
  static uint8_t bin2bcd(uint8_t v) { return v + 6 * (v / 10); }
  bool beginAt(TwoWire *w) { _r.w = w ? w : &Wire; _r.addr = 0x68; _r.w->begin(); return _r.probe(); }
  DateTime readTime() {
    uint8_t b[7] = {0};
    _r.read(0x00, b, 7);
    return DateTime(bcd2bin(b[6]) + 2000U, bcd2bin(b[5] & 0x7F), bcd2bin(b[4]), bcd2bin(b[2]), bcd2bin(b[1]), bcd2bin(b[0] & 0x7F));
  }
  void writeTime(const DateTime &dt, bool dow) {
    _r.w->beginTransmission(0x68);
    _r.w->write((uint8_t)0x00);
    _r.w->write(bin2bcd(dt.second())); _r.w->write(bin2bcd(dt.minute())); _r.w->write(bin2bcd(dt.hour()));
    _r.w->write(bin2bcd(dow ? (dt.dayOfTheWeek() ? dt.dayOfTheWeek() : 7) : 0));
    _r.w->write(bin2bcd(dt.day())); _r.w->write(bin2bcd(dt.month())); _r.w->write(bin2bcd(dt.year() - 2000U));
    _r.w->endTransmission();
  }
};

class RTC_DS3231 : public RTC_I2C {
 public:
  bool begin(TwoWire *w = &Wire) { return beginAt(w); }
  void adjust(const DateTime &dt) {
    writeTime(dt, true);
    _r.write8(0x0F, _r.read8(0x0F) & ~0x80);   // borra OSF
  }
  bool lostPower() { return _r.read8(0x0F) >> 7; }
  DateTime now() { return readTime(); }
  float getTemperature() { uint8_t b[2] = {0}; _r.read(0x11, b, 2); return (float)(int8_t)b[0] + (b[1] >> 6) * 0.25f; }
  void writeSqwPinMode(Ds3231SqwPinMode m) { _r.write8(0x0E, m); }
  Ds3231SqwPinMode readSqwPinMode() { return (Ds3231SqwPinMode)(_r.read8(0x0E) & 0x1C); }
  void disable32K() {}
  void enable32K() {}
  bool isEnabled32K() { return false; }
  bool setAlarm1(const DateTime &, int) { return true; }
  bool setAlarm2(const DateTime &, int) { return true; }
  bool alarmFired(uint8_t) { return false; }
  void clearAlarm(uint8_t) {}
  void disableAlarm(uint8_t) {}
};

class RTC_DS1307 : public RTC_I2C {
 public:
  bool begin(TwoWire *w = &Wire) { return beginAt(w); }
  void adjust(const DateTime &dt) { writeTime(dt, false); }
  uint8_t isrunning() { return !(_r.read8(0x00) >> 7); }
  DateTime now() { return readTime(); }
};

class RTC_Millis {
 public:
  void begin(const DateTime &dt) { adjust(dt); }
  void adjust(const DateTime &dt) { _off = dt.unixtime() - millis() / 1000; }
  DateTime now() { return DateTime(_off + millis() / 1000); }
 private:
  uint32_t _off = 0;
};
