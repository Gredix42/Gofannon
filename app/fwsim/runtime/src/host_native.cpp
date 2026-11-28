// Host nativo para probar firmwares en el PC (sin navegador). Solo para depurar el
// runtime con un hilo: compílalo con -pthread; las tareas de FreeRTOS comparten el reloj
// virtual, así que con tareas los tiempos no son exactos.
// Tiempo virtual: delay() no espera de verdad, solo avanza el reloj, así que unos
// minutos de juego se simulan en segundos.
//
// Variables de entorno:
//   FWSIM_SD      carpeta que hace de tarjeta SD (si no existe: sin tarjeta)
//   FWSIM_OUT     carpeta de salida (capturas .ppm y nvs.bin)      [por defecto ./out]
//   FWSIM_SCRIPT  guion de eventos, una línea por evento:
//                   <ms> touch <x> <y>     dedo apoyado (o movido) en x,y
//                   <ms> release           levanta el dedo
//                   <ms> shot <nombre>     guarda el último fotograma en <nombre>.ppm
//                   <ms> serial <texto>    envía una línea por el puerto serie
//                   <ms> pwr               pulsación corta del botón PWR
//                   <ms> usb <0|1>         conecta/desconecta el USB
//                   <ms> bat <mV>          tensión de la batería
//                   <ms> quit              termina
//   FWSIM_EPOCH   hora inicial del RTC (segundos UNIX)
//   FWSIM_TOUCH_IRQ  GPIO de la interrupción del táctil [11]
#include "fwhost.h"
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <sstream>
#include <string>
#include <vector>

namespace fsn = std::filesystem;

static double gNow = 0;
static double gEpoch0 = 1767225600.0;  // 1-ene-2026
static double gEpochAt = 0;            // gNow cuando se fijó gEpoch0
static std::string gSd, gOut = "out";
static std::vector<uint16_t> gFb;
static int gFbW = 0, gFbH = 0, gFrames = 0;
static int gBright = 255;
static bool gTouch = false;
static int16_t gTx = 0, gTy = 0;
static int gTouchIrqPin = 11;
static bool gIrq[64];
static std::string gRx;
static bool gPwrShort = false;
static int gUsb = 1, gBatMv = 3900;

struct Ev {
  double t;
  std::string cmd, arg;
};
static std::vector<Ev> gScript;
static size_t gNext = 0;

static void writePpm(const std::string &name) {
  if (gFb.empty()) { fprintf(stderr, "[host] shot %s: aún no hay fotograma\n", name.c_str()); return; }
  fsn::create_directories(gOut);
  std::string p = gOut + "/" + name + ".ppm";
  FILE *f = fopen(p.c_str(), "wb");
  if (!f) return;
  fprintf(f, "P6\n%d %d\n255\n", gFbW, gFbH);
  std::vector<uint8_t> row(gFbW * 3);
  for (int y = 0; y < gFbH; y++) {
    for (int x = 0; x < gFbW; x++) {
      uint16_t c = gFb[y * gFbW + x];
      int r = (c >> 11) & 31, g = (c >> 5) & 63, b = c & 31;
      row[x * 3] = (uint8_t)((r * 255 / 31) * gBright / 255);
      row[x * 3 + 1] = (uint8_t)((g * 255 / 63) * gBright / 255);
      row[x * 3 + 2] = (uint8_t)((b * 255 / 31) * gBright / 255);
    }
    fwrite(row.data(), 1, row.size(), f);
  }
  fclose(f);
  fprintf(stderr, "[host] %7.0f ms  captura %s (fotogramas: %d, brillo %d)\n", gNow, p.c_str(), gFrames, gBright);
}

