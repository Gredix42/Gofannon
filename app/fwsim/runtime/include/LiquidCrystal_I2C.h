// LiquidCrystal_I2C (la de Frank de Brabander / johnrickman) para el simulador. Manda por
// I2C los mismos bytes que la original al PCF8574 de la mochila (RS = P0, RW = P1, EN = P2,
// luz = P3, D4-D7 = P4-P7); el LCD del circuito los interpreta como un HD44780.
#pragma once
#include "Arduino.h"
#include "Wire.h"
#include "Print.h"

#define LCD_CLEARDISPLAY 0x01
#define LCD_RETURNHOME 0x02
#define LCD_ENTRYMODESET 0x04
#define LCD_DISPLAYCONTROL 0x08
#define LCD_CURSORSHIFT 0x10
#define LCD_FUNCTIONSET 0x20
#define LCD_SETCGRAMADDR 0x40
#define LCD_SETDDRAMADDR 0x80
#define LCD_ENTRYRIGHT 0x00
#define LCD_ENTRYLEFT 0x02
#define LCD_ENTRYSHIFTINCREMENT 0x01
#define LCD_ENTRYSHIFTDECREMENT 0x00
#define LCD_DISPLAYON 0x04
#define LCD_DISPLAYOFF 0x00
#define LCD_CURSORON 0x02
#define LCD_CURSOROFF 0x00
#define LCD_BLINKON 0x01
#define LCD_BLINKOFF 0x00
#define LCD_DISPLAYMOVE 0x08
#define LCD_CURSORMOVE 0x00
#define LCD_MOVERIGHT 0x04
#define LCD_MOVELEFT 0x00
#define LCD_8BITMODE 0x10
#define LCD_4BITMODE 0x00
#define LCD_2LINE 0x08
#define LCD_1LINE 0x00
#define LCD_5x10DOTS 0x04
#define LCD_5x8DOTS 0x00
#define LCD_BACKLIGHT 0x08
#define LCD_NOBACKLIGHT 0x00
#define En 0x04
#define Rw 0x02
#define Rs 0x01

class LiquidCrystal_I2C : public Print {
 public:
  LiquidCrystal_I2C(uint8_t addr, uint8_t cols, uint8_t rows, uint8_t charsize = LCD_5x8DOTS)
      : _addr(addr), _cols(cols), _rows(rows), _charsize(charsize) {}

