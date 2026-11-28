// Adafruit_BMP280 para el simulador (misma API; lee el BMP280 del circuito por I2C).
#pragma once
#include "Adafruit_Sensor.h"
#include "fwsim_bmx280.h"
#include "SPI.h"

#define BMP280_ADDRESS (0x77)
#define BMP280_ADDRESS_ALT (0x76)
#define BMP280_CHIPID (0x58)

class Adafruit_BMP280 : public FwsimBMx280 {
 public:
  enum sensor_sampling { SAMPLING_NONE = 0, SAMPLING_X1, SAMPLING_X2, SAMPLING_X4, SAMPLING_X8, SAMPLING_X16 };
  enum sensor_mode { MODE_SLEEP = 0, MODE_FORCED = 1, MODE_NORMAL = 3, MODE_SOFT_RESET_CODE = 0xB6 };
  enum sensor_filter { FILTER_OFF = 0, FILTER_X2, FILTER_X4, FILTER_X8, FILTER_X16 };
  enum standby_duration { STANDBY_MS_1 = 0, STANDBY_MS_63, STANDBY_MS_125, STANDBY_MS_250, STANDBY_MS_500,
                          STANDBY_MS_1000, STANDBY_MS_2000, STANDBY_MS_4000 };
  Adafruit_BMP280(TwoWire *w = &Wire) : _w(w) {}
  Adafruit_BMP280(int8_t cspin, SPIClass * = nullptr) : _w(&Wire) {}
  bool begin(uint8_t addr = BMP280_ADDRESS, uint8_t chipid = BMP280_CHIPID) { return beginCommon(addr, _w, chipid, false); }
  void setSampling(sensor_mode = MODE_NORMAL, sensor_sampling = SAMPLING_X16, sensor_sampling = SAMPLING_X16,
                   sensor_filter = FILTER_OFF, standby_duration = STANDBY_MS_1) {}
  bool takeForcedMeasurement() { return true; }
  uint8_t getStatus() { return 0; }
 private:
  TwoWire *_w;
};
