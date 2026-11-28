// Núcleo Arduino-ESP32 del simulador: tiempo, GPIO, interrupciones, serie, I2C (con el
// códec ES8311), I2S, NVS, tarjeta SD, FreeRTOS (tareas = hilos) y punto de entrada.
#include "Arduino.h"
#include "Wire.h"
#include "ESP_I2S.h"
#include "Preferences.h"
#include "FS.h"
#include "SD_MMC.h"
#include <pthread.h>
#include <errno.h>
#include <map>
#include <string>
#include <vector>

// El hilo principal (setup/loop) es el único que atiende las interrupciones, como
// la CPU que tiene la ISR registrada.
static thread_local bool tMainThread = false;

// ------------------------------------------------------------------ tiempo
static double gSleptMs = 0;  // tiempo dormido en la iteración actual de loop()
static void pollInterrupts();

unsigned long millis() { return (unsigned long)host_now_ms(); }
unsigned long micros() { return (unsigned long)(host_now_ms() * 1000.0); }
int64_t esp_timer_get_time() { return (int64_t)(host_now_ms() * 1000.0); }

void delay(uint32_t ms) {
  if (ms) host_sleep_ms(ms);
  gSleptMs += ms;
  pollInterrupts();
}
// esperas cortas: espera activa contra el reloj del host (resolución de unos µs)
void delayMicroseconds(uint32_t us) {
  if (us >= 3000) { delay(us / 1000); us %= 1000; }
  double end = host_now_ms() + us / 1000.0;
  while (host_now_ms() < end) {}
}
void yield() { pollInterrupts(); }

// ------------------------------------------------------------------ GPIO e interrupciones
struct Isr {
  void (*fn)(void) = nullptr;
  void (*fnArg)(void *) = nullptr;
  void *arg = nullptr;
};
static Isr gIsr[64];
static bool gInIsr = false;

static void pollInterrupts() {
  if (!tMainThread || gInIsr) return;
  gInIsr = true;
  for (int p = 0; p < 64; p++) {
    if ((gIsr[p].fn || gIsr[p].fnArg) && host_irq_take(p)) {
      if (gIsr[p].fn) gIsr[p].fn();
      else gIsr[p].fnArg(gIsr[p].arg);
    }
  }
  gInIsr = false;
}

// pin → modo para el host: 0 entrada, 1 salida, 2 pull-up, 3 pull-down, 4 drenador abierto
void pinMode(uint8_t pin, uint8_t mode) {
  int m = 0;
  if (mode == OUTPUT) m = 1;
  else if (mode == INPUT_PULLUP || mode == PULLUP) m = 2;
  else if (mode == INPUT_PULLDOWN || mode == PULLDOWN) m = 3;
  else if (mode == OUTPUT_OPEN_DRAIN || mode == OPEN_DRAIN) m = 4;
  host_pin_mode(pin, m);
}
void digitalWrite(uint8_t pin, uint8_t val) { host_gpio_write(pin, val ? 1 : 0); }
int digitalRead(uint8_t pin) { return host_gpio_read(pin); }

// ---- ADC
static uint8_t gAdcBits = FWSIM_ADC_BITS;
#if defined(FWSIM_BOARD_PICO)
static bool isAdcPin(uint8_t p) { return p >= 26 && p <= 29; }
#elif defined(FWSIM_BOARD_ESP32)
static bool isAdcPin(uint8_t p) {
  switch (p) {
    case 0: case 2: case 4: case 12: case 13: case 14: case 15: case 25: case 26: case 27:
    case 32: case 33: case 34: case 35: case 36: case 37: case 38: case 39: return true;
  }
  return false;
}
#else
static bool isAdcPin(uint8_t p) { return p >= 1 && p <= 20; }
#endif
uint32_t analogReadMilliVolts(uint8_t pin) {
  if (!isAdcPin(pin)) return 0;
  int mv = host_analog_read(pin);
  if (mv < 0) mv = 0;
  if (mv > 3300) mv = 3300;  // el ADC satura en 3,3 V
  return (uint32_t)mv;
}
int analogRead(uint8_t pin) {
  if (!isAdcPin(pin)) return 0;
  uint32_t full = (1u << gAdcBits) - 1;
  return (int)((analogReadMilliVolts(pin) * full + 1650) / 3300);
}
void analogReadResolution(uint8_t bits) { if (bits >= 8 && bits <= 16) gAdcBits = bits; }

// ---- PWM (analogWrite, LEDC, tone)
static uint32_t gPwmRange = 255;
static uint32_t gPwmFreq = FWSIM_PWM_FREQ;
static uint32_t gPinFreq[64];
static void pwmOut(uint8_t pin, double duty, double freq) {
  if (pin >= 64) return;
  if (duty <= 0) { host_pwm(pin, -1, 0); host_gpio_write(pin, 0); return; }
  if (duty >= 1) { host_pwm(pin, -1, 0); host_gpio_write(pin, 1); return; }
  host_pwm(pin, (int)(duty * 65535.0 + 0.5), freq);
}
void analogWrite(uint8_t pin, int val) {
  if (pin >= 64) return;
  host_pin_mode(pin, 1);
  double f = gPinFreq[pin] ? gPinFreq[pin] : gPwmFreq;
  pwmOut(pin, (double)(val < 0 ? 0 : val) / (double)gPwmRange, f);
}
void analogWriteResolution(uint8_t bits) { if (bits >= 1 && bits <= 16) gPwmRange = (1u << bits) - 1; }
void analogWriteRange(uint32_t range) { if (range >= 1) gPwmRange = range; }
void analogWriteFreq(uint32_t freq) { if (freq) gPwmFreq = freq; }
void analogWriteFrequency(uint8_t pin, uint32_t freq) { if (pin < 64) gPinFreq[pin] = freq; }
void dacWrite(uint8_t pin, uint8_t value) {  // DAC real de 8 bits del ESP32 (GPIO25/26): tensión fija
  host_pin_mode(pin, 1);
  pwmOut(pin, value / 255.0, 1e6);
}
void tone(uint8_t pin, unsigned int freq, unsigned long duration) {
  host_pin_mode(pin, 1);
  host_tone(pin, freq, (double)duration);
}
void noTone(uint8_t pin) { host_tone(pin, 0, 0); host_gpio_write(pin, 0); }

