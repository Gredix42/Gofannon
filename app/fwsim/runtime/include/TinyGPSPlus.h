// TinyGPSPlus (Mikal Hart) para el simulador: lo más usado. Interpreta $--RMC y $--GGA con
// su suma de control, igual que la original, a partir de los bytes que llegan con encode().
#pragma once
#include "Arduino.h"
#include <math.h>
#include <stdlib.h>
#include <string.h>

#define _GPS_MPH_PER_KNOT 1.15077945
#define _GPS_MPS_PER_KNOT 0.51444444
#define _GPS_KMPH_PER_KNOT 1.852
#define _GPS_MILES_PER_METER 0.00062137112
#define _GPS_KM_PER_METER 0.001
#define _GPS_FEET_PER_METER 3.2808399
#define _GPS_EARTH_RADIUS 6372795

struct TinyGPSLocation {
  bool isValid() const { return _valid; }
  bool isUpdated() const { return _updated; }
  uint32_t age() const { return _valid ? millis() - _t : (uint32_t)-1; }
  double lat() { _updated = false; return _lat; }
  double lng() { _updated = false; return _lng; }
  bool _valid = false, _updated = false;
  uint32_t _t = 0;
  double _lat = 0, _lng = 0;
};
struct TinyGPSDate {
  bool isValid() const { return _valid; }
  bool isUpdated() const { return _updated; }
  uint32_t age() const { return _valid ? millis() - _t : (uint32_t)-1; }
  uint32_t value() { _updated = false; return _v; }
  uint16_t year() { _updated = false; return _v % 100 + 2000; }
  uint8_t month() { _updated = false; return (_v / 100) % 100; }
  uint8_t day() { _updated = false; return _v / 10000; }
  bool _valid = false, _updated = false;
  uint32_t _t = 0, _v = 0;
};
struct TinyGPSTime {
  bool isValid() const { return _valid; }
  bool isUpdated() const { return _updated; }
  uint32_t age() const { return _valid ? millis() - _t : (uint32_t)-1; }
  uint32_t value() { _updated = false; return _v; }
  uint8_t hour() { _updated = false; return _v / 1000000; }
  uint8_t minute() { _updated = false; return (_v / 10000) % 100; }
  uint8_t second() { _updated = false; return (_v / 100) % 100; }
  uint8_t centisecond() { _updated = false; return _v % 100; }
  bool _valid = false, _updated = false;
  uint32_t _t = 0, _v = 0;
};
struct TinyGPSDecimal {
  bool isValid() const { return _valid; }
  bool isUpdated() const { return _updated; }
  uint32_t age() const { return _valid ? millis() - _t : (uint32_t)-1; }
  int32_t value() { _updated = false; return (int32_t)lround(_d * 100); }
  bool _valid = false, _updated = false;
  uint32_t _t = 0;
  double _d = 0;
};
struct TinyGPSSpeed : TinyGPSDecimal {
  double knots() { _updated = false; return _d; }
  double mph() { _updated = false; return _d * _GPS_MPH_PER_KNOT; }
  double mps() { _updated = false; return _d * _GPS_MPS_PER_KNOT; }
  double kmph() { _updated = false; return _d * _GPS_KMPH_PER_KNOT; }
};
struct TinyGPSCourse : TinyGPSDecimal { double deg() { _updated = false; return _d; } };
struct TinyGPSAltitude : TinyGPSDecimal {
  double meters() { _updated = false; return _d; }
  double miles() { _updated = false; return _d * _GPS_MILES_PER_METER; }
  double kilometers() { _updated = false; return _d * _GPS_KM_PER_METER; }
  double feet() { _updated = false; return _d * _GPS_FEET_PER_METER; }
};
struct TinyGPSHDOP : TinyGPSDecimal { double hdop() { _updated = false; return _d; } };
struct TinyGPSInteger {
  bool isValid() const { return _valid; }
  bool isUpdated() const { return _updated; }
  uint32_t age() const { return _valid ? millis() - _t : (uint32_t)-1; }
  uint32_t value() { _updated = false; return _v; }
  bool _valid = false, _updated = false;
  uint32_t _t = 0, _v = 0;
};

static inline double gpsRad(double d) { return d * M_PI / 180.0; }
static inline double gpsDeg(double r) { return r * 180.0 / M_PI; }

class TinyGPSPlus {
 public:
  TinyGPSLocation location;
  TinyGPSDate date;
  TinyGPSTime time;
  TinyGPSSpeed speed;
  TinyGPSCourse course;
  TinyGPSAltitude altitude;
  TinyGPSInteger satellites;
  TinyGPSHDOP hdop;

