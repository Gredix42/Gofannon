// MFRC522 (miguelbalboa) para el simulador: UID, autenticación con clave A/B y lectura/escritura
// de bloques MIFARE Classic. Habla con el RC522 del circuito por SPI con los mismos registros y
// órdenes que la librería real (el cifrado Crypto1 lo hace el chip, así que no hace falta aquí).
#pragma once
#include "Arduino.h"
#include "SPI.h"

class MFRC522 {
 public:
  enum PCD_Register : uint8_t {
    CommandReg = 0x01 << 1, ComIEnReg = 0x02 << 1, DivIEnReg = 0x03 << 1, ComIrqReg = 0x04 << 1, DivIrqReg = 0x05 << 1,
    ErrorReg = 0x06 << 1, Status1Reg = 0x07 << 1, Status2Reg = 0x08 << 1, FIFODataReg = 0x09 << 1, FIFOLevelReg = 0x0A << 1,
    WaterLevelReg = 0x0B << 1, ControlReg = 0x0C << 1, BitFramingReg = 0x0D << 1, CollReg = 0x0E << 1, ModeReg = 0x11 << 1,
    TxModeReg = 0x12 << 1, RxModeReg = 0x13 << 1, TxControlReg = 0x14 << 1, TxASKReg = 0x15 << 1, CRCResultRegH = 0x21 << 1,
    CRCResultRegL = 0x22 << 1, ModWidthReg = 0x24 << 1, RFCfgReg = 0x26 << 1, TModeReg = 0x2A << 1, TPrescalerReg = 0x2B << 1,
    TReloadRegH = 0x2C << 1, TReloadRegL = 0x2D << 1, VersionReg = 0x37 << 1
  };
  enum PCD_Command : uint8_t { PCD_Idle = 0x00, PCD_Mem = 0x01, PCD_CalcCRC = 0x03, PCD_Transmit = 0x04, PCD_Receive = 0x08, PCD_Transceive = 0x0C, PCD_MFAuthent = 0x0E, PCD_SoftReset = 0x0F };
  enum PCD_RxGain : uint8_t { RxGain_18dB = 0x00 << 4, RxGain_23dB = 0x01 << 4, RxGain_33dB = 0x04 << 4, RxGain_38dB = 0x05 << 4, RxGain_43dB = 0x06 << 4, RxGain_48dB = 0x07 << 4, RxGain_min = 0x00 << 4, RxGain_avg = 0x04 << 4, RxGain_max = 0x07 << 4 };
  enum PICC_Command : uint8_t { PICC_CMD_REQA = 0x26, PICC_CMD_WUPA = 0x52, PICC_CMD_CT = 0x88, PICC_CMD_SEL_CL1 = 0x93, PICC_CMD_SEL_CL2 = 0x95, PICC_CMD_SEL_CL3 = 0x97, PICC_CMD_HLTA = 0x50,
    PICC_CMD_MF_AUTH_KEY_A = 0x60, PICC_CMD_MF_AUTH_KEY_B = 0x61, PICC_CMD_MF_READ = 0x30, PICC_CMD_MF_WRITE = 0xA0 };
  enum PICC_Type : uint8_t { PICC_TYPE_UNKNOWN, PICC_TYPE_ISO_14443_4, PICC_TYPE_ISO_18092, PICC_TYPE_MIFARE_MINI, PICC_TYPE_MIFARE_1K, PICC_TYPE_MIFARE_4K, PICC_TYPE_MIFARE_UL, PICC_TYPE_MIFARE_PLUS, PICC_TYPE_MIFARE_DESFIRE, PICC_TYPE_TNP3XXX, PICC_TYPE_NOT_COMPLETE = 0xff };
  enum StatusCode : uint8_t { STATUS_OK, STATUS_ERROR, STATUS_COLLISION, STATUS_TIMEOUT, STATUS_NO_ROOM, STATUS_INTERNAL_ERROR, STATUS_INVALID, STATUS_CRC_WRONG, STATUS_MIFARE_NACK = 0xff };
  typedef struct { uint8_t size; uint8_t uidByte[10]; uint8_t sak; } Uid;
  typedef struct { uint8_t keyByte[6]; } MIFARE_Key;
  static constexpr uint8_t UNUSED_PIN = UINT8_MAX;
  Uid uid;

