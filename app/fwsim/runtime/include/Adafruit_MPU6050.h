// Adafruit_MPU6050 para el simulador (misma API; lee el MPU-6050 del circuito por I2C).
#pragma once
#include "Adafruit_Sensor.h"
#include "fwsim_i2creg.h"

#define MPU6050_I2CADDR_DEFAULT 0x68
#define MPU6050_DEVICE_ID 0x68

typedef enum { MPU6050_RANGE_2_G = 0, MPU6050_RANGE_4_G, MPU6050_RANGE_8_G, MPU6050_RANGE_16_G } mpu6050_accel_range_t;
typedef enum { MPU6050_RANGE_250_DEG = 0, MPU6050_RANGE_500_DEG, MPU6050_RANGE_1000_DEG, MPU6050_RANGE_2000_DEG } mpu6050_gyro_range_t;
typedef enum { MPU6050_BAND_260_HZ = 0, MPU6050_BAND_184_HZ, MPU6050_BAND_94_HZ, MPU6050_BAND_44_HZ,
               MPU6050_BAND_21_HZ, MPU6050_BAND_10_HZ, MPU6050_BAND_5_HZ } mpu6050_bandwidth_t;
typedef enum { MPU6050_HIGHPASS_DISABLE = 0 } mpu6050_highpass_t;

class Adafruit_MPU6050 {
 public:
  bool begin(uint8_t addr = MPU6050_I2CADDR_DEFAULT, TwoWire *w = &Wire, int32_t sensorID = 0) {
    _r.w = w ? w : &Wire; _r.addr = addr;
    _r.w->begin();
    if (!_r.probe() || _r.read8(0x75) != MPU6050_DEVICE_ID) return false;
    _r.write8(0x6B, 0x80);   // reinicio
    delay(100);
    _r.write8(0x6B, 0x01);   // reloj del giroscopio X, despierto
    setAccelerometerRange(MPU6050_RANGE_2_G);
    setGyroRange(MPU6050_RANGE_500_DEG);
    setFilterBandwidth(MPU6050_BAND_260_HZ);
    delay(10);
    return true;
  }
  void setAccelerometerRange(mpu6050_accel_range_t r) { _ar = r; _r.write8(0x1C, r << 3); }
  mpu6050_accel_range_t getAccelerometerRange() { return (mpu6050_accel_range_t)((_r.read8(0x1C) >> 3) & 3); }
  void setGyroRange(mpu6050_gyro_range_t r) { _gr = r; _r.write8(0x1B, r << 3); }
  mpu6050_gyro_range_t getGyroRange() { return (mpu6050_gyro_range_t)((_r.read8(0x1B) >> 3) & 3); }
  void setFilterBandwidth(mpu6050_bandwidth_t b) { _r.write8(0x1A, b); }
  mpu6050_bandwidth_t getFilterBandwidth() { return (mpu6050_bandwidth_t)(_r.read8(0x1A) & 7); }
  void setHighPassFilter(mpu6050_highpass_t) {}
  void setMotionDetectionThreshold(uint8_t) {}
  void setMotionDetectionDuration(uint8_t) {}
  void setInterruptPinLatch(bool) {}
  void setInterruptPinPolarity(bool) {}
  void setMotionInterrupt(bool) {}
  bool getMotionInterruptStatus() { return false; }
  void enableSleep(bool s) { _r.write8(0x6B, s ? 0x41 : 0x01); }
  void reset() { _r.write8(0x6B, 0x80); delay(100); }
  bool getEvent(sensors_event_t *accel, sensors_event_t *gyro, sensors_event_t *temp) {
    uint8_t b[14];
    if (!_r.read(0x3B, b, 14)) return false;
    auto s16 = [&](int i) { return (int16_t)((b[i] << 8) | b[i + 1]); };
    static const float AS[] = {16384, 8192, 4096, 2048}, GS[] = {131, 65.5f, 32.8f, 16.4f};
    const float as = AS[_ar & 3], gs = GS[_gr & 3];
    uint32_t t = millis();
    if (accel) {
      memset(accel, 0, sizeof *accel);
      accel->type = SENSOR_TYPE_ACCELEROMETER; accel->timestamp = t;
      accel->acceleration.x = s16(0) / as * SENSORS_GRAVITY_STANDARD;
      accel->acceleration.y = s16(2) / as * SENSORS_GRAVITY_STANDARD;
      accel->acceleration.z = s16(4) / as * SENSORS_GRAVITY_STANDARD;
    }
    if (temp) {
      memset(temp, 0, sizeof *temp);
      temp->type = SENSOR_TYPE_AMBIENT_TEMPERATURE; temp->timestamp = t;
      temp->temperature = s16(6) / 340.0f + 36.53f;
    }
    if (gyro) {
      memset(gyro, 0, sizeof *gyro);
      gyro->type = SENSOR_TYPE_GYROSCOPE; gyro->timestamp = t;
      gyro->gyro.x = s16(8) / gs * SENSORS_DPS_TO_RADS;
      gyro->gyro.y = s16(10) / gs * SENSORS_DPS_TO_RADS;
      gyro->gyro.z = s16(12) / gs * SENSORS_DPS_TO_RADS;
    }
    return true;
  }
 private:
  FwsimI2CReg _r;
  int _ar = 0, _gr = 1;
};
