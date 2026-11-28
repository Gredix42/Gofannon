// MPU6050 (i2cdevlib de jrowberg / Electronic Cats) para el simulador: lo más usado.
#pragma once
#include "fwsim_i2creg.h"

#define MPU6050_DEFAULT_ADDRESS 0x68
#define MPU6050_ADDRESS_AD0_LOW 0x68
#define MPU6050_ADDRESS_AD0_HIGH 0x69
#define MPU6050_ACCEL_FS_2 0x00
#define MPU6050_ACCEL_FS_4 0x01
#define MPU6050_ACCEL_FS_8 0x02
#define MPU6050_ACCEL_FS_16 0x03
#define MPU6050_GYRO_FS_250 0x00
#define MPU6050_GYRO_FS_500 0x01
#define MPU6050_GYRO_FS_1000 0x02
#define MPU6050_GYRO_FS_2000 0x03

class MPU6050 {
 public:
  MPU6050(uint8_t addr = MPU6050_DEFAULT_ADDRESS, void * = nullptr) { _r.addr = addr; }
  void initialize() { _r.write8(0x6B, 0x01); _r.write8(0x1B, 0); _r.write8(0x1C, 0); }
  bool testConnection() { return _r.read8(0x75) == 0x68; }
  uint8_t getDeviceID() { return _r.read8(0x75) >> 1; }
  void setSleepEnabled(bool s) { _r.write8(0x6B, s ? 0x41 : 0x01); }
  void setFullScaleAccelRange(uint8_t r) { _r.write8(0x1C, r << 3); }
  void setFullScaleGyroRange(uint8_t r) { _r.write8(0x1B, r << 3); }
  uint8_t getFullScaleAccelRange() { return (_r.read8(0x1C) >> 3) & 3; }
  uint8_t getFullScaleGyroRange() { return (_r.read8(0x1B) >> 3) & 3; }
  void setXAccelOffset(int16_t) {}
  void setYAccelOffset(int16_t) {}
  void setZAccelOffset(int16_t) {}
  void setXGyroOffset(int16_t) {}
  void setYGyroOffset(int16_t) {}
  void setZGyroOffset(int16_t) {}
  void CalibrateAccel(uint8_t = 15) {}
  void CalibrateGyro(uint8_t = 15) {}
  void PrintActiveOffsets() {}
  void getMotion6(int16_t *ax, int16_t *ay, int16_t *az, int16_t *gx, int16_t *gy, int16_t *gz) {
    uint8_t b[14] = {0};
    _r.read(0x3B, b, 14);
    *ax = (b[0] << 8) | b[1]; *ay = (b[2] << 8) | b[3]; *az = (b[4] << 8) | b[5];
    *gx = (b[8] << 8) | b[9]; *gy = (b[10] << 8) | b[11]; *gz = (b[12] << 8) | b[13];
  }
  void getAcceleration(int16_t *x, int16_t *y, int16_t *z) { int16_t a, b, c; getMotion6(x, y, z, &a, &b, &c); }
  void getRotation(int16_t *x, int16_t *y, int16_t *z) { int16_t a, b, c; getMotion6(&a, &b, &c, x, y, z); }
  int16_t getAccelerationX() { return (int16_t)_r.read16BE(0x3B); }
  int16_t getAccelerationY() { return (int16_t)_r.read16BE(0x3D); }
  int16_t getAccelerationZ() { return (int16_t)_r.read16BE(0x3F); }
  int16_t getTemperature() { return (int16_t)_r.read16BE(0x41); }
  int16_t getRotationX() { return (int16_t)_r.read16BE(0x43); }
  int16_t getRotationY() { return (int16_t)_r.read16BE(0x45); }
  int16_t getRotationZ() { return (int16_t)_r.read16BE(0x47); }
 private:
  FwsimI2CReg _r;
};