struct LedcPin { int8_t channel = -1; uint32_t freq = 0; uint8_t bits = 8; bool attached = false; };
struct LedcChan { uint32_t freq = 5000; uint8_t bits = 8; bool setup = false; };
static LedcPin gLedcPin[64];
static LedcChan gLedcChan[16];
bool ledcAttachChannel(uint8_t pin, uint32_t freq, uint8_t resolution, int8_t channel) {
  if (pin >= 64) return false;
  gLedcPin[pin].attached = true;
  gLedcPin[pin].freq = freq;
  gLedcPin[pin].bits = resolution ? resolution : 8;
  gLedcPin[pin].channel = channel;
  host_pin_mode(pin, 1);
  return true;
}
bool ledcAttach(uint8_t pin, uint32_t freq, uint8_t resolution) { return ledcAttachChannel(pin, freq, resolution, -1); }
uint32_t ledcSetup(uint8_t channel, uint32_t freq, uint8_t resolution) {
  if (channel >= 16) return 0;
  gLedcChan[channel].freq = freq;
  gLedcChan[channel].bits = resolution;
  gLedcChan[channel].setup = true;
  return freq;
}
void ledcAttachPin(uint8_t pin, uint8_t channel) {
  if (channel >= 16) return;
  ledcAttachChannel(pin, gLedcChan[channel].freq, gLedcChan[channel].bits, (int8_t)channel);
}
void ledcDetachPin(uint8_t pin) { ledcDetach(pin); }
bool ledcDetach(uint8_t pin) {
  if (pin >= 64) return false;
  gLedcPin[pin] = LedcPin();
  host_pwm(pin, -1, 0);
  return true;
}
// ledcWrite(x): en la API 2.x x es un canal (si se configuró con ledcSetup); en la 3.x, un pin
static void ledcApply(uint8_t pin, uint32_t duty, int32_t forceFreq) {
  LedcPin &lp = gLedcPin[pin];
  uint32_t full = (1u << lp.bits) - 1;
  double f = forceFreq >= 0 ? forceFreq : lp.freq;
  if (forceFreq >= 0) { if (f <= 0) { host_pwm(pin, -1, 0); host_gpio_write(pin, 0); } else host_pwm(pin, 32768, f); return; }
  pwmOut(pin, full ? (double)duty / full : 0, f);
}
bool ledcWrite(uint8_t x, uint32_t duty) {
  bool done = false;
  if (x < 16 && gLedcChan[x].setup) {
    for (int p = 0; p < 64; p++) if (gLedcPin[p].attached && gLedcPin[p].channel == x) { ledcApply(p, duty, -1); done = true; }
    if (done) return true;
  }
  if (x < 64 && gLedcPin[x].attached) { ledcApply(x, duty, -1); return true; }
  return false;
}
uint32_t ledcWriteTone(uint8_t x, uint32_t freq) {
  bool done = false;
  if (x < 16 && gLedcChan[x].setup) {
    for (int p = 0; p < 64; p++) if (gLedcPin[p].attached && gLedcPin[p].channel == x) { ledcApply(p, 0, freq); done = true; }
    if (done) return freq;
  }
  if (x < 64 && gLedcPin[x].attached) { ledcApply(x, 0, freq); return freq; }
  return 0;
}
uint32_t ledcReadFreq(uint8_t pin) { return pin < 64 ? gLedcPin[pin].freq : 0; }

// ---- utilidades de bits
void shiftOut(uint8_t dataPin, uint8_t clockPin, uint8_t bitOrder, uint8_t val) {
  for (int i = 0; i < 8; i++) {
    int b = bitOrder == LSBFIRST ? (val >> i) & 1 : (val >> (7 - i)) & 1;
    digitalWrite(dataPin, b);
    digitalWrite(clockPin, HIGH);
    digitalWrite(clockPin, LOW);
  }
}
uint8_t shiftIn(uint8_t dataPin, uint8_t clockPin, uint8_t bitOrder) {
  uint8_t v = 0;
  for (int i = 0; i < 8; i++) {
    digitalWrite(clockPin, HIGH);
    int b = digitalRead(dataPin);
    if (bitOrder == LSBFIRST) v |= b << i; else v |= b << (7 - i);
    digitalWrite(clockPin, LOW);
  }
  return v;
}
// pulseIn: espera activa (los sensores con protocolo, como el HC-SR04, se emulan con
// precisión de µs; las señales que vienen del circuito se refrescan a ~60 Hz)
unsigned long pulseIn(uint8_t pin, uint8_t state, unsigned long timeout) {
  double t0 = host_now_ms(), lim = timeout / 1000.0;
  while (digitalRead(pin) == state) { if (host_now_ms() - t0 > lim) return 0; }
  while (digitalRead(pin) != state) { if (host_now_ms() - t0 > lim) return 0; }
  double start = host_now_ms();
  while (digitalRead(pin) == state) { if (host_now_ms() - t0 > lim) return 0; }
  return (unsigned long)((host_now_ms() - start) * 1000.0);
}
unsigned long pulseInLong(uint8_t pin, uint8_t state, unsigned long timeout) { return pulseIn(pin, state, timeout); }

