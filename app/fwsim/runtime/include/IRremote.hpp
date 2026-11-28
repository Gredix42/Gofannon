// IRremote (Arduino-IRremote 4.x, con la API antigua 2.x) para el simulador: receptor de mandos
// NEC. El receptor VS1838B del circuito pone la trama en su pin de salida (se ve con
// digitalRead) y además la deja decodificada en una cola; decode() la recoge, igual que hace la
// librería real con su interrupción de 50 µs. Emisión NEC por el emisor IR del circuito.
#pragma once
#include "Arduino.h"
#include "fwhost.h"

#define ENABLE_LED_FEEDBACK true
#define DISABLE_LED_FEEDBACK false
#define USE_DEFAULT_FEEDBACK_LED_PIN 0
#define IRDATA_FLAGS_EMPTY 0x00
#define IRDATA_FLAGS_IS_REPEAT 0x01
#define IRDATA_FLAGS_IS_AUTO_REPEAT 0x02
#define IRDATA_FLAGS_PARITY_FAILED 0x04
#define IRDATA_FLAGS_TOGGLE_BIT 0x08
#define IRDATA_FLAGS_EXTRA_INFO 0x10
#define IRDATA_FLAGS_WAS_OVERFLOW 0x40
#define IRDATA_FLAGS_IS_MSB_FIRST 0x80
#define REPEAT 0xFFFFFFFF

typedef enum {
  UNKNOWN = 0, PULSE_WIDTH, PULSE_DISTANCE, APPLE, DENON, JVC, LG, LG2, NEC, NEC2, ONKYO, PANASONIC, KASEIKYO,
  KASEIKYO_DENON, KASEIKYO_SHARP, KASEIKYO_JVC, KASEIKYO_MITSUBISHI, RC5, RC6, SAMSUNG, SAMSUNGLG, SAMSUNG48,
  SHARP, SONY, BANG_OLUFSEN, BOSEWAVE, LEGO_PF, MAGIQUEST, WHYNTER, FAST
} decode_type_t;
typedef uint32_t IRRawDataType;

struct IRData {
  decode_type_t protocol = UNKNOWN;
  uint16_t address = 0;
  uint16_t command = 0;
  uint16_t extra = 0;
  IRRawDataType decodedRawData = 0;
  uint8_t numberOfBits = 0;
  uint8_t flags = 0;
};

// API 2.x
struct decode_results {
  decode_type_t decode_type = UNKNOWN;
  uint16_t address = 0;
  uint32_t value = 0;
  int bits = 0;
  bool overflow = false;
};

static inline const __FlashStringHelper *getProtocolString(decode_type_t p) {
  return p == NEC ? F("NEC") : F("UNKNOWN");
}

class IRrecv {
 public:
  IRData decodedIRData;
  IRrecv() {}
  IRrecv(uint8_t pin) : _pin(pin) {}
  IRrecv(uint8_t pin, uint8_t feedbackPin) : _pin(pin), _fbPin(feedbackPin) {}
  void begin(uint8_t pin, bool ledFeedback = false, uint8_t feedbackPin = USE_DEFAULT_FEEDBACK_LED_PIN) {
    _pin = pin; _fb = ledFeedback; if (feedbackPin) _fbPin = feedbackPin;
    pinMode(_pin, INPUT);
    if (_fb) pinMode(_fbPin, OUTPUT);
    _on = true; _pending = false;
  }
  void enableIRIn() { begin(_pin, _fb, _fbPin); }
  void disableIRIn() { _on = false; }
  void start() { _on = true; }
  void startWithTicksToAdd(uint16_t) { _on = true; }
  void stop() { _on = false; }
  void end() { _on = false; }
  bool isIdle() { return !_pending; }
  bool available() { return poll(); }
  void resume() { _pending = false; if (_fb) digitalWrite(_fbPin, LOW); }

  bool decode() { return poll(); }
  // API 2.x: value con los bits en el orden en que llegan (0x00FFA25D) y 0xFFFFFFFF al repetir
  bool decode(decode_results *r) {
    if (!poll()) return false;
    r->decode_type = decodedIRData.protocol;
    r->address = decodedIRData.address;
    if (decodedIRData.flags & IRDATA_FLAGS_IS_REPEAT) { r->value = REPEAT; r->bits = 0; }
    else { r->value = reverse32(decodedIRData.decodedRawData); r->bits = 32; }
    return true;
  }