  MFRC522() : MFRC522(SS, UNUSED_PIN) {}
  MFRC522(uint8_t rst) : MFRC522(SS, rst) {}
  MFRC522(uint8_t ss, uint8_t rst) : _ss(ss), _rst(rst) {}

  void PCD_Init() {
    pinMode(_ss, OUTPUT); digitalWrite(_ss, HIGH);
    if (_rst != UNUSED_PIN) { pinMode(_rst, OUTPUT); digitalWrite(_rst, LOW); delayMicroseconds(2); digitalWrite(_rst, HIGH); delay(50); }
    else PCD_Reset();
    PCD_WriteRegister(TxModeReg, 0x00); PCD_WriteRegister(RxModeReg, 0x00); PCD_WriteRegister(ModWidthReg, 0x26);
    PCD_WriteRegister(TModeReg, 0x80); PCD_WriteRegister(TPrescalerReg, 0xA9); PCD_WriteRegister(TReloadRegH, 0x03); PCD_WriteRegister(TReloadRegL, 0xE8);
    PCD_WriteRegister(TxASKReg, 0x40); PCD_WriteRegister(ModeReg, 0x3D);
    PCD_AntennaOn();
  }
  void PCD_Init(uint8_t ss, uint8_t rst) { _ss = ss; _rst = rst; PCD_Init(); }
  void PCD_Reset() { PCD_WriteRegister(CommandReg, PCD_SoftReset); delay(50); }
  void PCD_AntennaOn() { uint8_t v = PCD_ReadRegister(TxControlReg); if ((v & 0x03) != 0x03) PCD_WriteRegister(TxControlReg, v | 0x03); }
  void PCD_AntennaOff() { PCD_ClearRegisterBitMask(TxControlReg, 0x03); }
  void PCD_SetAntennaGain(uint8_t m) {}
  uint8_t PCD_GetAntennaGain() { return RxGain_max; }
  bool PCD_PerformSelfTest() { return true; }
  void PCD_SoftPowerDown() {}
  void PCD_SoftPowerUp() {}

  void PCD_WriteRegister(PCD_Register reg, uint8_t value) {
    SPI.beginTransaction(SPISettings(4000000, MSBFIRST, SPI_MODE0));
    digitalWrite(_ss, LOW); SPI.transfer(reg & 0x7E); SPI.transfer(value); digitalWrite(_ss, HIGH);
    SPI.endTransaction();
  }
  void PCD_WriteRegister(PCD_Register reg, uint8_t count, uint8_t *values) {
    digitalWrite(_ss, LOW); SPI.transfer(reg & 0x7E); for (uint8_t i = 0; i < count; i++) SPI.transfer(values[i]); digitalWrite(_ss, HIGH);
  }
  uint8_t PCD_ReadRegister(PCD_Register reg) {
    digitalWrite(_ss, LOW); SPI.transfer(0x80 | reg); uint8_t v = SPI.transfer(0); digitalWrite(_ss, HIGH);
    return v;
  }
  void PCD_ReadRegister(PCD_Register reg, uint8_t count, uint8_t *values, uint8_t rxAlign = 0) {
    if (!count) return;
    uint8_t address = 0x80 | reg, index = 0;
    digitalWrite(_ss, LOW);
    count--;
    SPI.transfer(address);
    while (index < count) { values[index++] = SPI.transfer(address); }
    values[index] = SPI.transfer(0);
    digitalWrite(_ss, HIGH);
  }
  void PCD_SetRegisterBitMask(PCD_Register reg, uint8_t mask) { PCD_WriteRegister(reg, PCD_ReadRegister(reg) | mask); }
  void PCD_ClearRegisterBitMask(PCD_Register reg, uint8_t mask) { PCD_WriteRegister(reg, PCD_ReadRegister(reg) & ~mask); }

