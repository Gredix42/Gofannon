// FreeRTOS del simulador: cada tarea creada con xTaskCreate* es un hilo real
// (pthreads → en el navegador, un Web Worker con la memoria compartida).
// Colas, semáforos y mutex son reales y bloquean como en el ESP32.
// Las prioridades y el núcleo (core 0/1) se aceptan pero no se aplican.
#pragma once
#include <stdint.h>
#include <stddef.h>

typedef int32_t BaseType_t;
typedef uint32_t UBaseType_t;
typedef uint32_t TickType_t;
typedef void (*TaskFunction_t)(void *);
typedef void *TaskHandle_t;
typedef void *QueueHandle_t;
typedef void *SemaphoreHandle_t;

#define pdTRUE 1
#define pdFALSE 0
#define pdPASS 1
#define pdFAIL 0
#define errQUEUE_FULL 0
#define errQUEUE_EMPTY 0
#define portMAX_DELAY 0xffffffffUL
#define portTICK_PERIOD_MS 1
#define portTICK_RATE_MS 1
#define configTICK_RATE_HZ 1000
#define configMAX_PRIORITIES 25
#define pdMS_TO_TICKS(ms) ((TickType_t)(ms))
#define tskIDLE_PRIORITY 0
#define tskNO_AFFINITY 0x7fffffff
#define portYIELD_FROM_ISR(...)
#define portENTER_CRITICAL(m)
#define portEXIT_CRITICAL(m)
#define portENTER_CRITICAL_ISR(m)
#define portEXIT_CRITICAL_ISR(m)
#define taskENTER_CRITICAL(m)
#define taskEXIT_CRITICAL(m)
#define portMUX_INITIALIZER_UNLOCKED 0
typedef int portMUX_TYPE;
#define xPortGetCoreID() 1