// ---- interrupciones externas
static int irqModeCode(int mode) {
  switch (mode) {
    case RISING: return 1;
    case FALLING: return 2;
    case CHANGE: return 3;
    case ONLOW: return 2;
    case ONHIGH: return 1;
  }
  return 3;
}
void attachInterrupt(uint8_t pin, void (*isr)(void), int mode) {
  if (pin >= 64) return;
  gIsr[pin].fn = isr; gIsr[pin].fnArg = nullptr;
  host_irq_config(pin, irqModeCode(mode));
  host_irq_take(pin);  // descarta flancos anteriores
}
void attachInterruptArg(uint8_t pin, void (*isr)(void *), void *arg, int mode) {
  if (pin >= 64) return;
  gIsr[pin].fn = nullptr; gIsr[pin].fnArg = isr; gIsr[pin].arg = arg;
  host_irq_config(pin, irqModeCode(mode));
  host_irq_take(pin);
}
void detachInterrupt(uint8_t pin) {
  if (pin >= 64) return;
  gIsr[pin] = Isr();
  host_irq_config(pin, 0);
}

// ------------------------------------------------------------------ aleatorio
static uint32_t gRand = 0x12345678;
static uint32_t xorshift() {
  gRand ^= gRand << 13;
  gRand ^= gRand >> 17;
  gRand ^= gRand << 5;
  return gRand;
}
uint32_t esp_random() { return xorshift(); }
long random(long howbig) { return howbig <= 0 ? 0 : (long)(xorshift() % (uint32_t)howbig); }
long random(long howsmall, long howbig) {
  if (howsmall >= howbig) return howsmall;
  return random(howbig - howsmall) + howsmall;
}
void randomSeed(unsigned long seed) { if (seed) gRand = (uint32_t)seed; }
long map(long x, long in_min, long in_max, long out_min, long out_max) {
  if (in_max == in_min) return out_min;
  return (x - in_min) * (out_max - out_min) / (in_max - in_min) + out_min;
}

// ------------------------------------------------------------------ memoria
void *ps_malloc(size_t size) { return malloc(size); }
void *ps_calloc(size_t n, size_t size) { return calloc(n, size); }
void *ps_realloc(void *p, size_t size) { return realloc(p, size); }
void *heap_caps_malloc(size_t size, uint32_t) { return malloc(size); }
void *heap_caps_calloc(size_t n, size_t size, uint32_t) { return calloc(n, size); }
void *heap_caps_aligned_alloc(size_t align, size_t size, uint32_t) { return aligned_alloc(align, (size + align - 1) / align * align); }
void heap_caps_free(void *p) { free(p); }
size_t heap_caps_get_free_size(uint32_t) { return 4 * 1024 * 1024; }

EspClass ESP;
uint32_t EspClass::getFreeHeap() { return 240 * 1024; }
uint32_t EspClass::getMinFreeHeap() { return 200 * 1024; }
uint32_t EspClass::getFreePsram() { return 6 * 1024 * 1024; }
void EspClass::restart() { host_restart(); }

// ------------------------------------------------------------------ serie
HWCDC Serial;
HWCDC Serial0;
// pines por defecto de las UART: Pico UART0 GP1/GP0 y UART1 GP5/GP4; ESP32 UART2 16/17
#if defined(FWSIM_BOARD_PICO)
HWCDC Serial1(1, 1, 0);
HWCDC Serial2(2, 5, 4);
#elif defined(FWSIM_BOARD_ESP32)
HWCDC Serial1(1, 9, 10);
HWCDC Serial2(2, 16, 17);
#else
HWCDC Serial1(1, 44, 43);
HWCDC Serial2(2, -1, -1);
#endif
static std::string gRx;
static size_t gRxPos = 0;
static void fillRx() {
  if (gRxPos > 0 && gRxPos == gRx.size()) { gRx.clear(); gRxPos = 0; }
  uint8_t buf[512];
  int n = host_serial_read(buf, sizeof buf);
  if (n > 0) gRx.append((const char *)buf, n);
}
size_t HWCDC::write(uint8_t c) { if (_port) { if (_tx >= 0) host_uart_write(_tx, &c, 1); } else host_serial_write(&c, 1); return 1; }
size_t HWCDC::write(const uint8_t *buf, size_t n) { if (_port) { if (_tx >= 0) host_uart_write(_tx, buf, (int)n); } else host_serial_write(buf, (int)n); return n; }
int HWCDC::available() { if (_port) return _rx >= 0 ? host_uart_avail(_rx) : 0; fillRx(); return (int)(gRx.size() - gRxPos); }
int HWCDC::read() { if (_port) return _rx >= 0 ? host_uart_read(_rx) : -1; fillRx(); return gRxPos < gRx.size() ? (uint8_t)gRx[gRxPos++] : -1; }
int HWCDC::peek() { if (_port) return _rx >= 0 ? host_uart_peek(_rx) : -1; fillRx(); return gRxPos < gRx.size() ? (uint8_t)gRx[gRxPos] : -1; }