  void init() { initPriv(); }
  void begin() { initPriv(); }
  void begin(uint8_t cols, uint8_t rows, uint8_t charsize = LCD_5x8DOTS) {
    _cols = cols; _rows = rows; _charsize = charsize;
    initPriv();
  }
  void clear() { command(LCD_CLEARDISPLAY); delayMicroseconds(2000); }
  void home() { command(LCD_RETURNHOME); delayMicroseconds(2000); }
  void setCursor(uint8_t col, uint8_t row) {
    static const int offs[] = {0x00, 0x40, 0x14, 0x54};
    if (row >= _rows) row = _rows - 1;
    command(LCD_SETDDRAMADDR | (col + offs[row & 3]));
  }
  void noDisplay() { _ctl &= ~LCD_DISPLAYON; command(LCD_DISPLAYCONTROL | _ctl); }
  void display() { _ctl |= LCD_DISPLAYON; command(LCD_DISPLAYCONTROL | _ctl); }
  void noCursor() { _ctl &= ~LCD_CURSORON; command(LCD_DISPLAYCONTROL | _ctl); }
  void cursor() { _ctl |= LCD_CURSORON; command(LCD_DISPLAYCONTROL | _ctl); }
  void noBlink() { _ctl &= ~LCD_BLINKON; command(LCD_DISPLAYCONTROL | _ctl); }
  void blink() { _ctl |= LCD_BLINKON; command(LCD_DISPLAYCONTROL | _ctl); }
  void cursor_on() { cursor(); }
  void cursor_off() { noCursor(); }
  void blink_on() { blink(); }
  void blink_off() { noBlink(); }
  void scrollDisplayLeft() { command(LCD_CURSORSHIFT | LCD_DISPLAYMOVE | LCD_MOVELEFT); }
  void scrollDisplayRight() { command(LCD_CURSORSHIFT | LCD_DISPLAYMOVE | LCD_MOVERIGHT); }
  void leftToRight() { _mode |= LCD_ENTRYLEFT; command(LCD_ENTRYMODESET | _mode); }
  void rightToLeft() { _mode &= ~LCD_ENTRYLEFT; command(LCD_ENTRYMODESET | _mode); }
  void autoscroll() { _mode |= LCD_ENTRYSHIFTINCREMENT; command(LCD_ENTRYMODESET | _mode); }
  void noAutoscroll() { _mode &= ~LCD_ENTRYSHIFTINCREMENT; command(LCD_ENTRYMODESET | _mode); }
  void createChar(uint8_t loc, const uint8_t charmap[]) {
    loc &= 0x7;
    command(LCD_SETCGRAMADDR | (loc << 3));
    for (int i = 0; i < 8; i++) write(charmap[i]);
  }
  void createChar(uint8_t loc, const char *charmap) { createChar(loc, (const uint8_t *)charmap); }
  void noBacklight() { _bl = LCD_NOBACKLIGHT; expanderWrite(0); }
  void backlight() { _bl = LCD_BACKLIGHT; expanderWrite(0); }
  void setBacklight(uint8_t on) { on ? backlight() : noBacklight(); }
  bool getBacklight() { return _bl == LCD_BACKLIGHT; }
  void printLeft() { leftToRight(); }
  void printRight() { rightToLeft(); }
  void load_custom_character(uint8_t n, uint8_t *rows) { createChar(n, rows); }
  void printstr(const char *s) { print(s); }
  void command(uint8_t v) { send(v, 0); }
  size_t write(uint8_t v) override { send(v, Rs); return 1; }
  size_t write(int v) { return write((uint8_t)v); }   // lcd.write(0) para los caracteres propios
  using Print::write;

 private:
  void initPriv() {
    Wire.begin();
    _fn = LCD_4BITMODE | LCD_1LINE | LCD_5x8DOTS;
    if (_rows > 1) _fn |= LCD_2LINE;
    if (_charsize && _rows == 1) _fn |= LCD_5x10DOTS;
    delay(50);
    expanderWrite(_bl);
    delay(1000);
    write4bits(0x03 << 4); delayMicroseconds(4500);
    write4bits(0x03 << 4); delayMicroseconds(4500);
    write4bits(0x03 << 4); delayMicroseconds(150);
    write4bits(0x02 << 4);
    command(LCD_FUNCTIONSET | _fn);
    _ctl = LCD_DISPLAYON | LCD_CURSOROFF | LCD_BLINKOFF;
    display();
    clear();
    _mode = LCD_ENTRYLEFT | LCD_ENTRYSHIFTDECREMENT;
    command(LCD_ENTRYMODESET | _mode);
    home();
  }
  void send(uint8_t v, uint8_t mode) {
    write4bits((v & 0xf0) | mode);
    write4bits(((v << 4) & 0xf0) | mode);
  }
  void write4bits(uint8_t v) { expanderWrite(v); pulseEnable(v); }
  void expanderWrite(uint8_t d) {
    Wire.beginTransmission(_addr);
    Wire.write((uint8_t)(d | _bl));
    Wire.endTransmission();
  }
  void pulseEnable(uint8_t d) {
    expanderWrite(d | En);
    delayMicroseconds(1);
    expanderWrite(d & ~En);
    delayMicroseconds(50);
  }
  uint8_t _addr, _cols, _rows, _charsize;
  uint8_t _fn = 0, _ctl = 0, _mode = 0, _bl = LCD_BACKLIGHT;
};
