// Arduino.h del simulador: núcleo Arduino-ESP32 suficiente para compilar el firmware
// fuera del chip (WebAssembly en el navegador, o nativo para pruebas).
#pragma once
#include <stdint.h>
#include <stddef.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <stdio.h>
#include <time.h>
#include <algorithm>
#include "fwhost.h"
#include "WString.h"
#include "Print.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "freertos/queue.h"
#include "freertos/semphr.h"

#define ARDUINO 10819
#define FWSIM 1               // el código puede detectar que corre en el simulador

// Perfil de placa: lo fija el compilador del simulador (-DFWSIM_BOARD_...)
#if defined(FWSIM_BOARD_PICO)
#ifndef FWSIM_LIB   // las librerías reales se compilan sin él (si no, irían a los registros del RP2040)
#define ARDUINO_ARCH_RP2040 1
#endif
#define ARDUINO_RASPBERRY_PI_PICO 1
#define PICO_BUILD 1
#define LED_BUILTIN 25
#define PIN_LED 25
#define A0 26
#define A1 27
#define A2 28
#define A3 29
#define FWSIM_ADC_BITS 10
#define FWSIM_PWM_FREQ 1000
#elif defined(FWSIM_BOARD_ESP32)
#define ARDUINO_ARCH_ESP32 1
#define ARDUINO_ESP32_DEV 1
#define LED_BUILTIN 2
#define A0 36
#define A3 39
#define A4 32
#define A5 33
#define A6 34
#define A7 35
#define A10 4
#define A11 0
#define A12 2
#define A13 15
#define A14 13
#define A15 12
#define A16 14
#define A17 27
#define A18 25
#define A19 26
#define T0 4
#define DAC1 25
#define DAC2 26
#define FWSIM_ADC_BITS 12
#define FWSIM_PWM_FREQ 1000
#else  // ESP32-S3 AMOLED (por defecto)
#define ARDUINO_ARCH_ESP32 1
#define FWSIM_ADC_BITS 12
#define FWSIM_PWM_FREQ 1000
#endif

typedef uint8_t byte;
typedef bool boolean;
typedef unsigned int word;
static inline uint16_t makeWord(uint16_t w) { return w; }
static inline uint16_t makeWord(uint8_t h, uint8_t l) { return (uint16_t)((h << 8) | l); }
#define word(...) makeWord(__VA_ARGS__)

#define HIGH 0x1
#define LOW 0x0
#define INPUT 0x01
#define OUTPUT 0x03
#define PULLUP 0x04
#define INPUT_PULLUP 0x05
#define PULLDOWN 0x08
#define INPUT_PULLDOWN 0x09
#define OPEN_DRAIN 0x10
#define OUTPUT_OPEN_DRAIN 0x13
#define RISING 0x01
#define FALLING 0x02
#define CHANGE 0x03
#define ONLOW 0x04
#define ONHIGH 0x05
#define LSBFIRST 0
#define MSBFIRST 1

#ifndef PI
#define PI 3.1415926535897932384626433832795
#endif
#define HALF_PI 1.5707963267948966192313216916398
#define TWO_PI 6.283185307179586476925286766559
#define DEG_TO_RAD 0.017453292519943295769236907684886
#define RAD_TO_DEG 57.295779513082320876798154814105

using std::min;
using std::max;
using std::abs;
#define constrain(amt, low, high) ((amt) < (low) ? (low) : ((amt) > (high) ? (high) : (amt)))
#define radians(deg) ((deg) * DEG_TO_RAD)
#define degrees(rad) ((rad) * RAD_TO_DEG)
#define sq(x) ((x) * (x))
#define lowByte(w) ((uint8_t)((w) & 0xff))
#define highByte(w) ((uint8_t)((w) >> 8))
#define bitRead(value, bit) (((value) >> (bit)) & 0x01)
#define bitSet(value, bit) ((value) |= (1UL << (bit)))
#define bitClear(value, bit) ((value) &= ~(1UL << (bit)))
#define bitWrite(value, bit, bitvalue) ((bitvalue) ? bitSet(value, bit) : bitClear(value, bit))
#define bit(b) (1UL << (b))
#define _BV(b) (1UL << (b))