int Stream::timedRead() {
  unsigned long start = millis();
  do {
    int c = read();
    if (c >= 0) return c;
    delay(1);
  } while (millis() - start < _timeout);
  return -1;
}
size_t Stream::readBytes(uint8_t *buf, size_t n) {
  size_t k = 0;
  while (k < n) {
    int c = timedRead();
    if (c < 0) break;
    buf[k++] = (uint8_t)c;
  }
  return k;
}
String Stream::readStringUntil(char term) {
  String r;
  int c = timedRead();
  while (c >= 0 && c != term) {
    r += (char)c;
    c = timedRead();
  }
  return r;
}
String Stream::readString() {
  String r;
  int c = timedRead();
  while (c >= 0) {
    r += (char)c;
    c = timedRead();
  }
  return r;
}

// ------------------------------------------------------------------ I2C
TwoWire Wire;
TwoWire Wire1;

// Códec de audio ES8311: banco de 256 registros con puntero autoincremental.
// El volumen del DAC (0x32, 0xBF = 0 dB, pasos de 0,5 dB) y el silencio (0x31 bits 5-6)
// se aplican a lo que sale por I2S.
class ES8311Sim : public SimI2CDevice {
 public:
  ES8311Sim() {
    memset(reg, 0, sizeof reg);
    reg[0xFD] = 0x83;  // CHIP ID1
    reg[0xFE] = 0x11;  // CHIP ID2
    reg[0xFF] = 0x00;  // versión
    reg[0x31] = 0x60;  // DAC en silencio al arrancar
  }
  void write(const uint8_t *d, size_t n) override {
    if (!n) return;
    ptr = d[0];
    for (size_t i = 1; i < n; i++) reg[(uint8_t)(ptr++)] = d[i];
  }
  size_t read(uint8_t *out, size_t n) override {
    for (size_t i = 0; i < n; i++) out[i] = reg[(uint8_t)(ptr++)];
    return n;
  }
  float gain() const {
    if (reg[0x31] & 0x60) return 0.0f;
    if (reg[0x32] == 0) return 0.0f;
    float db = ((int)reg[0x32] - 0xBF) * 0.5f;
    return powf(10.0f, db / 20.0f);
  }
  uint8_t reg[256];
  uint8_t ptr = 0;
};
static ES8311Sim gEs8311;

SimI2CDevice *fwsimI2CDevice(uint8_t addr) {
#if !defined(FWSIM_BOARD_ESP32) && !defined(FWSIM_BOARD_PICO)
  if (addr == 0x18) return &gEs8311;   // el códec solo está en la placa AMOLED
#endif
  return nullptr;
}
float fwsimCodecGain() { return gEs8311.gain(); }

// Los chips de la placa se atienden aquí; el resto de direcciones van al circuito (host).
uint8_t TwoWire::endTransmission(bool) {
  SimI2CDevice *d = fwsimI2CDevice(_addr);
  uint8_t r = 0;
  if (d) { if (_txLen) d->write(_tx, _txLen); }
  else r = (uint8_t)host_i2c_write(_addr, _tx, (int)_txLen);  // 2 = NACK de dirección
  _txLen = 0;
  return r;
}
size_t TwoWire::requestFrom(uint16_t addr, size_t len, bool) {
  _rxLen = _rxPos = 0;
  if (len > sizeof(_rx)) len = sizeof(_rx);
  SimI2CDevice *d = fwsimI2CDevice((uint8_t)addr);
  if (d) _rxLen = d->read(_rx, len);
  else _rxLen = (size_t)host_i2c_read(addr, _rx, (int)len);
  return _rxLen;
}

// I2S → códec → host (16 bits). host_audio bloquea si vamos adelantados al reloj real.
size_t I2SClass::write(const uint8_t *buf, size_t n) {
  if (!_ok || _bits != 16 || _ch < 1) return n;
  static thread_local std::vector<int16_t> tmp;
  size_t samples = n / 2;
  tmp.resize(samples);
  float g = fwsimCodecGain();
  const int16_t *in = (const int16_t *)buf;
  for (size_t i = 0; i < samples; i++) {
    float v = in[i] * g;
    tmp[i] = (int16_t)(v > 32767.f ? 32767.f : (v < -32768.f ? -32768.f : v));
  }
  host_audio(tmp.data(), (int)(samples / _ch), _ch, (int)_rate);
  return n;
}

// ------------------------------------------------------------------ Preferences (NVS)
struct NvsVal {
  uint8_t type;
  std::string data;
};
typedef std::map<std::string, std::map<std::string, NvsVal>> NvsStore;
static NvsStore gNvs;
static bool gNvsLoaded = false;

static void nvsLoad() {
  if (gNvsLoaded) return;
  gNvsLoaded = true;
  std::vector<uint8_t> buf(256 * 1024);
  int n = host_nvs_load(buf.data(), (int)buf.size());
  size_t p = 0;
  auto need = [&](size_t k) { return p + k <= (size_t)(n > 0 ? n : 0); };
  while (need(1)) {
    uint8_t nl = buf[p++];
    if (!need(nl + 1)) break;
    std::string ns((const char *)&buf[p], nl); p += nl;
    uint8_t kl = buf[p++];
    if (!need(kl + 5)) break;
    std::string key((const char *)&buf[p], kl); p += kl;
    uint8_t type = buf[p++];
    uint32_t len; memcpy(&len, &buf[p], 4); p += 4;
    if (!need(len)) break;
    gNvs[ns][key] = NvsVal{type, std::string((const char *)&buf[p], len)};
    p += len;
  }
}
static void nvsSave() {
  std::string out;
  for (auto &ns : gNvs)
    for (auto &kv : ns.second) {
      out += (char)ns.first.size(); out += ns.first;
      out += (char)kv.first.size(); out += kv.first;
      out += (char)kv.second.type;
      uint32_t len = (uint32_t)kv.second.data.size();
      out.append((const char *)&len, 4);
      out += kv.second.data;
    }
  host_nvs_save((const uint8_t *)out.data(), (int)out.size());
}

