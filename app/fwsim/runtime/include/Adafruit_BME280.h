// Adafruit_BME280 para el simulador (misma API; lee el BME280 del circuito por I2C).
#pragma once
#include "Adafruit_Sensor.h"
#include "fwsim_bmx280.h"
#include "SPI.h"

#define BME280_ADDRESS (0x77)
#define BME280_ADDRESS_ALTERNATE (0x76)

class Adafruit_BME280 : public FwsimBMx280 {
 public:
  enum sensor_sampling { SAMPLING_NONE = 0, SAMPLING_X1, SAMPLING_X2, SAMPLING_X4, SAMPLING_X8, SAMPLING_X16 };
  enum sensor_mode { MODE_SLEEP = 0, MODE_FORCED = 1, MODE_NORMAL = 3 };
  enum sensor_filter { FILTER_OFF = 0, FILTER_X2, FILTER_X4, FILTER_X8, FILTER_X16 };
  enum standby_duration { STANDBY_MS_0_5 = 0, STANDBY_MS_10 = 6, STANDBY_MS_20 = 7, STANDBY_MS_62_5 = 1,
                          STANDBY_MS_125 = 2, STANDBY_MS_250 = 3, STANDBY_MS_500 = 4, STANDBY_MS_1000 = 5 };
  Adafruit_BME280() {}
  Adafruit_BME280(int8_t cspin, SPIClass * = nullptr) {}
  bool begin(uint8_t addr = BME280_ADDRESS, TwoWire *w = &Wire) { return beginCommon(addr, w, 0x60, true); }
  void setSampling(sensor_mode = MODE_NORMAL, sensor_sampling = SAMPLING_X16, sensor_sampling = SAMPLING_X16,
                   sensor_sampling = SAMPLING_X16, sensor_filter = FILTER_OFF, standby_duration = STANDBY_MS_0_5) {}
  bool takeForcedMeasurement() { return true; }
};