// memoria de programa: en el simulador todo está en RAM
#define PROGMEM
#define PGM_P const char *
#define PSTR(s) (s)
#ifndef printf_P
#define printf_P printf
#define sprintf_P sprintf
#define snprintf_P snprintf
#define vsnprintf_P vsnprintf
#endif
#define pgm_read_byte(addr) (*(const unsigned char *)(addr))
#define pgm_read_word(addr) (*(const unsigned short *)(addr))
#define pgm_read_dword(addr) (*(const unsigned long *)(addr))
#define pgm_read_float(addr) (*(const float *)(addr))
#define pgm_read_ptr(addr) (*(void *const *)(addr))
#define pgm_read_pointer(addr) ((void *)pgm_read_ptr(addr))
#define memcpy_P memcpy
#define strcpy_P strcpy
#define strlen_P strlen
#define IRAM_ATTR
#ifndef ICACHE_RAM_ATTR
#define ICACHE_RAM_ATTR
#endif
#define DRAM_ATTR
#define EXT_RAM_ATTR
#define RTC_DATA_ATTR
#define ARDUINO_ISR_ATTR

// tiempo
unsigned long millis();
unsigned long micros();
void delay(uint32_t ms);
void delayMicroseconds(uint32_t us);
void yield();

// GPIO
void pinMode(uint8_t pin, uint8_t mode);
void digitalWrite(uint8_t pin, uint8_t val);
int digitalRead(uint8_t pin);
int analogRead(uint8_t pin);
uint32_t analogReadMilliVolts(uint8_t pin);
void analogWrite(uint8_t pin, int val);
void analogReadResolution(uint8_t bits);
void analogWriteResolution(uint8_t bits);
void analogWriteRange(uint32_t range);
void analogWriteFreq(uint32_t freq);
void analogWriteFrequency(uint8_t pin, uint32_t freq);
static inline void analogSetAttenuation(int) {}
static inline void analogSetPinAttenuation(uint8_t, int) {}
static inline void analogReference(uint8_t) {}
#define ADC_11db 3
#define ADC_6db 2
#define ADC_2_5db 1
#define ADC_0db 0
void tone(uint8_t pin, unsigned int freq, unsigned long duration = 0);
void noTone(uint8_t pin);
void shiftOut(uint8_t dataPin, uint8_t clockPin, uint8_t bitOrder, uint8_t val);
uint8_t shiftIn(uint8_t dataPin, uint8_t clockPin, uint8_t bitOrder);
unsigned long pulseIn(uint8_t pin, uint8_t state, unsigned long timeout = 1000000UL);
unsigned long pulseInLong(uint8_t pin, uint8_t state, unsigned long timeout = 1000000UL);
void dacWrite(uint8_t pin, uint8_t value);
// LEDC del ESP32: API de Arduino-ESP32 3.x (por pin) y la antigua 2.x (por canal)
bool ledcAttach(uint8_t pin, uint32_t freq, uint8_t resolution);
bool ledcAttachChannel(uint8_t pin, uint32_t freq, uint8_t resolution, int8_t channel);
bool ledcWrite(uint8_t pinOrChannel, uint32_t duty);
uint32_t ledcWriteTone(uint8_t pinOrChannel, uint32_t freq);
uint32_t ledcReadFreq(uint8_t pin);
bool ledcDetach(uint8_t pin);
uint32_t ledcSetup(uint8_t channel, uint32_t freq, uint8_t resolution);
void ledcAttachPin(uint8_t pin, uint8_t channel);
void ledcDetachPin(uint8_t pin);
#define digitalPinToInterrupt(p) (p)
void attachInterrupt(uint8_t pin, void (*isr)(void), int mode);
void attachInterruptArg(uint8_t pin, void (*isr)(void *), void *arg, int mode);
void detachInterrupt(uint8_t pin);

// interrupciones globales: en el simulador no hace falta bloquearlas
#define noInterrupts()
#define interrupts()
#define cli()
#define sei()
#define clockCyclesPerMicrosecond() 240
#define microsecondsToClockCycles(a) ((a) * 240)
#define clockCyclesToMicroseconds(a) ((a) / 240)

// aleatorio
long random(long howbig);
long random(long howsmall, long howbig);
void randomSeed(unsigned long seed);
uint32_t esp_random();
long map(long x, long in_min, long in_max, long out_min, long out_max);