bool Preferences::begin(const char *name, bool readOnly, const char *) {
  nvsLoad();
  _ns = name ? name : "";
  if (_ns.size() > 15) _ns.resize(15);
  _ro = readOnly;
  _open = true;
  return true;
}
void Preferences::end() { _open = false; }
bool Preferences::clear() {
  if (!_open || _ro) return false;
  gNvs.erase(_ns);
  nvsSave();
  return true;
}
bool Preferences::remove(const char *key) {
  if (!_open || _ro) return false;
  auto it = gNvs.find(_ns);
  if (it == gNvs.end() || !it->second.erase(key)) return false;
  nvsSave();
  return true;
}
bool Preferences::isKey(const char *key) {
  if (!_open) return false;
  auto it = gNvs.find(_ns);
  return it != gNvs.end() && it->second.count(key);
}
size_t Preferences::putRaw(const char *k, uint8_t type, const void *v, size_t len) {
  if (!_open || _ro || !k) return 0;
  std::string key(k);
  if (key.size() > 15) return 0;  // límite real del NVS del ESP32
  NvsVal nv{type, std::string((const char *)v, len)};
  auto &slot = gNvs[_ns][key];
  if (slot.type == nv.type && slot.data == nv.data) return len;
  slot = nv;
  nvsSave();
  return len;
}
bool Preferences::getRaw(const char *k, void *out, size_t len) {
  if (!_open) return false;
  auto it = gNvs.find(_ns);
  if (it == gNvs.end()) return false;
  auto kv = it->second.find(k);
  if (kv == it->second.end() || kv->second.data.size() != len) return false;
  memcpy(out, kv->second.data.data(), len);
  return true;
}
String Preferences::getString(const char *k, const String d) {
  if (!_open) return d;
  auto it = gNvs.find(_ns);
  if (it == gNvs.end()) return d;
  auto kv = it->second.find(k);
  if (kv == it->second.end()) return d;
  return String(kv->second.data);
}
size_t Preferences::getString(const char *k, char *buf, size_t max) {
  String s = getString(k, String());
  if (!max) return 0;
  size_t n = s.length() < max - 1 ? s.length() : max - 1;
  memcpy(buf, s.c_str(), n);
  buf[n] = 0;
  return n;
}
size_t Preferences::getBytesLength(const char *k) {
  if (!_open) return 0;
  auto it = gNvs.find(_ns);
  if (it == gNvs.end()) return 0;
  auto kv = it->second.find(k);
  return kv == it->second.end() ? 0 : kv->second.data.size();
}
size_t Preferences::getBytes(const char *k, void *buf, size_t max) {
  if (!_open) return 0;
  auto it = gNvs.find(_ns);
  if (it == gNvs.end()) return 0;
  auto kv = it->second.find(k);
  if (kv == it->second.end()) return 0;
  size_t n = kv->second.data.size();
  if (n > max) return 0;  // como en el ESP32: no cabe → 0
  memcpy(buf, kv->second.data.data(), n);
  return n;
}

