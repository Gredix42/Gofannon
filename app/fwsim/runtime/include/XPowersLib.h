// AXP2101 simulado: lee el estado de alimentación de la placa 3D (USB, batería, PWR).
#pragma once
#include "Arduino.h"
#include "Wire.h"

#define AXP2101_SLAVE_ADDRESS 0x34
#define XPOWERS_AXP2101_CHG_VOL_4V2 4
#define XPOWERS_AXP2101_CHG_VOL_4V1 3
#define XPOWERS_AXP2101_CHG_VOL_4V35 5
#define XPOWERS_AXP2101_CHG_CUR_100MA 4
#define XPOWERS_AXP2101_CHG_CUR_200MA 8
#define XPOWERS_AXP2101_CHG_CUR_500MA 11
#define XPOWERS_AXP2101_CHG_CUR_1000MA 16
#define XPOWERS_POWEROFF_4S 0
#define XPOWERS_POWEROFF_6S 1
#define XPOWERS_POWEROFF_8S 2
#define XPOWERS_POWEROFF_10S 3
#define XPOWERS_AXP2101_ALL_IRQ 0xFFFFFFFFFFFFULL
#define XPOWERS_AXP2101_PKEY_SHORT_IRQ (1ULL << 11)
#define XPOWERS_AXP2101_PKEY_LONG_IRQ (1ULL << 10)

typedef enum {
  XPOWERS_AXP2101_CHG_TRI_STATE,
  XPOWERS_AXP2101_CHG_PRE_STATE,
  XPOWERS_AXP2101_CHG_CC_STATE,
  XPOWERS_AXP2101_CHG_CV_STATE,
  XPOWERS_AXP2101_CHG_DONE_STATE,
  XPOWERS_AXP2101_CHG_STOP_STATE,
} xpowers_chg_status_t;

class XPowersPMU {
 public:
  bool begin(TwoWire &w, uint8_t addr, int sda, int scl) { return true; }
  bool init() { return true; }
  // medidas
  bool enableBattDetection() { return true; }
  bool enableBattVoltageMeasure() { return true; }
  bool enableVbusVoltageMeasure() { return true; }
  bool enableSystemVoltageMeasure() { return true; }
  bool enableTemperatureMeasure() { return true; }
  bool isBatteryConnect() { return host_power(1) != 0; }
  uint16_t getBattVoltage() { return host_power(1) ? (uint16_t)host_power(2) : 0; }
  int getBatteryPercent() {
    if (!host_power(1)) return -1;
    int mv = host_power(2);
    int p = (mv - 3300) * 100 / (4150 - 3300);
    return p < 0 ? 0 : (p > 100 ? 100 : p);
  }
  uint16_t getVbusVoltage() { return (uint16_t)host_power(5); }
  uint16_t getSystemVoltage() { return 3300; }
  bool isVbusIn() { return host_power(0) != 0; }
  bool isVbusGood() { return isVbusIn(); }
  bool isCharging() { return host_power(3) != 0; }
  bool isDischarge() { return !isCharging() && isBatteryConnect(); }
  bool isStandby() { return !isCharging(); }
  xpowers_chg_status_t getChargerStatus() {
    if (!isVbusIn() || !isBatteryConnect()) return XPOWERS_AXP2101_CHG_STOP_STATE;
    if (!isCharging()) return XPOWERS_AXP2101_CHG_DONE_STATE;
    return getBattVoltage() >= 4150 ? XPOWERS_AXP2101_CHG_CV_STATE : XPOWERS_AXP2101_CHG_CC_STATE;
  }
  // cargador y raíles
  bool setChargeTargetVoltage(uint8_t) { return true; }
  bool setChargerConstantCurr(uint8_t) { return true; }
  bool enableCellbatteryCharge() { return true; }
  bool disableCellbatteryCharge() { return true; }
  bool setBLDO1Voltage(uint16_t) { return true; }
  bool enableBLDO1() { return true; }
  bool disableBLDO1() { return true; }
  bool setBLDO2Voltage(uint16_t) { return true; }
  bool enableBLDO2() { return true; }
  bool setALDO1Voltage(uint16_t) { return true; }
  bool enableALDO1() { return true; }
  bool setALDO2Voltage(uint16_t) { return true; }
  bool enableALDO2() { return true; }
  bool setALDO3Voltage(uint16_t) { return true; }
  bool enableALDO3() { return true; }
  bool setALDO4Voltage(uint16_t) { return true; }
  bool enableALDO4() { return true; }
  bool setDC1Voltage(uint16_t) { return true; }
  bool enableDC1() { return true; }
  void shutdown() { host_restart(); }
  // botón PWR
  bool setPowerKeyPressOffTime(uint8_t) { return true; }
  bool setPowerKeyPressOnTime(uint8_t) { return true; }
  bool disableIRQ(uint64_t) { return true; }
  bool enableIRQ(uint64_t) { return true; }
  void clearIrqStatus() { _pkeyShort = false; }
  uint64_t getIrqStatus() {
    if (host_power(4)) _pkeyShort = true;
    return _pkeyShort ? XPOWERS_AXP2101_PKEY_SHORT_IRQ : 0;
  }
  bool isPekeyShortPressIrq() { return _pkeyShort; }
  bool isPekeyLongPressIrq() { return false; }
  bool isVbusInsertIrq() { return false; }
  bool isVbusRemoveIrq() { return false; }

 private:
  bool _pkeyShort = false;
};
typedef XPowersPMU XPowersAXP2101;
