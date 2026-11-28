// String de Arduino implementado sobre std::string (suficiente para sketches normales).
#pragma once
#include <string>
#include <cstring>
#include <cstdlib>
#include <cstdio>
#include <cctype>

class __FlashStringHelper;
#define F(s) (reinterpret_cast<const __FlashStringHelper *>(s))

class String {
 public:
  std::string s;
  String() {}
  String(const char *c) : s(c ? c : "") {}
  String(const __FlashStringHelper *c) : s(c ? reinterpret_cast<const char *>(c) : "") {}
  String(const std::string &x) : s(x) {}
  String(char c) : s(1, c) {}
  String(int v, unsigned char base = 10) { fromLong(v, base); }
  String(unsigned int v, unsigned char base = 10) { fromULong(v, base); }
  String(long v, unsigned char base = 10) { fromLong(v, base); }
  String(unsigned long v, unsigned char base = 10) { fromULong(v, base); }
  String(long long v, unsigned char base = 10) { fromLong(v, base); }
  String(unsigned long long v, unsigned char base = 10) { fromULong(v, base); }
  String(unsigned char v, unsigned char base = 10) { fromULong(v, base); }
  String(float v, unsigned int dec = 2) { fromDouble(v, dec); }
  String(double v, unsigned int dec = 2) { fromDouble(v, dec); }

  unsigned int length() const { return (unsigned int)s.size(); }
  const char *c_str() const { return s.c_str(); }
  bool isEmpty() const { return s.empty(); }
  char charAt(unsigned int i) const { return i < s.size() ? s[i] : 0; }
  char operator[](unsigned int i) const { return charAt(i); }
  char &operator[](unsigned int i) { return s[i]; }
  void setCharAt(unsigned int i, char c) { if (i < s.size()) s[i] = c; }
  operator bool() const { return true; }

  String substring(unsigned int from) const { return from >= s.size() ? String() : String(s.substr(from)); }
  String substring(unsigned int from, unsigned int to) const {
    if (from > to) std::swap(from, to);
    if (from >= s.size()) return String();
    if (to > s.size()) to = (unsigned int)s.size();
    return String(s.substr(from, to - from));
  }
  int indexOf(char c, unsigned int from = 0) const { auto p = s.find(c, from); return p == std::string::npos ? -1 : (int)p; }
  int indexOf(const String &t, unsigned int from = 0) const { auto p = s.find(t.s, from); return p == std::string::npos ? -1 : (int)p; }
  int lastIndexOf(char c) const { auto p = s.rfind(c); return p == std::string::npos ? -1 : (int)p; }
  int lastIndexOf(const String &t) const { auto p = s.rfind(t.s); return p == std::string::npos ? -1 : (int)p; }
  bool startsWith(const String &p) const { return s.compare(0, p.s.size(), p.s) == 0; }
  bool endsWith(const String &p) const { return s.size() >= p.s.size() && s.compare(s.size() - p.s.size(), p.s.size(), p.s) == 0; }
  bool equals(const String &o) const { return s == o.s; }
  bool equalsIgnoreCase(const String &o) const {
    if (s.size() != o.s.size()) return false;
    for (size_t i = 0; i < s.size(); i++) if (tolower((unsigned char)s[i]) != tolower((unsigned char)o.s[i])) return false;
    return true;
  }
  int compareTo(const String &o) const { return s.compare(o.s); }
  void trim() {
    size_t a = 0, b = s.size();
    while (a < b && isspace((unsigned char)s[a])) a++;
    while (b > a && isspace((unsigned char)s[b - 1])) b--;
    s = s.substr(a, b - a);
  }
  void toUpperCase() { for (auto &c : s) c = (char)toupper((unsigned char)c); }
  void toLowerCase() { for (auto &c : s) c = (char)tolower((unsigned char)c); }
  void replace(const String &f, const String &r) {
    if (f.s.empty()) return;
    size_t p = 0;
    while ((p = s.find(f.s, p)) != std::string::npos) { s.replace(p, f.s.size(), r.s); p += r.s.size(); }
  }
  void replace(char f, char r) { for (auto &c : s) if (c == f) c = r; }
  void remove(unsigned int i) { if (i < s.size()) s.erase(i); }
  void remove(unsigned int i, unsigned int n) { if (i < s.size()) s.erase(i, n); }
  long toInt() const { return strtol(s.c_str(), nullptr, 10); }
  float toFloat() const { return strtof(s.c_str(), nullptr); }
  double toDouble() const { return strtod(s.c_str(), nullptr); }
  void reserve(unsigned int n) { s.reserve(n); }
  void getBytes(unsigned char *buf, unsigned int n, unsigned int from = 0) const {
    if (!n) return;
    size_t k = 0;
    for (size_t i = from; i < s.size() && k + 1 < n; i++) buf[k++] = (unsigned char)s[i];
    buf[k] = 0;
  }
  void toCharArray(char *buf, unsigned int n, unsigned int from = 0) const { getBytes((unsigned char *)buf, n, from); }