  void printIRResultShort(Print *p, bool = true) {
    p->print(F("Protocol=")); p->print(getProtocolString(decodedIRData.protocol));
    p->print(F(" Address=0x")); p->print(decodedIRData.address, HEX);
    p->print(F(" Command=0x")); p->print(decodedIRData.command, HEX);
    if (decodedIRData.flags & IRDATA_FLAGS_IS_REPEAT) p->print(F(" Repeat"));
    else { p->print(F(" Raw-Data=0x")); p->print(decodedIRData.decodedRawData, HEX); p->print(F(" 32 bits LSB first")); }
    p->println();
  }
  void printIRResultMinimal(Print *p) {
    p->print(F("P=")); p->print(getProtocolString(decodedIRData.protocol));
    p->print(F(" A=0x")); p->print(decodedIRData.address, HEX);
    p->print(F(" C=0x")); p->print(decodedIRData.command, HEX);
    if (decodedIRData.flags & IRDATA_FLAGS_IS_REPEAT) p->print(F(" R"));
    p->println();
  }
  void printIRSendUsage(Print *p) {
    p->print(F("Send with: IrSender.sendNEC(0x")); p->print(decodedIRData.address, HEX);
    p->print(F(", 0x")); p->print(decodedIRData.command, HEX); p->println(F(", <numberOfRepeats>);"));
  }
  void printIRResultRawFormatted(Print *p, bool = true) { printIRResultShort(p); }
  void compensateAndPrintIRResultAsCArray(Print *p, bool = true) { printIRResultShort(p); }

 private:
  uint8_t _pin = 2, _fbPin = LED_BUILTIN;
  bool _fb = false, _on = false, _pending = false;
  static uint32_t reverse32(uint32_t v) { uint32_t r = 0; for (int i = 0; i < 32; i++) { r = (r << 1) | (v & 1); v >>= 1; } return r; }
  bool poll() {
    if (_pending) return true;
    if (!_on) return false;
    int32_t f[4];
    if (!host_ir_read(_pin, f)) return false;
    decodedIRData.protocol = NEC;
    decodedIRData.address = (uint16_t)f[0];
    decodedIRData.command = (uint16_t)f[1];
    decodedIRData.decodedRawData = (uint32_t)f[3];
    decodedIRData.numberOfBits = f[2] ? 0 : 32;
    decodedIRData.flags = f[2] ? IRDATA_FLAGS_IS_REPEAT : IRDATA_FLAGS_EMPTY;
    decodedIRData.extra = 0;
    _pending = true;
    if (_fb) digitalWrite(_fbPin, HIGH);
    return true;
  }
};

// emisión: las tramas NEC salen por el emisor IR del circuito (KY-005) y las oyen los receptores
// del mismo micro; el resto de protocolos no llegan a ningún receptor
#ifndef IR_SEND_PIN
#define IR_SEND_PIN 3
#endif
class IRsend {
 public:
  uint8_t _pin = IR_SEND_PIN;
  void begin() { pinMode(_pin, OUTPUT); }
  void begin(int pin, bool = false, int = 0) { _pin = pin; pinMode(pin, OUTPUT); }
  void begin(bool, uint8_t) {}
  void setSendPin(uint8_t pin) { _pin = pin; }
  void enableIROut(uint32_t) {}
  void sendNEC(uint16_t addr, uint8_t cmd, int_fast8_t repeats = 0) { host_ir_send(_pin, addr, cmd, repeats); delay(68 + 108 * repeats); }
  void sendNEC(uint32_t data, uint8_t) {   // API antigua: dato de 32 bits MSB primero
    uint32_t r = 0; for (int k = 0; k < 32; k++) if (data & (1UL << k)) r |= 1UL << (31 - k);
    host_ir_send(_pin, r & 0xFFFF, (r >> 16) & 0xFF, 0); delay(68);
  }
  void sendNECRaw(uint32_t raw, int_fast8_t repeats = 0) { host_ir_send(_pin, raw & 0xFFFF, (raw >> 16) & 0xFF, repeats); delay(68 + 108 * repeats); }
  void sendSony(uint16_t, uint8_t, int_fast8_t = 0, uint8_t = 12) {}
  void sendSamsung(uint16_t, uint16_t, int_fast8_t = 0) {}
  void sendRC5(uint8_t, uint8_t, int_fast8_t = 0, bool = true) {}
  void sendRaw(const uint16_t *, uint_fast16_t, uint_fast8_t) {}
};
// IRremote 2.x
class IRsendLegacy : public IRsend {};

static IRrecv IrReceiver;
static IRsend IrSender;
