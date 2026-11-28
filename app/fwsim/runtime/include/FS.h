// Sistema de archivos del simulador (tarjeta SD virtual).
// Al abrir un archivo se carga entero en memoria; si se ha escrito, se devuelve al host
// al cerrarlo (o al destruirse el último File que lo usa).
#pragma once
#include "Arduino.h"
#include <memory>
#include <vector>
#include <string>

#define FILE_READ "r"
#define FILE_WRITE "w"
#define FILE_APPEND "a"

namespace fs {

enum SeekMode { SeekSet = 0, SeekCur = 1, SeekEnd = 2 };

struct FileImpl {
  std::string path;
  std::vector<uint8_t> data;
  size_t pos = 0;
  bool writable = false, dirty = false, isDir = false, closed = false;
  std::vector<std::string> entries;  // carpetas: nombres de los hijos
  size_t nextEntry = 0;
  void commit();
  ~FileImpl() { commit(); }
};

class File : public Stream {
 public:
  File() {}
  explicit File(std::shared_ptr<FileImpl> p) : _p(p) {}
  size_t write(uint8_t c) override { return write(&c, 1); }
  size_t write(const uint8_t *buf, size_t n) override;
  using Print::write;
  int available() override;
  int read() override;
  int peek() override;
  void flush() override;
  size_t read(uint8_t *buf, size_t n);
  size_t readBytes(char *buf, size_t n) { return read((uint8_t *)buf, n); }
  bool seek(uint32_t pos, SeekMode mode = SeekSet);
  size_t position() const { return _p ? _p->pos : 0; }
  size_t size() const { return _p ? _p->data.size() : 0; }
  void close();
  operator bool() const { return _p && !_p->closed; }
  const char *path() const { return _p ? _p->path.c_str() : ""; }
  const char *name() const;
  bool isDirectory() const { return _p && _p->isDir; }
  File openNextFile(const char *mode = FILE_READ);
  void rewindDirectory() { if (_p) _p->nextEntry = 0; }
  time_t getLastWrite() { return 0; }

 private:
  std::shared_ptr<FileImpl> _p;
};

class FS {
 public:
  File open(const char *path, const char *mode = FILE_READ, bool create = false);
  File open(const String &path, const char *mode = FILE_READ, bool create = false) { return open(path.c_str(), mode, create); }
  bool exists(const char *path);
  bool exists(const String &path) { return exists(path.c_str()); }
  bool remove(const char *path);
  bool remove(const String &path) { return remove(path.c_str()); }
  bool rename(const char *from, const char *to);
  bool mkdir(const char *path);
  bool mkdir(const String &path) { return mkdir(path.c_str()); }
  bool rmdir(const char *path) { return remove(path); }
};

}  // namespace fs

using fs::File;
using fs::FS;
using fs::SeekMode;
using fs::SeekSet;
using fs::SeekCur;
using fs::SeekEnd;
