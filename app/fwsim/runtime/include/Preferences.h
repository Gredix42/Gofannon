// Preferences (NVS) del simulador: almacén clave/valor por espacio de nombres que se
// guarda entero en el host (host_nvs_save) cada vez que cambia.
#pragma once
#include "Arduino.h"

class Preferences {
 public:
  bool begin(const char *name, bool readOnly = false, const char *partition = nullptr);
  void end();
  bool clear();
  bool remove(const char *key);
  bool isKey(const char *key);
  size_t freeEntries() { return 400; }

  size_t putChar(const char *k, int8_t v) { return putRaw(k, 1, &v, 1); }
  size_t putUChar(const char *k, uint8_t v) { return putRaw(k, 2, &v, 1); }
  size_t putShort(const char *k, int16_t v) { return putRaw(k, 3, &v, 2); }
  size_t putUShort(const char *k, uint16_t v) { return putRaw(k, 4, &v, 2); }
  size_t putInt(const char *k, int32_t v) { return putRaw(k, 5, &v, 4); }
  size_t putUInt(const char *k, uint32_t v) { return putRaw(k, 6, &v, 4); }
  size_t putLong(const char *k, int32_t v) { return putRaw(k, 5, &v, 4); }
  size_t putULong(const char *k, uint32_t v) { return putRaw(k, 6, &v, 4); }
  size_t putLong64(const char *k, int64_t v) { return putRaw(k, 7, &v, 8); }
  size_t putULong64(const char *k, uint64_t v) { return putRaw(k, 8, &v, 8); }
  size_t putFloat(const char *k, float v) { return putRaw(k, 9, &v, 4); }
  size_t putDouble(const char *k, double v) { return putRaw(k, 10, &v, 8); }
  size_t putBool(const char *k, bool v) { uint8_t b = v; return putRaw(k, 11, &b, 1); }
  size_t putString(const char *k, const char *v) { return putRaw(k, 12, v, strlen(v)); }
  size_t putString(const char *k, const String &v) { return putString(k, v.c_str()); }
  size_t putBytes(const char *k, const void *v, size_t len) { return putRaw(k, 13, v, len); }

  int8_t getChar(const char *k, int8_t d = 0) { getRaw(k, &d, 1); return d; }
  uint8_t getUChar(const char *k, uint8_t d = 0) { getRaw(k, &d, 1); return d; }
  int16_t getShort(const char *k, int16_t d = 0) { getRaw(k, &d, 2); return d; }
  uint16_t getUShort(const char *k, uint16_t d = 0) { getRaw(k, &d, 2); return d; }
  int32_t getInt(const char *k, int32_t d = 0) { getRaw(k, &d, 4); return d; }
  uint32_t getUInt(const char *k, uint32_t d = 0) { getRaw(k, &d, 4); return d; }
  int32_t getLong(const char *k, int32_t d = 0) { getRaw(k, &d, 4); return d; }
  uint32_t getULong(const char *k, uint32_t d = 0) { getRaw(k, &d, 4); return d; }
  int64_t getLong64(const char *k, int64_t d = 0) { getRaw(k, &d, 8); return d; }
  uint64_t getULong64(const char *k, uint64_t d = 0) { getRaw(k, &d, 8); return d; }
  float getFloat(const char *k, float d = 0) { getRaw(k, &d, 4); return d; }
  double getDouble(const char *k, double d = 0) { getRaw(k, &d, 8); return d; }
  bool getBool(const char *k, bool d = false) { uint8_t b = d; getRaw(k, &b, 1); return b != 0; }
  String getString(const char *k, const String d = String());
  size_t getString(const char *k, char *buf, size_t max);
  size_t getBytesLength(const char *k);
  size_t getBytes(const char *k, void *buf, size_t max);

 private:
  size_t putRaw(const char *k, uint8_t type, const void *v, size_t len);
  bool getRaw(const char *k, void *out, size_t len);
  std::string _ns;
  bool _open = false, _ro = false;
};