  bool encode(char c) {
    _chars++;
    if (c == '$') { _n = 0; _in = true; return false; }
    if (!_in) return false;
    if (c == '\r' || c == '\n') {
      _in = false;
      _buf[_n] = 0;
      return finish();
    }
    if (_n < sizeof(_buf) - 1) _buf[_n++] = c;
    return false;
  }
  TinyGPSPlus &operator<<(char c) { encode(c); return *this; }
  static const char *libraryVersion() { return "1.0.3-sim"; }
  uint32_t charsProcessed() const { return _chars; }
  uint32_t sentencesWithFix() const { return _withFix; }
  uint32_t failedChecksum() const { return _failed; }
  uint32_t passedChecksum() const { return _passed; }
  static double distanceBetween(double lat1, double long1, double lat2, double long2) {
    double delta = gpsRad(long1 - long2), sdlong = sin(delta), cdlong = cos(delta);
    lat1 = gpsRad(lat1); lat2 = gpsRad(lat2);
    double slat1 = sin(lat1), clat1 = cos(lat1), slat2 = sin(lat2), clat2 = cos(lat2);
    delta = (clat1 * slat2) - (slat1 * clat2 * cdlong);
    delta = delta * delta + (clat2 * sdlong) * (clat2 * sdlong);
    delta = sqrt(delta);
    double denom = (slat1 * slat2) + (clat1 * clat2 * cdlong);
    return atan2(delta, denom) * _GPS_EARTH_RADIUS;
  }
  static double courseTo(double lat1, double long1, double lat2, double long2) {
    double dlon = gpsRad(long2 - long1);
    lat1 = gpsRad(lat1); lat2 = gpsRad(lat2);
    double a1 = sin(dlon) * cos(lat2), a2 = sin(lat1) * cos(lat2) * cos(dlon);
    a2 = cos(lat1) * sin(lat2) - a2;
    a2 = atan2(a1, a2);
    if (a2 < 0.0) a2 += 2 * M_PI;
    return gpsDeg(a2);
  }
  static const char *cardinal(double course) {
    static const char *dirs[] = {"N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"};
    int d = (int)((course + 11.25f) / 22.5f);
    return dirs[d % 16];
  }

 private:
  static double coord(const char *v, const char *hemi) {
    if (!*v) return 0;
    double x = atof(v);
    int deg = (int)(x / 100);
    double r = deg + (x - deg * 100) / 60.0;
    return (*hemi == 'S' || *hemi == 'W') ? -r : r;
  }
  bool finish() {
    char *star = strchr(_buf, '*');
    if (!star) { _failed++; return false; }
    uint8_t sum = 0;
    for (char *p = _buf; p < star; p++) sum ^= (uint8_t)*p;
    if (strtol(star + 1, nullptr, 16) != sum) { _failed++; return false; }
    _passed++;
    *star = 0;
    const char *f[20];
    int nf = 0;
    f[nf++] = _buf;
    for (char *p = _buf; *p && nf < 20; p++) if (*p == ',') { *p = 0; f[nf++] = p + 1; }
    for (int i = nf; i < 20; i++) f[i] = "";
    uint32_t now = millis();
    const char *type = f[0] + 2;
    if (!strcmp(type, "RMC")) {
      bool ok = f[2][0] == 'A';
      if (*f[1]) { time._v = (uint32_t)lround(atof(f[1]) * 100); time._valid = time._updated = true; time._t = now; }
      if (*f[9]) { date._v = atol(f[9]); date._valid = date._updated = true; date._t = now; }
      if (ok) {
        location._lat = coord(f[3], f[4]); location._lng = coord(f[5], f[6]);
        location._valid = location._updated = true; location._t = now;
        speed._d = atof(f[7]); speed._valid = speed._updated = true; speed._t = now;
        course._d = atof(f[8]); course._valid = course._updated = true; course._t = now;
        _withFix++;
      }
      return true;
    }
    if (!strcmp(type, "GGA")) {
      bool ok = atoi(f[6]) > 0;
      if (*f[1]) { time._v = (uint32_t)lround(atof(f[1]) * 100); time._valid = time._updated = true; time._t = now; }
      satellites._v = atoi(f[7]); satellites._valid = satellites._updated = true; satellites._t = now;
      hdop._d = atof(f[8]); hdop._valid = hdop._updated = true; hdop._t = now;
      if (ok) {
        location._lat = coord(f[2], f[3]); location._lng = coord(f[4], f[5]);
        location._valid = location._updated = true; location._t = now;
        altitude._d = atof(f[9]); altitude._valid = altitude._updated = true; altitude._t = now;
        _withFix++;
      }
      return true;
    }
    return false;
  }
  char _buf[120];
  size_t _n = 0;
  bool _in = false;
  uint32_t _chars = 0, _withFix = 0, _failed = 0, _passed = 0;
};
typedef TinyGPSPlus TinyGPS;
