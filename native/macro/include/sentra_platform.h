#ifndef SENTRA_PLATFORM_H
#define SENTRA_PLATFORM_H
#include "sentra_macro.h"
#ifdef __cplusplus
extern "C" {
#endif

/* Private adapter ABI used by the Rust execution engine. It deliberately
 * contains no scheduling, playback state, image matching, or ownership policy. */
typedef struct SPWindowInfo {
    uint64_t window;
    uint32_t exists;
    uint32_t focused;
    uint32_t minimized;
    int32_t x;
    int32_t y;
    uint32_t width;
    uint32_t height;
    uint32_t reserved;
} SPWindowInfo;

/* Event kinds and USB HID keys match SMActionKind for input events 1..6.
 * Button indices here are zero based; the public SMAction uses 1..3. */
typedef struct SPInputEvent {
    uint32_t kind;
    uint32_t key;
    double x;
    double y;
    uint32_t button;
    int32_t scroll_x;
    int32_t scroll_y;
    uint32_t reserved;
    uint64_t timestamp_us;
} SPInputEvent;
typedef void (*SPRecordCallback)(void *opaque, const SPInputEvent *event);

/* request_permissions=1 is reserved for an explicit user permission action. */
SM_API int sp_capabilities(uint32_t request_permissions, SMCapabilities *out);
SM_API int sp_inspect(SMTarget target, SPWindowInfo *out, char *error, size_t capacity);
/* Explicit user action only; target.window must identify the exact window. */
SM_API int sp_focus(SMTarget target, char *error, size_t capacity);
SM_API int sp_send(SMTarget target, const SPInputEvent *event, char *error, size_t capacity);
SM_API int sp_release(SMTarget target, const SPInputEvent *event, char *error, size_t capacity);
/* A NULL pixels query only inspects geometry. Capturing occurs with a buffer.
 * On a resize error metadata and required are updated for a fresh retry. */
SM_API int sp_capture(SMTarget target, SMFrame *out, uint8_t *pixels,
    size_t pixel_capacity, size_t *required, char *error, size_t error_capacity);
/* The callback must return normally and must not synchronously call recording
 * controls. sp_record_stop disables new callbacks and waits for in-flight calls;
 * the caller may then release opaque. Events are borrowed for the callback. */
SM_API int sp_record_begin(SMTarget target, SPRecordCallback callback, void *opaque,
    char *error, size_t capacity);
SM_API void sp_record_stop(void);
SM_API int sp_emergency_requested(void);
SM_API uint64_t sp_monotonic_us(void);
SM_API void sp_shutdown(void);

#ifdef __cplusplus
}
#endif
#endif