  String &operator+=(const String &o) { s += o.s; return *this; }
  String &operator+=(const char *o) { if (o) s += o; return *this; }
  String &operator+=(char c) { s += c; return *this; }
  String &operator+=(int v) { s += String(v).s; return *this; }
  String &operator+=(unsigned int v) { s += String(v).s; return *this; }
  String &operator+=(long v) { s += String(v).s; return *this; }
  String &operator+=(unsigned long v) { s += String(v).s; return *this; }
  String &operator+=(float v) { s += String(v).s; return *this; }
  String &operator+=(double v) { s += String(v).s; return *this; }
  bool concat(const String &o) { s += o.s; return true; }
  bool concat(const char *o) { if (o) s += o; return true; }
  bool concat(char c) { s += c; return true; }
  bool concat(int v) { s += String(v).s; return true; }

  bool operator==(const String &o) const { return s == o.s; }
  bool operator==(const char *o) const { return o && s == o; }
  bool operator!=(const String &o) const { return s != o.s; }
  bool operator!=(const char *o) const { return !(*this == o); }
  bool operator<(const String &o) const { return s < o.s; }
  bool operator>(const String &o) const { return s > o.s; }

  friend String operator+(const String &a, const String &b) { return String(a.s + b.s); }
  friend String operator+(const String &a, const char *b) { return String(a.s + (b ? b : "")); }
  friend String operator+(const char *a, const String &b) { return String(std::string(a ? a : "") + b.s); }
  friend String operator+(const String &a, char b) { return String(a.s + b); }
  friend String operator+(const String &a, int b) { return String(a.s + String(b).s); }
  friend String operator+(const String &a, unsigned int b) { return String(a.s + String(b).s); }
  friend String operator+(const String &a, long b) { return String(a.s + String(b).s); }
  friend String operator+(const String &a, unsigned long b) { return String(a.s + String(b).s); }
  friend String operator+(const String &a, float b) { return String(a.s + String(b).s); }
  friend String operator+(const String &a, double b) { return String(a.s + String(b).s); }

 private:
  void fromLong(long long v, unsigned char base) {
    if (base == 10) { s = std::to_string(v); return; }
    if (v < 0) { fromULong((unsigned long long)(-v), base); s = "-" + s; return; }
    fromULong((unsigned long long)v, base);
  }
  void fromULong(unsigned long long v, unsigned char base) {
    if (base < 2 || base > 36) base = 10;
    char buf[70]; int i = 68; buf[69] = 0;
    if (!v) buf[i--] = '0';
    while (v) { int d = (int)(v % base); buf[i--] = (char)(d < 10 ? '0' + d : 'A' + d - 10); v /= base; }
    s = &buf[i + 1];
  }
  void fromDouble(double v, unsigned int dec) {
    char buf[64];
    snprintf(buf, sizeof buf, "%.*f", (int)dec, v);
    s = buf;
  }
};