static void runEvents() {
  while (gNext < gScript.size() && gScript[gNext].t <= gNow) {
    Ev &e = gScript[gNext++];
    if (e.cmd == "touch") {
      int x = 0, y = 0;
      sscanf(e.arg.c_str(), "%d %d", &x, &y);
      if (!gTouch && gTouchIrqPin >= 0 && gTouchIrqPin < 64) gIrq[gTouchIrqPin] = true;
      gTouch = true;
      gTx = (int16_t)x;
      gTy = (int16_t)y;
    } else if (e.cmd == "release") {
      gTouch = false;
    } else if (e.cmd == "shot") {
      writePpm(e.arg);
    } else if (e.cmd == "serial") {
      gRx += e.arg + "\n";
    } else if (e.cmd == "pwr") {
      gPwrShort = true;
    } else if (e.cmd == "usb") {
      gUsb = atoi(e.arg.c_str());
    } else if (e.cmd == "bat") {
      gBatMv = atoi(e.arg.c_str());
    } else if (e.cmd == "quit") {
      fprintf(stderr, "[host] fin del guion a %.0f ms (%d fotogramas)\n", gNow, gFrames);
      exit(0);
    }
  }
}

extern "C" {
double host_now_ms(void) {
  gNow += 0.002;  // cada consulta "cuesta" algo: los bucles de espera avanzan
  runEvents();
  return gNow;
}
void host_sleep_ms(double ms) {
  double end = gNow + ms;
  while (gNext < gScript.size() && gScript[gNext].t <= end) {
    gNow = gScript[gNext].t;
    runEvents();
  }
  gNow = end;
  runEvents();
}
double host_epoch(void) { return gEpoch0 + (gNow - gEpochAt) / 1000.0; }
void host_set_epoch(double s) { gEpoch0 = s; gEpochAt = gNow; }

void host_serial_write(const uint8_t *buf, int len) { fwrite(buf, 1, len, stdout); fflush(stdout); }
int host_serial_read(uint8_t *buf, int max) {
  int n = (int)std::min<size_t>(gRx.size(), (size_t)max);
  memcpy(buf, gRx.data(), n);
  gRx.erase(0, n);
  return n;
}

void host_fb_flush(const uint16_t *fb, int x, int y, int w, int h) {
  if (gFb.empty() || (x == 0 && y == 0 && (w != gFbW || h != gFbH))) {
    gFbW = x + w;
    gFbH = y + h;
    gFb.assign((size_t)gFbW * gFbH, 0);
  }
  if (x < 0 || y < 0 || x + w > gFbW || y + h > gFbH) return;
  for (int r = 0; r < h; r++) memcpy(&gFb[(size_t)(y + r) * gFbW + x], fb + (size_t)r * w, (size_t)w * 2);
  gFrames++;
}
void host_set_brightness(int level) { gBright = level; }

int host_touch(int16_t *x, int16_t *y) {
  *x = gTx;
  *y = gTy;
  return gTouch ? 1 : 0;
}
int host_gpio_read(int pin) { return pin == gTouchIrqPin ? (gTouch ? 0 : 1) : 0; }
void host_gpio_write(int pin, int value) {}
int host_irq_take(int pin) {
  if (pin < 0 || pin >= 64 || !gIrq[pin]) return 0;
  gIrq[pin] = false;
  return 1;
}
void host_irq_config(int pin, int mode) {}
void host_pin_mode(int pin, int mode) {}
int host_i2c_write(int addr, const uint8_t *data, int n) { return 2; }
int host_i2c_read(int addr, uint8_t *out, int n) { return 0; }
void host_neopixel(int pin, const uint8_t *data, int n) {}
int host_spi_transfer(int b) { return 0xff; }
int host_sd_present(int) { return 0; }
int host_uart_avail(int) { return 0; }
int host_uart_read(int) { return -1; }
int host_uart_peek(int) { return -1; }
void host_uart_write(int, const uint8_t *, int) {}
void host_pwm(int pin, int duty16, double freq) {}
void host_tone(int pin, double freq, double ms) {}
int host_analog_read(int pin) { return 1650; }
int host_power(int what) {
  switch (what) {
    case 0: return gUsb;
    case 1: return 1;
    case 2: return gBatMv;
    case 3: return gUsb && gBatMv < 4150;
    case 4: { int r = gPwrShort; gPwrShort = false; return r; }
    case 5: return gUsb ? 5000 : 0;
  }
  return 0;
}

static bool sdPath(const char *p, fsn::path &out) {
  if (gSd.empty() || !fsn::is_directory(gSd)) return false;
  std::string s = p;
  if (s.find("..") != std::string::npos) return false;
  out = fsn::path(gSd) / s.substr(s[0] == '/' ? 1 : 0);
  return true;
}
int host_file_size(const char *path) {
  fsn::path p;
  if (!sdPath(path, p)) return -1;
  std::error_code ec;
  if (fsn::is_directory(p, ec)) return -2;
  if (!fsn::exists(p, ec)) return -1;
  return (int)fsn::file_size(p, ec);
}
int host_file_read(const char *path, uint8_t *buf, int max) {
  fsn::path p;
  if (!sdPath(path, p)) return -1;
  FILE *f = fopen(p.string().c_str(), "rb");
  if (!f) return -1;
  int n = (int)fread(buf, 1, max, f);
  fclose(f);
  return n;
}
int host_file_write(const char *path, const uint8_t *buf, int len) {
  fsn::path p;
  if (!sdPath(path, p)) return -1;
  std::error_code ec;
  fsn::create_directories(p.parent_path(), ec);
  FILE *f = fopen(p.string().c_str(), "wb");
  if (!f) return -1;
  fwrite(buf, 1, len, f);
  fclose(f);
  return len;
}
int host_file_mkdir(const char *path) {
  fsn::path p;
  if (!sdPath(path, p)) return -1;
  std::error_code ec;
  fsn::create_directories(p, ec);
  return fsn::is_directory(p) ? 0 : -1;
}
int host_file_remove(const char *path) {
  fsn::path p;
  if (!sdPath(path, p)) return -1;
  std::error_code ec;
  return fsn::remove(p, ec) ? 0 : -1;
}
int host_file_list(const char *path, char *out, int max) {
  fsn::path p;
  if (!sdPath(path, p)) return -1;
  std::string s;
  std::error_code ec;
  for (auto &e : fsn::directory_iterator(p, ec)) s += e.path().filename().string() + "\n";
  int n = (int)std::min<size_t>(s.size(), (size_t)max);
  memcpy(out, s.data(), n);
  return n;
}

int host_nvs_load(uint8_t *buf, int max) {
  FILE *f = fopen((gOut + "/nvs.bin").c_str(), "rb");
  if (!f) return 0;
  int n = (int)fread(buf, 1, max, f);
  fclose(f);
  return n;
}
void host_nvs_save(const uint8_t *buf, int len) {
  fsn::create_directories(gOut);
  FILE *f = fopen((gOut + "/nvs.bin").c_str(), "wb");
  if (!f) return;
  fwrite(buf, 1, len, f);
  fclose(f);
}

void host_audio(const int16_t *, int, int, int) {}
void host_restart(void) {
  fprintf(stderr, "[host] el firmware pidió reiniciar (%.0f ms)\n", gNow);
  exit(3);
}

void fw_main(void);
}

int main() {
  if (const char *s = getenv("FWSIM_SD")) gSd = s;
  if (const char *s = getenv("FWSIM_OUT")) gOut = s;
  if (const char *s = getenv("FWSIM_EPOCH")) gEpoch0 = atof(s);
  if (const char *s = getenv("FWSIM_TOUCH_IRQ")) gTouchIrqPin = atoi(s);
  if (const char *s = getenv("FWSIM_SCRIPT")) {
    std::ifstream in(s);
    std::string line;
    while (std::getline(in, line)) {
      if (line.empty() || line[0] == '#') continue;
      std::istringstream ls(line);
      Ev e;
      ls >> e.t >> e.cmd;
      std::getline(ls, e.arg);
      size_t a = e.arg.find_first_not_of(' ');
      e.arg = a == std::string::npos ? "" : e.arg.substr(a);
      gScript.push_back(e);
    }
  }
  fw_main();
  return 0;
}