  StatusCode PCD_CalculateCRC(uint8_t *data, uint8_t length, uint8_t *result) {
    PCD_WriteRegister(CommandReg, PCD_Idle);
    PCD_WriteRegister(DivIrqReg, 0x04);
    PCD_WriteRegister(FIFOLevelReg, 0x80);
    PCD_WriteRegister(FIFODataReg, length, data);
    PCD_WriteRegister(CommandReg, PCD_CalcCRC);
    uint32_t deadline = millis() + 89;
    do {
      if (PCD_ReadRegister(DivIrqReg) & 0x04) {
        PCD_WriteRegister(CommandReg, PCD_Idle);
        result[0] = PCD_ReadRegister(CRCResultRegL);
        result[1] = PCD_ReadRegister(CRCResultRegH);
        return STATUS_OK;
      }
    } while ((int32_t)(millis() - deadline) < 0);
    return STATUS_TIMEOUT;
  }
  StatusCode PCD_TransceiveData(uint8_t *sendData, uint8_t sendLen, uint8_t *backData, uint8_t *backLen, uint8_t *validBits = nullptr, uint8_t rxAlign = 0, bool checkCRC = false) {
    return PCD_CommunicateWithPICC(PCD_Transceive, 0x30, sendData, sendLen, backData, backLen, validBits, rxAlign, checkCRC);
  }
  StatusCode PCD_CommunicateWithPICC(uint8_t command, uint8_t waitIRq, uint8_t *sendData, uint8_t sendLen, uint8_t *backData = nullptr, uint8_t *backLen = nullptr, uint8_t *validBits = nullptr, uint8_t rxAlign = 0, bool checkCRC = false) {
    uint8_t txLastBits = validBits ? *validBits : 0;
    uint8_t bitFraming = (rxAlign << 4) + txLastBits;
    PCD_WriteRegister(CommandReg, PCD_Idle);
    PCD_WriteRegister(ComIrqReg, 0x7F);
    PCD_WriteRegister(FIFOLevelReg, 0x80);
    PCD_WriteRegister(FIFODataReg, sendLen, sendData);
    PCD_WriteRegister(BitFramingReg, bitFraming);
    PCD_WriteRegister(CommandReg, command);
    if (command == PCD_Transceive) PCD_SetRegisterBitMask(BitFramingReg, 0x80);
    uint32_t deadline = millis() + 36;
    bool completed = false;
    do {
      uint8_t n = PCD_ReadRegister(ComIrqReg);
      if (n & waitIRq) { completed = true; break; }
      if (n & 0x01) return STATUS_TIMEOUT;
    } while ((int32_t)(millis() - deadline) < 0);
    if (!completed) return STATUS_TIMEOUT;
    uint8_t errorRegValue = PCD_ReadRegister(ErrorReg);
    if (errorRegValue & 0x13) return STATUS_ERROR;
    uint8_t _validBits = 0;
    if (backData && backLen) {
      uint8_t n = PCD_ReadRegister(FIFOLevelReg);
      if (n > *backLen) return STATUS_NO_ROOM;
      *backLen = n;
      PCD_ReadRegister(FIFODataReg, n, backData, rxAlign);
      _validBits = PCD_ReadRegister(ControlReg) & 0x07;
      if (validBits) *validBits = _validBits;
    }
    if (errorRegValue & 0x08) return STATUS_COLLISION;
    if (backData && backLen && checkCRC) {
      if (*backLen == 1 && _validBits == 4) return STATUS_MIFARE_NACK;   // un NAK de MIFARE Classic
      if (*backLen < 3) return STATUS_CRC_WRONG;
      uint8_t c[2];
      if (PCD_CalculateCRC(backData, *backLen - 2, c) != STATUS_OK) return STATUS_TIMEOUT;
      if (backData[*backLen - 2] != c[0] || backData[*backLen - 1] != c[1]) return STATUS_CRC_WRONG;
    }
    return STATUS_OK;
  }

