// I2S del simulador: las muestras pasan por el códec simulado (volumen y silencio del
// ES8311) y se envían al host, que las reproduce en el navegador. write() bloquea al
// ritmo de la frecuencia de muestreo, como el DMA real.
#pragma once
#include "Arduino.h"

typedef enum { I2S_MODE_STD, I2S_MODE_TDM, I2S_MODE_PDM_TX, I2S_MODE_PDM_RX } i2s_mode_t;
typedef enum { I2S_DATA_BIT_WIDTH_8BIT = 8, I2S_DATA_BIT_WIDTH_16BIT = 16, I2S_DATA_BIT_WIDTH_24BIT = 24, I2S_DATA_BIT_WIDTH_32BIT = 32 } i2s_data_bit_width_t;
typedef enum { I2S_SLOT_MODE_MONO = 1, I2S_SLOT_MODE_STEREO = 2 } i2s_slot_mode_t;
typedef enum { I2S_STD_SLOT_LEFT = 1, I2S_STD_SLOT_RIGHT = 2, I2S_STD_SLOT_BOTH = 3 } i2s_std_slot_mask_t;

// Ganancia del códec (0 = silencio). La fija el ES8311 simulado según sus registros.
float fwsimCodecGain();

class I2SClass : public Stream {
 public:
  void setPins(int bclk, int ws, int dout, int din = -1, int mclk = -1) {}
  bool begin(i2s_mode_t mode, uint32_t rate, i2s_data_bit_width_t bits, i2s_slot_mode_t ch, int8_t mask = -1) {
    _rate = rate; _bits = bits; _ch = ch; _ok = true; return true;
  }
  bool end() { _ok = false; return true; }
  size_t write(uint8_t) override { return 1; }
  size_t write(const uint8_t *buf, size_t n) override;
  using Print::write;
  int available() override { return 0; }
  int read() override { return -1; }
  int peek() override { return -1; }
  void flush() override {}

 private:
  uint32_t _rate = 16000;
  int _bits = 16, _ch = 2;
  bool _ok = false;
};
