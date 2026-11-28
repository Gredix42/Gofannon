// SD (por SPI) para el simulador: SD.begin(cs) funciona si en el circuito hay un módulo
// microSD con ese CS y el bus SPI cableado. Los ficheros van a la tarjeta virtual del proyecto
// (data/firmware/st-<proyecto>-<placa>/sd en el NAS). Como en cada núcleo real, FILE_WRITE
// añade al final en la Pico y empieza de cero en el ESP32.
#pragma once
#include "FS.h"
#include "SPI.h"
#include "fwhost.h"

#ifndef CARD_NONE
#define CARD_NONE 0
#define CARD_MMC 1
#define CARD_SD 2
#define CARD_SDHC 3
#define CARD_UNKNOWN 4
#endif

class SDFS : public fs::FS {
 public:
  bool begin(uint8_t ssPin = SS, SPIClass &spi = SPI, uint32_t frequency = 4000000, const char *mountpoint = "/sd", uint8_t max_files = 5, bool format_if_empty = false) {
    _ok = host_sd_present(ssPin) && host_file_size("/") == -2;
    return _ok;
  }
  bool begin(uint8_t ssPin, uint32_t frequency) { return begin(ssPin); }
  void end() { _ok = false; }
  File open(const char *path, const char *mode = FILE_READ, bool create = false) {
    if (!_ok) return File();
#if defined(FWSIM_BOARD_PICO)
    if (mode && mode[0] == 'w') mode = FILE_APPEND;
#endif
    return fs::FS::open(path, mode, create);
  }
  File open(const String &path, const char *mode = FILE_READ, bool create = false) { return open(path.c_str(), mode, create); }
  uint8_t cardType() { return _ok ? CARD_SDHC : CARD_NONE; }
  uint64_t cardSize() { return _ok ? 8ULL * 1024 * 1024 * 1024 : 0; }
  uint64_t totalBytes() { return cardSize(); }
  uint64_t usedBytes() { return 0; }
 private:
  bool _ok = false;
};
static SDFS SD;