  StatusCode PICC_RequestA(uint8_t *bufferATQA, uint8_t *bufferSize) { return PICC_REQA_or_WUPA(PICC_CMD_REQA, bufferATQA, bufferSize); }
  StatusCode PICC_WakeupA(uint8_t *bufferATQA, uint8_t *bufferSize) { return PICC_REQA_or_WUPA(PICC_CMD_WUPA, bufferATQA, bufferSize); }
  StatusCode PICC_REQA_or_WUPA(uint8_t command, uint8_t *bufferATQA, uint8_t *bufferSize) {
    if (!bufferATQA || *bufferSize < 2) return STATUS_NO_ROOM;
    PCD_ClearRegisterBitMask(CollReg, 0x80);
    uint8_t validBits = 7;
    StatusCode s = PCD_TransceiveData(&command, 1, bufferATQA, bufferSize, &validBits);
    if (s != STATUS_OK) return s;
    if (*bufferSize != 2 || validBits != 0) return STATUS_ERROR;
    return STATUS_OK;
  }
  bool PICC_IsNewCardPresent() {
    uint8_t buf[2]; uint8_t size = sizeof(buf);
    PCD_WriteRegister(TxModeReg, 0x00); PCD_WriteRegister(RxModeReg, 0x00); PCD_WriteRegister(ModWidthReg, 0x26);
    StatusCode r = PICC_RequestA(buf, &size);
    return r == STATUS_OK || r == STATUS_COLLISION;
  }
  bool PICC_ReadCardSerial() { return PICC_Select(&uid) == STATUS_OK; }
  StatusCode PICC_Select(Uid *u, uint8_t validBits = 0) {
    uint8_t buf[9], back[5], backLen = 5, vb = 0;
    buf[0] = PICC_CMD_SEL_CL1; buf[1] = 0x20;
    StatusCode s = PCD_TransceiveData(buf, 2, back, &backLen, &vb);
    if (s != STATUS_OK) return s;
    if (backLen != 5 || (back[0] ^ back[1] ^ back[2] ^ back[3]) != back[4]) return STATUS_ERROR;
    buf[1] = 0x70;
    for (int i = 0; i < 5; i++) buf[2 + i] = back[i];
    s = PCD_CalculateCRC(buf, 7, &buf[7]);
    if (s != STATUS_OK) return s;
    uint8_t sak[3], sakLen = 3; vb = 0;
    s = PCD_TransceiveData(buf, 9, sak, &sakLen, &vb);
    if (s != STATUS_OK) return s;
    if (sakLen != 3 || vb != 0) return STATUS_ERROR;
    uint8_t c[2];
    if (PCD_CalculateCRC(sak, 1, c) != STATUS_OK) return STATUS_TIMEOUT;
    if (c[0] != sak[1] || c[1] != sak[2]) return STATUS_CRC_WRONG;
    u->size = 4;
    for (int i = 0; i < 4; i++) u->uidByte[i] = back[i];
    u->sak = sak[0];
    return STATUS_OK;
  }
  StatusCode PICC_HaltA() {
    uint8_t buf[4] = {PICC_CMD_HLTA, 0};
    StatusCode r = PCD_CalculateCRC(buf, 2, &buf[2]);
    if (r != STATUS_OK) return r;
    r = PCD_TransceiveData(buf, sizeof(buf), nullptr, nullptr);
    if (r == STATUS_TIMEOUT) return STATUS_OK;
    if (r == STATUS_OK) return STATUS_ERROR;
    return r;
  }
  void PCD_StopCrypto1() { PCD_ClearRegisterBitMask(Status2Reg, 0x08); }
  StatusCode PCD_Authenticate(uint8_t command, uint8_t blockAddr, MIFARE_Key *key, Uid *u) {
    uint8_t sendData[12];
    sendData[0] = command; sendData[1] = blockAddr;
    for (uint8_t i = 0; i < 6; i++) sendData[2 + i] = key->keyByte[i];
    for (uint8_t i = 0; i < 4; i++) sendData[8 + i] = u->uidByte[i + u->size - 4];
    return PCD_CommunicateWithPICC(PCD_MFAuthent, 0x10, sendData, sizeof(sendData));
  }
  StatusCode MIFARE_Read(uint8_t blockAddr, uint8_t *buffer, uint8_t *bufferSize) {
    if (!buffer || *bufferSize < 18) return STATUS_NO_ROOM;
    buffer[0] = PICC_CMD_MF_READ; buffer[1] = blockAddr;
    StatusCode r = PCD_CalculateCRC(buffer, 2, &buffer[2]);
    if (r != STATUS_OK) return r;
    return PCD_TransceiveData(buffer, 4, buffer, bufferSize, nullptr, 0, true);
  }
  StatusCode MIFARE_Write(uint8_t blockAddr, uint8_t *buffer, uint8_t bufferSize) {
    if (!buffer || bufferSize < 16) return STATUS_INVALID;
    uint8_t cmdBuffer[2] = { PICC_CMD_MF_WRITE, blockAddr };
    StatusCode r = PCD_MIFARE_Transceive(cmdBuffer, 2);
    if (r != STATUS_OK) return r;
    return PCD_MIFARE_Transceive(buffer, 16);
  }
  StatusCode PCD_MIFARE_Transceive(uint8_t *sendData, uint8_t sendLen, bool acceptTimeout = false) {
    uint8_t cmdBuffer[18];
    if (!sendData || sendLen > 16) return STATUS_INVALID;
    memcpy(cmdBuffer, sendData, sendLen);
    StatusCode r = PCD_CalculateCRC(cmdBuffer, sendLen, &cmdBuffer[sendLen]);
    if (r != STATUS_OK) return r;
    sendLen += 2;
    uint8_t cmdBufferSize = sizeof(cmdBuffer), validBits = 0;
    r = PCD_CommunicateWithPICC(PCD_Transceive, 0x30, cmdBuffer, sendLen, cmdBuffer, &cmdBufferSize, &validBits);
    if (acceptTimeout && r == STATUS_TIMEOUT) return STATUS_OK;
    if (r != STATUS_OK) return r;
    if (cmdBufferSize != 1 || validBits != 4) return STATUS_ERROR;
    if (cmdBuffer[0] != 0x0A) return STATUS_MIFARE_NACK;
    return STATUS_OK;
  }
  static void MIFARE_SetAccessBits(uint8_t *accessBitBuffer, uint8_t g0, uint8_t g1, uint8_t g2, uint8_t g3) {
    uint8_t c1 = ((g3 & 4) << 1) | ((g2 & 4) << 0) | ((g1 & 4) >> 1) | ((g0 & 4) >> 2);
    uint8_t c2 = ((g3 & 2) << 2) | ((g2 & 2) << 1) | ((g1 & 2) << 0) | ((g0 & 2) >> 1);
    uint8_t c3 = ((g3 & 1) << 3) | ((g2 & 1) << 2) | ((g1 & 1) << 1) | ((g0 & 1) << 0);
    accessBitBuffer[0] = (~c2 & 0xF) << 4 | (~c1 & 0xF);
    accessBitBuffer[1] = c1 << 4 | (~c3 & 0xF);
    accessBitBuffer[2] = c3 << 4 | c2;
  }
  void PICC_DumpMifareClassicSectorToSerial(Uid *u, MIFARE_Key *key, uint8_t sector) {
    uint8_t first = sector * 4, buffer[18], size;
    StatusCode s = PCD_Authenticate(PICC_CMD_MF_AUTH_KEY_A, first + 3, key, u);
    if (s != STATUS_OK) { Serial.print(F("PCD_Authenticate() failed: ")); Serial.println(GetStatusCodeName(s)); return; }
    for (int8_t b = 3; b >= 0; b--) {
      uint8_t blockAddr = first + b;
      if (b == 3) { if (sector < 10) Serial.print(F("   ")); else Serial.print(F("  ")); Serial.print(sector); Serial.print(F("   ")); }
      else Serial.print(F("       "));
      if (blockAddr < 10) Serial.print(F("   ")); else Serial.print(F("  "));
      Serial.print(blockAddr); Serial.print(F("  "));
      size = sizeof(buffer);
      s = MIFARE_Read(blockAddr, buffer, &size);
      if (s != STATUS_OK) { Serial.print(F("MIFARE_Read() failed: ")); Serial.println(GetStatusCodeName(s)); continue; }
      for (uint8_t i = 0; i < 16; i++) { Serial.print(buffer[i] < 0x10 ? F(" 0") : F(" ")); Serial.print(buffer[i], HEX); if ((i % 4) == 3) Serial.print(F(" ")); }
      Serial.println();
    }
  }
  void PICC_DumpMifareClassicToSerial(Uid *u, PICC_Type, MIFARE_Key *key) {
    Serial.println(F("Sector Block   0  1  2  3   4  5  6  7   8  9 10 11  12 13 14 15  AccessBits"));
    for (int8_t i = 15; i >= 0; i--) PICC_DumpMifareClassicSectorToSerial(u, key, i);
    PICC_HaltA();
    PCD_StopCrypto1();
  }

