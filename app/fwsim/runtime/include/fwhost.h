// Interfaz entre el firmware compilado y el simulador (navegador o PC).
// En WebAssembly estas funciones son importaciones del módulo "env" que implementa
// fwworker.js; en la compilación nativa de pruebas las implementa host_native.cpp.
#pragma once
#include <stdint.h>
#include <stddef.h>

#ifdef __wasm__
#define FWHOST_IMPORT(name) __attribute__((import_module("env"), import_name(#name)))
#else
#define FWHOST_IMPORT(name)
#endif

#ifdef __cplusplus
extern "C" {
#endif

// tiempo
FWHOST_IMPORT(host_now_ms) double host_now_ms(void);          // ms desde el arranque (con decimales)
FWHOST_IMPORT(host_sleep_ms) void host_sleep_ms(double ms);   // bloquea (Atomics.wait en el worker)
FWHOST_IMPORT(host_epoch) double host_epoch(void);            // segundos UNIX (reloj RTC)
FWHOST_IMPORT(host_set_epoch) void host_set_epoch(double s);

// serie
FWHOST_IMPORT(host_serial_write) void host_serial_write(const uint8_t *buf, int len);
FWHOST_IMPORT(host_serial_read) int host_serial_read(uint8_t *buf, int max);   // no bloquea

// pantalla
FWHOST_IMPORT(host_fb_flush) void host_fb_flush(const uint16_t *fb, int x, int y, int w, int h);
FWHOST_IMPORT(host_set_brightness) void host_set_brightness(int level);       // 0..255

// entradas: táctil, GPIO y energía
FWHOST_IMPORT(host_touch) int host_touch(int16_t *x, int16_t *y);             // 1 = pulsado
FWHOST_IMPORT(host_gpio_read) int host_gpio_read(int pin);
FWHOST_IMPORT(host_gpio_write) void host_gpio_write(int pin, int value);
FWHOST_IMPORT(host_irq_take) int host_irq_take(int pin);                     // 1 = flanco pendiente (se consume)
FWHOST_IMPORT(host_irq_config) void host_irq_config(int pin, int mode);      // 0 nada, 1 subida, 2 bajada, 3 ambos
FWHOST_IMPORT(host_pin_mode) void host_pin_mode(int pin, int mode);          // 0 entrada, 1 salida, 2 pull-up, 3 pull-down, 4 drenador abierto
// bus I2C hacia el circuito (pantallas y otros chips cableados a SDA/SCL)
FWHOST_IMPORT(host_i2c_write) int host_i2c_write(int addr, const uint8_t *data, int n);  // 0 = ACK, 2 = NACK
FWHOST_IMPORT(host_i2c_read) int host_i2c_read(int addr, uint8_t *out, int n);         // bytes leídos (0 = NACK)
// tiras WS2812B: bytes tal como salen por el cable (GRB...) al hacer show()
// SPI: un byte por MOSI, devuelve el de MISO (0xFF si ningún dispositivo tiene CS a LOW)
// UART hacia módulos del circuito, identificados por el pin del micro
FWHOST_IMPORT(host_uart_avail) int host_uart_avail(int rxPin);
FWHOST_IMPORT(host_uart_read) int host_uart_read(int rxPin);
FWHOST_IMPORT(host_uart_peek) int host_uart_peek(int rxPin);
FWHOST_IMPORT(host_uart_write) void host_uart_write(int txPin, const uint8_t *data, int n);
// ¿hay un módulo microSD con ese CS en el circuito?
FWHOST_IMPORT(host_sd_present) int host_sd_present(int cs);
// receptor IR del circuito en ese pin: si hay una trama recibida entera, out = {dirección, orden, repetición, crudo}
FWHOST_IMPORT(host_ir_read) int host_ir_read(int pin, int32_t *out);
FWHOST_IMPORT(host_ir_send) int host_ir_send(int pin, int addr, int cmd, int repeats);
FWHOST_IMPORT(host_spi_transfer) int host_spi_transfer(int b);
// bloque de bytes por SPI (keep = 1: se guarda lo recibido en el mismo búfer)
FWHOST_IMPORT(host_spi_block) void host_spi_block(uint8_t *buf, int n, int keep);
FWHOST_IMPORT(host_neopixel) void host_neopixel(int pin, const uint8_t *data, int n);
FWHOST_IMPORT(host_pwm) void host_pwm(int pin, int duty16, double freq);     // duty 0..65535; < 0 = sin PWM
FWHOST_IMPORT(host_tone) void host_tone(int pin, double freq, double ms);    // ms <= 0: sin fin; freq <= 0: para
FWHOST_IMPORT(host_analog_read) int host_analog_read(int pin);               // mV en el pin (-1 si no hay dato)
// what: 0 USB conectado, 1 batería conectada, 2 tensión de batería (mV), 3 cargando,
//       4 pulsación corta de PWR pendiente (se consume al leerla), 5 tensión VBUS (mV)
FWHOST_IMPORT(host_power) int host_power(int what);

// tarjeta SD virtual (rutas absolutas tipo "/mons/p001.bin")
FWHOST_IMPORT(host_file_size) int host_file_size(const char *path);           // -1 si no existe, -2 si es carpeta
FWHOST_IMPORT(host_file_read) int host_file_read(const char *path, uint8_t *buf, int max);
FWHOST_IMPORT(host_file_write) int host_file_write(const char *path, const uint8_t *buf, int len);
FWHOST_IMPORT(host_file_mkdir) int host_file_mkdir(const char *path);
FWHOST_IMPORT(host_file_remove) int host_file_remove(const char *path);
FWHOST_IMPORT(host_file_list) int host_file_list(const char *path, char *out, int max);   // nombres separados por \n

// NVS (Preferences): un único bloque serializado
FWHOST_IMPORT(host_nvs_load) int host_nvs_load(uint8_t *buf, int max);
FWHOST_IMPORT(host_nvs_save) void host_nvs_save(const uint8_t *buf, int len);

// audio (I2S): muestras PCM 16 bits intercaladas
FWHOST_IMPORT(host_audio) void host_audio(const int16_t *samples, int frames, int channels, int rate);

FWHOST_IMPORT(host_restart) void host_restart(void);

#ifdef __cplusplus
}
#endif