// ------------------------------------------------------------------ sistema de archivos
namespace fs {

static std::string normPath(const char *p) {
  std::string s = p ? p : "/";
  if (s.empty() || s[0] != '/') s = "/" + s;
  while (s.size() > 1 && s.back() == '/') s.pop_back();
  return s;
}

void FileImpl::commit() {
  if (dirty && writable && !isDir) host_file_write(path.c_str(), data.data(), (int)data.size());
  dirty = false;
}

size_t File::write(const uint8_t *buf, size_t n) {
  if (!_p || _p->closed || !_p->writable) return 0;
  if (_p->pos + n > _p->data.size()) _p->data.resize(_p->pos + n);
  memcpy(_p->data.data() + _p->pos, buf, n);
  _p->pos += n;
  _p->dirty = true;
  return n;
}
int File::available() { return _p && !_p->closed ? (int)(_p->data.size() - _p->pos) : 0; }
int File::read() {
  if (!_p || _p->closed || _p->pos >= _p->data.size()) return -1;
  return _p->data[_p->pos++];
}
int File::peek() {
  if (!_p || _p->closed || _p->pos >= _p->data.size()) return -1;
  return _p->data[_p->pos];
}
size_t File::read(uint8_t *buf, size_t n) {
  if (!_p || _p->closed) return 0;
  size_t left = _p->data.size() - _p->pos;
  if (n > left) n = left;
  memcpy(buf, _p->data.data() + _p->pos, n);
  _p->pos += n;
  return n;
}
void File::flush() { if (_p) _p->commit(); }
bool File::seek(uint32_t pos, SeekMode mode) {
  if (!_p || _p->closed) return false;
  long base = mode == SeekCur ? (long)_p->pos : mode == SeekEnd ? (long)_p->data.size() : 0;
  long np = base + (long)pos;
  if (np < 0 || (size_t)np > _p->data.size()) return false;
  _p->pos = (size_t)np;
  return true;
}
void File::close() {
  if (_p && !_p->closed) {
    _p->commit();
    _p->closed = true;
  }
  _p.reset();
}
const char *File::name() const {
  if (!_p) return "";
  size_t s = _p->path.rfind('/');
  return _p->path.c_str() + (s == std::string::npos ? 0 : s + 1);
}
File File::openNextFile(const char *mode) {
  if (!_p || !_p->isDir) return File();
  while (_p->nextEntry < _p->entries.size()) {
    std::string child = _p->path == "/" ? "/" + _p->entries[_p->nextEntry++] : _p->path + "/" + _p->entries[_p->nextEntry++];
    File f = ::SD_MMC.open(child.c_str(), mode);
    if (f) return f;
  }
  return File();
}

File FS::open(const char *path, const char *mode, bool create) {
  std::string p = normPath(path);
  std::string m = mode ? mode : "r";
  auto impl = std::make_shared<FileImpl>();
  impl->path = p;
  int sz = host_file_size(p.c_str());
  if (sz == -2) {
    impl->isDir = true;
    std::vector<char> buf(256 * 1024);
    int n = host_file_list(p.c_str(), buf.data(), (int)buf.size() - 1);
    if (n > 0) {
      buf[n] = 0;
      const char *s = buf.data();
      while (*s) {
        const char *e = strchr(s, '\n');
        std::string name = e ? std::string(s, e - s) : std::string(s);
        if (!name.empty()) impl->entries.push_back(name);
        if (!e) break;
        s = e + 1;
      }
    }
    return File(impl);
  }
  bool plus = m.find('+') != std::string::npos;
  if (m[0] == 'w') {
    impl->writable = true;
    impl->dirty = true;  // crea/trunca aunque no se escriba nada
  } else if (m[0] == 'a') {
    impl->writable = true;
    if (sz > 0) {
      impl->data.resize(sz);
      host_file_read(p.c_str(), impl->data.data(), sz);
    }
    impl->pos = impl->data.size();
    impl->dirty = sz < 0;
  } else {
    if (sz < 0) {
      if (!create) return File();
      impl->dirty = true;
    }
    impl->writable = plus || create;
    if (sz > 0) {
      impl->data.resize(sz);
      int n = host_file_read(p.c_str(), impl->data.data(), sz);
      if (n < 0) return File();
      impl->data.resize(n);
    }
  }
  return File(impl);
}
bool FS::exists(const char *path) { return host_file_size(normPath(path).c_str()) != -1; }
bool FS::remove(const char *path) { return host_file_remove(normPath(path).c_str()) == 0; }
bool FS::mkdir(const char *path) { return host_file_mkdir(normPath(path).c_str()) == 0; }
bool FS::rename(const char *from, const char *to) {
  std::string a = normPath(from), b = normPath(to);
  int sz = host_file_size(a.c_str());
  if (sz < 0) return false;
  std::vector<uint8_t> d(sz);
  if (sz) host_file_read(a.c_str(), d.data(), sz);
  if (host_file_write(b.c_str(), d.data(), sz) < 0) return false;
  host_file_remove(a.c_str());
  return true;
}

}  // namespace fs

SDMMCFS SD_MMC;
bool SDMMCFS::begin(const char *, bool, bool, int, uint8_t) {
  _ok = host_file_size("/") == -2;
  return _ok;
}

// ------------------------------------------------------------------ FreeRTOS (hilos reales)
// Espera en una condición sin bloquear para siempre: cada 100 ms consulta el reloj del
// host, que es quien puede parar el firmware (botón Parar, apagar la placa).
static bool condWaitMs(pthread_cond_t *c, pthread_mutex_t *m, double deadline) {
  double now = host_now_ms();
  if (deadline >= 0 && now >= deadline) return false;
  double slice = deadline < 0 ? 100.0 : std::min(100.0, deadline - now);
  struct timespec ts;
  clock_gettime(CLOCK_REALTIME, &ts);
  long ns = ts.tv_nsec + (long)(slice * 1e6);
  ts.tv_sec += ns / 1000000000L;
  ts.tv_nsec = ns % 1000000000L;
  pthread_cond_timedwait(c, m, &ts);
  return true;
}
static double deadlineOf(TickType_t wait) {
  if (wait == portMAX_DELAY) return -1;
  return host_now_ms() + (double)wait;
}

struct SimQueue {
  pthread_mutex_t mu = PTHREAD_MUTEX_INITIALIZER;
  pthread_cond_t notEmpty = PTHREAD_COND_INITIALIZER;
  pthread_cond_t notFull = PTHREAD_COND_INITIALIZER;
  std::vector<uint8_t> buf;
  uint32_t len = 1, item = 0, head = 0, count = 0;
};

struct SimSem {
  pthread_mutex_t mu = PTHREAD_MUTEX_INITIALIZER;
  pthread_cond_t cv = PTHREAD_COND_INITIALIZER;
  uint32_t count = 0, max = 1;
  bool recursive = false;
  pthread_t owner{};
  bool owned = false;
  uint32_t depth = 0;
};

struct SimTask {
  TaskFunction_t fn;
  void *arg;
  std::string name;
  pthread_t th{};
  SimSem notify;  // notificaciones de tarea (contador)
};
static thread_local SimTask *tCurrentTask = nullptr;
static SimTask gMainTask{nullptr, nullptr, "loopTask"};  // la tarea de setup()/loop()

