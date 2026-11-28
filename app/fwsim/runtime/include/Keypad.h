// Librería Keypad del simulador, compatible con la de Mark Stanley y Alexander Brevig
// (la más usada para teclados de membrana). Barre las columnas como salidas en LOW y lee
// las filas con INPUT_PULLUP, igual que la original.
#pragma once
#include "Arduino.h"

#define makeKeymap(x) ((char *)x)
#define NO_KEY '\0'
typedef char KeypadEvent;
enum KeyState { IDLE, PRESSED, HOLD, RELEASED };

class Keypad {
 public:
  Keypad(char *keymap, byte *rowPins, byte *colPins, byte numRows, byte numCols)
      : _map(keymap), _rows(rowPins), _cols(colPins), _nr(numRows), _nc(numCols) {
    for (byte r = 0; r < _nr; r++) pinMode(_rows[r], INPUT_PULLUP);
    for (byte c = 0; c < _nc; c++) pinMode(_cols[c], INPUT);
  }
  void begin(char *keymap) { _map = keymap; }
  char getKey() {
    if (!scanIfDue()) return NO_KEY;
    return _state == PRESSED && _changed ? _key : NO_KEY;
  }
  bool getKeys() { return scanIfDue() && _changed; }
  KeyState getState() { scanIfDue(); return _state; }
  bool keyStateChanged() { return _changed; }
  char waitForKey() {
    char k;
    while ((k = getKey()) == NO_KEY) delay(1);
    return k;
  }
  bool isPressed(char k) { scanIfDue(); return _key == k && (_state == PRESSED || _state == HOLD); }
  void setDebounceTime(unsigned int ms) { _debounce = ms < 1 ? 1 : ms; }
  void setHoldTime(unsigned int ms) { _hold = ms; }
  void addEventListener(void (*listener)(char)) { _listener = listener; }
  char key() { return _key; }

 private:
  bool scanIfDue() {
    unsigned long now = millis();
    if (now - _lastScan < _debounce) return false;
    _lastScan = now;
    char found = NO_KEY;
    for (byte c = 0; c < _nc; c++) {
      pinMode(_cols[c], OUTPUT);
      digitalWrite(_cols[c], LOW);
      for (byte r = 0; r < _nr; r++) {
        if (!digitalRead(_rows[r]) && found == NO_KEY) found = _map[r * _nc + c];
      }
      digitalWrite(_cols[c], HIGH);
      pinMode(_cols[c], INPUT);
    }
    _changed = false;
    if (found != NO_KEY) {
      if (_state == IDLE || _state == RELEASED || found != _key) {
        _key = found; _state = PRESSED; _since = now; _changed = true;
      } else if (_state == PRESSED && now - _since > _hold) {
        _state = HOLD; _changed = true;
      }
    } else if (_state == PRESSED || _state == HOLD) {
      _state = RELEASED; _changed = true;
    } else if (_state == RELEASED) {
      _state = IDLE; _changed = true;
    }
    if (_changed && _listener) _listener(_key);
    return true;
  }
  char *_map;
  byte *_rows, *_cols;
  byte _nr, _nc;
  char _key = NO_KEY;
  KeyState _state = IDLE;
  bool _changed = false;
  unsigned long _lastScan = 0, _since = 0;
  unsigned int _debounce = 10, _hold = 500;
  void (*_listener)(char) = nullptr;
};
