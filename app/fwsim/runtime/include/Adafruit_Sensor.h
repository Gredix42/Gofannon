// Adafruit Unified Sensor (lo que usan Adafruit_MPU6050, BME280...): tipos de evento.
#pragma once
#include "Arduino.h"

#define SENSORS_GRAVITY_STANDARD 9.80665F
#define SENSORS_GRAVITY_EARTH 9.80665F
#define SENSORS_DPS_TO_RADS 0.017453293F
#define SENSORS_RADS_TO_DPS 57.29577793F
#define SENSORS_PRESSURE_SEALEVELHPA 1013.25F
#define SENSORS_GRAVITY_MOON 1.6F
#define SENSORS_GRAVITY_SUN 275.0F
#define SENSORS_MAGFIELD_EARTH_MAX 60.0F
#define SENSORS_MAGFIELD_EARTH_MIN 30.0F
#define SENSORS_GAUSS_TO_MICROTESLA 100

typedef enum {
  SENSOR_TYPE_ACCELEROMETER = 1, SENSOR_TYPE_MAGNETIC_FIELD = 2, SENSOR_TYPE_ORIENTATION = 3,
  SENSOR_TYPE_GYROSCOPE = 4, SENSOR_TYPE_LIGHT = 5, SENSOR_TYPE_PRESSURE = 6, SENSOR_TYPE_PROXIMITY = 8,
  SENSOR_TYPE_GRAVITY = 9, SENSOR_TYPE_LINEAR_ACCELERATION = 10, SENSOR_TYPE_ROTATION_VECTOR = 11,
  SENSOR_TYPE_RELATIVE_HUMIDITY = 12, SENSOR_TYPE_AMBIENT_TEMPERATURE = 13,
} sensors_type_t;

typedef struct {
  union { float v[3]; struct { float x, y, z; }; struct { float roll, pitch, heading; }; };
  int8_t status;
  uint8_t reserved[3];
} sensors_vec_t;

typedef struct {
  int32_t version, sensor_id, type, reserved0, timestamp;
  union {
    float data[4];
    sensors_vec_t acceleration, magnetic, orientation, gyro;
    float temperature, distance, light, pressure, relative_humidity, current, voltage;
  };
} sensors_event_t;

typedef struct {
  char name[12];
  int32_t version, sensor_id, type;
  float max_value, min_value, resolution;
  int32_t min_delay;
} sensor_t;

class Adafruit_Sensor {
 public:
  virtual ~Adafruit_Sensor() {}
  virtual void enableAutoRange(bool) {}
  virtual bool getEvent(sensors_event_t *) = 0;
  virtual void getSensor(sensor_t *) = 0;
  void printSensorDetails() {}
};