extern "C" {
QueueHandle_t xQueueCreate(UBaseType_t len, UBaseType_t itemSize) {
  SimQueue *q = new SimQueue();
  q->len = len ? len : 1;
  q->item = itemSize;
  q->buf.resize((size_t)q->len * (itemSize ? itemSize : 1));
  return q;
}
static BaseType_t qPut(QueueHandle_t h, const void *item, TickType_t wait, bool front) {
  SimQueue *q = (SimQueue *)h;
  if (!q) return pdFALSE;
  double dl = deadlineOf(wait);
  pthread_mutex_lock(&q->mu);
  while (q->count >= q->len) {
    if (!wait || !condWaitMs(&q->notFull, &q->mu, dl)) { pthread_mutex_unlock(&q->mu); return pdFALSE; }
  }
  uint32_t idx;
  if (front) {
    q->head = (q->head + q->len - 1) % q->len;
    idx = q->head;
  } else {
    idx = (q->head + q->count) % q->len;
  }
  if (q->item) memcpy(&q->buf[(size_t)idx * q->item], item, q->item);
  q->count++;
  pthread_cond_signal(&q->notEmpty);
  pthread_mutex_unlock(&q->mu);
  return pdTRUE;
}
static BaseType_t qGet(QueueHandle_t h, void *item, TickType_t wait, bool remove) {
  SimQueue *q = (SimQueue *)h;
  if (!q) return pdFALSE;
  double dl = deadlineOf(wait);
  pthread_mutex_lock(&q->mu);
  while (!q->count) {
    if (!wait || !condWaitMs(&q->notEmpty, &q->mu, dl)) { pthread_mutex_unlock(&q->mu); return pdFALSE; }
  }
  if (q->item) memcpy(item, &q->buf[(size_t)q->head * q->item], q->item);
  if (remove) {
    q->head = (q->head + 1) % q->len;
    q->count--;
    pthread_cond_signal(&q->notFull);
  }
  pthread_mutex_unlock(&q->mu);
  return pdTRUE;
}
BaseType_t xQueueSend(QueueHandle_t q, const void *item, TickType_t wait) { return qPut(q, item, wait, false); }
BaseType_t xQueueSendToBack(QueueHandle_t q, const void *item, TickType_t wait) { return qPut(q, item, wait, false); }
BaseType_t xQueueSendToFront(QueueHandle_t q, const void *item, TickType_t wait) { return qPut(q, item, wait, true); }
BaseType_t xQueueSendFromISR(QueueHandle_t q, const void *item, BaseType_t *woken) {
  if (woken) *woken = pdFALSE;
  return qPut(q, item, 0, false);
}
BaseType_t xQueueReceive(QueueHandle_t q, void *item, TickType_t wait) { return qGet(q, item, wait, true); }
BaseType_t xQueuePeek(QueueHandle_t q, void *item, TickType_t wait) { return qGet(q, item, wait, false); }
UBaseType_t uxQueueMessagesWaiting(QueueHandle_t h) {
  SimQueue *q = (SimQueue *)h;
  if (!q) return 0;
  pthread_mutex_lock(&q->mu);
  UBaseType_t n = q->count;
  pthread_mutex_unlock(&q->mu);
  return n;
}
BaseType_t xQueueReset(QueueHandle_t h) {
  SimQueue *q = (SimQueue *)h;
  if (!q) return pdFAIL;
  pthread_mutex_lock(&q->mu);
  q->count = 0;
  q->head = 0;
  pthread_cond_broadcast(&q->notFull);
  pthread_mutex_unlock(&q->mu);
  return pdPASS;
}
void vQueueDelete(QueueHandle_t h) { delete (SimQueue *)h; }

// ---- semáforos
static SimSem *semNew(uint32_t max, uint32_t initial, bool recursive) {
  SimSem *s = new SimSem();
  s->max = max;
  s->count = initial;
  s->recursive = recursive;
  return s;
}
SemaphoreHandle_t xSemaphoreCreateMutex(void) { return semNew(1, 1, false); }
SemaphoreHandle_t xSemaphoreCreateRecursiveMutex(void) { return semNew(1, 1, true); }
SemaphoreHandle_t xSemaphoreCreateBinary(void) { return semNew(1, 0, false); }
SemaphoreHandle_t xSemaphoreCreateCounting(UBaseType_t max, UBaseType_t initial) { return semNew(max, initial, false); }
static BaseType_t semTake(SimSem *s, TickType_t wait) {
  if (!s) return pdFALSE;
  double dl = deadlineOf(wait);
  pthread_mutex_lock(&s->mu);
  if (s->recursive && s->owned && pthread_equal(s->owner, pthread_self())) {
    s->depth++;
    pthread_mutex_unlock(&s->mu);
    return pdTRUE;
  }
  while (!s->count) {
    if (!wait || !condWaitMs(&s->cv, &s->mu, dl)) { pthread_mutex_unlock(&s->mu); return pdFALSE; }
  }
  s->count--;
  if (s->recursive) { s->owned = true; s->owner = pthread_self(); s->depth = 1; }
  pthread_mutex_unlock(&s->mu);
  return pdTRUE;
}
static BaseType_t semGive(SimSem *s) {
  if (!s) return pdFALSE;
  pthread_mutex_lock(&s->mu);
  if (s->recursive) {
    if (!s->owned || !pthread_equal(s->owner, pthread_self())) { pthread_mutex_unlock(&s->mu); return pdFALSE; }
    if (--s->depth > 0) { pthread_mutex_unlock(&s->mu); return pdTRUE; }
    s->owned = false;
  }
  if (s->count >= s->max) { pthread_mutex_unlock(&s->mu); return pdFALSE; }
  s->count++;
  pthread_cond_signal(&s->cv);
  pthread_mutex_unlock(&s->mu);
  return pdTRUE;
}
BaseType_t xSemaphoreTake(SemaphoreHandle_t s, TickType_t wait) { return semTake((SimSem *)s, wait); }
BaseType_t xSemaphoreGive(SemaphoreHandle_t s) { return semGive((SimSem *)s); }
BaseType_t xSemaphoreTakeRecursive(SemaphoreHandle_t s, TickType_t wait) { return semTake((SimSem *)s, wait); }
BaseType_t xSemaphoreGiveRecursive(SemaphoreHandle_t s) { return semGive((SimSem *)s); }
BaseType_t xSemaphoreGiveFromISR(SemaphoreHandle_t s, BaseType_t *woken) {
  if (woken) *woken = pdFALSE;
  return semGive((SimSem *)s);
}
BaseType_t xSemaphoreTakeFromISR(SemaphoreHandle_t s, BaseType_t *woken) {
  if (woken) *woken = pdFALSE;
  return semTake((SimSem *)s, 0);
}
UBaseType_t uxSemaphoreGetCount(SemaphoreHandle_t h) {
  SimSem *s = (SimSem *)h;
  if (!s) return 0;
  pthread_mutex_lock(&s->mu);
  UBaseType_t n = s->count;
  pthread_mutex_unlock(&s->mu);
  return n;
}
void vSemaphoreDelete(SemaphoreHandle_t s) { delete (SimSem *)s; }

// ---- tareas
static void *taskTrampoline(void *p) {
  SimTask *t = (SimTask *)p;
  tCurrentTask = t;
  t->fn(t->arg);
  return nullptr;  // en FreeRTOS una tarea no debe volver; aquí simplemente termina
}
BaseType_t xTaskCreatePinnedToCore(TaskFunction_t fn, const char *name, uint32_t stack, void *arg, UBaseType_t,
                                   TaskHandle_t *handle, BaseType_t) {
  SimTask *t = new SimTask();
  t->fn = fn;
  t->arg = arg;
  t->name = name ? name : "task";
  t->notify.max = 0xffffffffu;
  t->notify.count = 0;
  pthread_attr_t attr;
  pthread_attr_init(&attr);
  // en el ESP32 la pila se da en bytes; aquí se deja margen (los hilos wasm usan más)
  size_t st = stack < 64 * 1024 ? 64 * 1024 : stack * 2;
  pthread_attr_setstacksize(&attr, st);
  pthread_attr_setdetachstate(&attr, PTHREAD_CREATE_DETACHED);
  int rc = pthread_create(&t->th, &attr, taskTrampoline, t);
  pthread_attr_destroy(&attr);
  if (rc != 0) {
    Serial.printf("[simulador] no se pudo crear la tarea '%s' (error %d)\n", t->name.c_str(), rc);
    delete t;
    if (handle) *handle = nullptr;
    return pdFAIL;
  }
  if (handle) *handle = t;
  return pdPASS;
}
BaseType_t xTaskCreate(TaskFunction_t fn, const char *name, uint32_t stack, void *arg, UBaseType_t prio,
                       TaskHandle_t *handle) {
  return xTaskCreatePinnedToCore(fn, name, stack, arg, prio, handle, tskNO_AFFINITY);
}
void vTaskDelay(TickType_t ticks) { delay(ticks); }
void vTaskDelayUntil(TickType_t *prev, TickType_t inc) {
  TickType_t target = *prev + inc;
  TickType_t now = (TickType_t)millis();
  if ((int32_t)(target - now) > 0) delay(target - now);
  *prev = target;
}
BaseType_t xTaskDelayUntil(TickType_t *prev, TickType_t inc) {
  vTaskDelayUntil(prev, inc);
  return pdTRUE;
}
void vTaskDelete(TaskHandle_t t) {
  // wasi-threads no tiene pthread_exit: la tarea que se borra a sí misma queda dormida
  if (t == nullptr || t == tCurrentTask) for (;;) host_sleep_ms(1e9);
  // borrar otra tarea no está soportado: sigue corriendo
}
void vTaskSuspend(TaskHandle_t) {}
void vTaskResume(TaskHandle_t) {}
TickType_t xTaskGetTickCount(void) { return (TickType_t)millis(); }
void taskYIELD(void) { sched_yield(); yield(); }
TaskHandle_t xTaskGetCurrentTaskHandle(void) { return tCurrentTask ? tCurrentTask : &gMainTask; }
UBaseType_t uxTaskGetStackHighWaterMark(TaskHandle_t) { return 2048; }
const char *pcTaskGetName(TaskHandle_t t) {
  SimTask *k = (SimTask *)(t ? t : xTaskGetCurrentTaskHandle());
  return k->name.c_str();
}
BaseType_t xTaskNotifyGive(TaskHandle_t t) {
  if (!t) return pdFAIL;
  return semGive(&((SimTask *)t)->notify);
}
void vTaskNotifyGiveFromISR(TaskHandle_t t, BaseType_t *woken) {
  if (woken) *woken = pdFALSE;
  xTaskNotifyGive(t);
}
uint32_t ulTaskNotifyTake(BaseType_t clear, TickType_t wait) {
  SimSem *s = &((SimTask *)xTaskGetCurrentTaskHandle())->notify;
  if (!semTake(s, wait)) return 0;
  pthread_mutex_lock(&s->mu);
  uint32_t v = s->count + 1;
  if (clear) s->count = 0;
  pthread_mutex_unlock(&s->mu);
  return v;
}
}

// ------------------------------------------------------------------ punto de entrada
// El host llama a fw_main() una sola vez: ejecuta setup() y después loop() sin fin.
// Si una vuelta de loop() no ha dormido nada, se cede 1 ms para no quemar CPU.
extern "C" __attribute__((used)) void fw_main(void) {
  tMainThread = true;
  tCurrentTask = &gMainTask;
  gRand ^= (uint32_t)(host_epoch() * 1000.0);
  setup();
  for (;;) {
    gSleptMs = 0;
    double t0 = host_now_ms();
    loop();
    pollInterrupts();
    if (gSleptMs < 1 && host_now_ms() - t0 < 1) host_sleep_ms(1);
  }
}