// memoria PSRAM / heap
void *ps_malloc(size_t size);
void *ps_calloc(size_t n, size_t size);
void *ps_realloc(void *p, size_t size);
#define MALLOC_CAP_SPIRAM (1 << 10)
#define MALLOC_CAP_8BIT (1 << 2)
#define MALLOC_CAP_INTERNAL (1 << 11)
#define MALLOC_CAP_DMA (1 << 3)
#define MALLOC_CAP_DEFAULT (1 << 12)
void *heap_caps_malloc(size_t size, uint32_t caps);
void *heap_caps_calloc(size_t n, size_t size, uint32_t caps);
void *heap_caps_aligned_alloc(size_t align, size_t size, uint32_t caps);
void heap_caps_free(void *p);
size_t heap_caps_get_free_size(uint32_t caps);

class EspClass {
 public:
  uint32_t getFreeHeap();
  uint32_t getMinFreeHeap();
  uint32_t getHeapSize() { return 512 * 1024; }
  uint32_t getMaxAllocHeap() { return 200 * 1024; }
  uint32_t getPsramSize() { return 8 * 1024 * 1024; }
  uint32_t getFreePsram();
  uint32_t getFlashChipSize() { return 16 * 1024 * 1024; }
  uint32_t getCpuFreqMHz() { return 240; }
  const char *getChipModel() { return "ESP32-S3 (simulado)"; }
  uint8_t getChipRevision() { return 0; }
  uint64_t getEfuseMac() { return 0x24A1B2C3D4E5ULL; }
  const char *getSdkVersion() { return "fwsim"; }
  void restart();
};
extern EspClass ESP;

// puerto serie (USB CDC)
// Serial (y Serial0) es el monitor; Serial1/Serial2 son UART hacia el circuito por sus pines
// (por defecto los de cada placa o los que se pasen a begin()).
class HWCDC : public Stream {
 public:
  HWCDC(int port = 0, int rx = -1, int tx = -1) : _port(port), _rx(rx), _tx(tx) {}
  void begin(unsigned long baud = 115200) {}
  void begin(unsigned long baud, uint32_t config, int8_t rx = -1, int8_t tx = -1, bool invert = false) { if (rx >= 0) _rx = rx; if (tx >= 0) _tx = tx; }
  void end() {}
  bool setTX(int p) { _tx = p; return true; }
  bool setRX(int p) { _rx = p; return true; }
  bool setPins(int8_t rx, int8_t tx, int8_t = -1, int8_t = -1) { if (rx >= 0) _rx = rx; if (tx >= 0) _tx = tx; return true; }
  void setFIFOSize(size_t) {}
  void ignoreFlowControl(bool = true) {}
  void setTxTimeoutMs(uint32_t) {}
  void setRxBufferSize(size_t) {}
  void setDebugOutput(bool) {}
  operator bool() const { return true; }
  size_t write(uint8_t c) override;
  size_t write(const uint8_t *buf, size_t n) override;
  using Print::write;
  int available() override;
  int read() override;
  int peek() override;
  void flush() override {}
 private:
  int _port, _rx, _tx;
};
extern HWCDC Serial;
typedef HWCDC HardwareSerial;
typedef HWCDC SerialUART;
typedef HWCDC SerialUSB;
extern HWCDC Serial0;
extern HWCDC Serial1;   // UART hacia el circuito (GPS, Bluetooth...)
extern HWCDC Serial2;

#define SERIAL_8N1 0x800001c
#define SERIAL_8N2 0x800003c
#define SERIAL_8E1 0x800001e
#define SERIAL_8O1 0x800001f

// funciones de entrada/salida del sketch
void setup();
void loop();

// esp_timer / esp_log mínimos
int64_t esp_timer_get_time();
#define ESP_LOGI(tag, fmt, ...) Serial.printf("[%s] " fmt "\n", tag, ##__VA_ARGS__)
#define ESP_LOGW ESP_LOGI
#define ESP_LOGE ESP_LOGI
#define ESP_LOGD(tag, fmt, ...)
#define log_i(fmt, ...) Serial.printf(fmt "\n", ##__VA_ARGS__)
#define log_w log_i
#define log_e log_i
#define log_d(fmt, ...)
typedef int esp_err_t;
#define ESP_OK 0
#define ESP_FAIL -1