  static PICC_Type PICC_GetType(uint8_t sak) {
    sak &= 0x7F;
    switch (sak) {
      case 0x04: return PICC_TYPE_NOT_COMPLETE;
      case 0x09: return PICC_TYPE_MIFARE_MINI;
      case 0x08: return PICC_TYPE_MIFARE_1K;
      case 0x18: return PICC_TYPE_MIFARE_4K;
      case 0x00: return PICC_TYPE_MIFARE_UL;
      case 0x10: case 0x11: return PICC_TYPE_MIFARE_PLUS;
      case 0x01: return PICC_TYPE_TNP3XXX;
      case 0x20: return PICC_TYPE_ISO_14443_4;
      case 0x40: return PICC_TYPE_ISO_18092;
      default: return PICC_TYPE_UNKNOWN;
    }
  }
  static const __FlashStringHelper *PICC_GetTypeName(PICC_Type t) {
    switch (t) {
      case PICC_TYPE_MIFARE_1K: return F("MIFARE 1KB");
      case PICC_TYPE_MIFARE_4K: return F("MIFARE 4KB");
      case PICC_TYPE_MIFARE_MINI: return F("MIFARE Mini, 320 bytes");
      case PICC_TYPE_MIFARE_UL: return F("MIFARE Ultralight or Ultralight C");
      case PICC_TYPE_MIFARE_PLUS: return F("MIFARE Plus");
      case PICC_TYPE_ISO_14443_4: return F("PICC compliant with ISO/IEC 14443-4");
      case PICC_TYPE_NOT_COMPLETE: return F("SAK indicates UID is not complete.");
      default: return F("Unknown type");
    }
  }
  static const __FlashStringHelper *GetStatusCodeName(StatusCode c) {
    switch (c) {
      case STATUS_OK: return F("Success.");
      case STATUS_TIMEOUT: return F("Timeout in communication.");
      case STATUS_COLLISION: return F("Collision detected.");
      case STATUS_CRC_WRONG: return F("The CRC_A does not match.");
      case STATUS_MIFARE_NACK: return F("A MIFARE PICC responded with NAK.");
      case STATUS_NO_ROOM: return F("A buffer is not big enough.");
      case STATUS_INVALID: return F("Invalid argument.");
      default: return F("Error in communication.");
    }
  }
  void PCD_DumpVersionToSerial() {
    uint8_t v = PCD_ReadRegister(VersionReg);
    Serial.print(F("Firmware Version: 0x")); Serial.print(v, HEX);
    if (v == 0x92) Serial.println(F(" = v2.0"));
    else if (v == 0x91) Serial.println(F(" = v1.0"));
    else Serial.println(F(" = (unknown)"));
    if (v == 0x00 || v == 0xFF) Serial.println(F("WARNING: Communication failure, is the MFRC522 properly connected?"));
  }
  void PICC_DumpDetailsToSerial(Uid *u) {
    Serial.print(F("Card UID:"));
    for (uint8_t i = 0; i < u->size; i++) { Serial.print(u->uidByte[i] < 0x10 ? F(" 0") : F(" ")); Serial.print(u->uidByte[i], HEX); }
    Serial.println();
    Serial.print(F("Card SAK: ")); if (u->sak < 0x10) Serial.print(F("0")); Serial.println(u->sak, HEX);
    Serial.print(F("PICC type: ")); Serial.println(PICC_GetTypeName(PICC_GetType(u->sak)));
  }
  void PICC_DumpToSerial(Uid *u) {
    PICC_DumpDetailsToSerial(u);
    MIFARE_Key key;
    for (uint8_t i = 0; i < 6; i++) key.keyByte[i] = 0xFF;
    PICC_Type t = PICC_GetType(u->sak);
    if (t == PICC_TYPE_MIFARE_1K || t == PICC_TYPE_MIFARE_MINI || t == PICC_TYPE_MIFARE_4K) PICC_DumpMifareClassicToSerial(u, t, &key);
    else PICC_HaltA();
    Serial.println();
  }

 private:
  uint8_t _ss, _rst;
};
