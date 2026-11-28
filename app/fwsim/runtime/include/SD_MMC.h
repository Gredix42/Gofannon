#pragma once
#include "FS.h"

#define CARD_NONE 0
#define CARD_MMC 1
#define CARD_SD 2
#define CARD_SDHC 3
#define CARD_UNKNOWN 4
#define SDMMC_FREQ_DEFAULT 20000
#define SDMMC_FREQ_HIGHSPEED 40000

class SDMMCFS : public fs::FS {
 public:
  bool setPins(int clk, int cmd, int d0, int d1 = -1, int d2 = -1, int d3 = -1) { return true; }
  bool begin(const char *mount = "/sdcard", bool mode1bit = false, bool formatOnFail = false,
             int freq = SDMMC_FREQ_DEFAULT, uint8_t maxFiles = 5);
  void end() {}
  uint8_t cardType() { return _ok ? CARD_SDHC : CARD_NONE; }
  uint64_t cardSize() { return _ok ? 8ULL * 1024 * 1024 * 1024 : 0; }
  uint64_t totalBytes() { return cardSize(); }
  uint64_t usedBytes() { return 0; }

 private:
  bool _ok = false;
};
extern SDMMCFS SD_MMC;
