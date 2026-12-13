#ifndef SENTRA_MACRO_H
#define SENTRA_MACRO_H
#include <stddef.h>
#include <stdint.h>
#if defined(_WIN32)
# ifdef SENTRA_MACRO_BUILD
#  define SM_API __declspec(dllexport)
# else
#  define SM_API __declspec(dllimport)
# endif
#else
# define SM_API __attribute__((visibility("default")))
#endif
#ifdef __cplusplus
extern "C" {
#endif
/* ABI 1. Keys are physical USB HID keyboard usages. Mouse coordinates are
 * target-window client pixels. Buttons use 1=left, 2=right, 3=middle. API delivery is not proof of game acceptance. */
#define SM_ABI_VERSION 1u
#define SM_MAX_ACTIONS 100000u
#define SM_ERROR_CAPACITY 512u
#define SM_MAX_HOTBAR_RULES 8u
#define SM_HOTBAR_TAP_MS 80u

typedef struct SMTarget { int32_t pid; uint32_t reserved; uint64_t window; } SMTarget;
typedef struct SMCapabilities {
    uint32_t abi_version;
    uint32_t focused_input;
    uint32_t recording;
    uint32_t capture;
    uint32_t accessibility_permission;
    uint32_t screen_recording_permission;
    uint32_t input_monitoring_permission;
    uint32_t background_input;
    uint32_t minimized_input;
    uint32_t physical_input_isolation;
    uint32_t emergency_hook;
    uint32_t reserved;
    char backend[64];
} SMCapabilities;

enum SMActionKind { SM_DELAY=0, SM_KEY_DOWN=1, SM_KEY_UP=2,
    SM_MOUSE_MOVE=3, SM_MOUSE_DOWN=4, SM_MOUSE_UP=5, SM_SCROLL=6,
    SM_WAIT_IMAGE=7, SM_IF_IMAGE=8,
    /* Production Gather boundaries. Begin uses client x/y. Both are zero-time. */
    SM_BEGIN_TOOL_CLICKS=9, SM_END_TOOL_CLICKS=10,
    /* Private to generated, one-pass Gather playback. A checkpoint's code is
     * elapsed authored Gather ms. A tap uses HID code and a zero-based rule
     * index in x. Neither includes route, image capture, or paused wall time. */
    SM_GATHER_CHECKPOINT=11, SM_GATHER_HOTBAR_TAP=12 };
typedef struct SMAction {
    uint32_t kind;
    uint32_t code;
    int32_t x;
    int32_t y;
    uint32_t delay_ms;
    uint32_t duration_ms;
    uint64_t template_id;
    double threshold;
    uint32_t skip_count;
    /* SM_IF_IMAGE bit0 skips when matched. Default skips when absent. */
    uint32_t reserved;
} SMAction;

enum SMState { SM_IDLE=0, SM_RUNNING=1, SM_PAUSED=2, SM_COMPLETED=3,
    SM_STOPPED=4, SM_RECORDING=5, SM_ERROR=6 };
enum SMControl { SM_PAUSE=1, SM_RESUME=2, SM_STOP=3, SM_RELEASE_ALL=4 };
typedef struct SMStatus {
    uint64_t context_id;
    SMTarget target;
    uint32_t state;
    uint32_t action_index;
    uint64_t completed_loops;
    uint64_t dispatched_events;
    uint64_t elapsed_ms;
    uint32_t held_keys;
    uint32_t held_buttons;
    int32_t cursor_x;
    int32_t cursor_y;
    uint32_t focused;
    uint32_t minimized;
    uint32_t exists;
    uint32_t recording_actions;
    uint32_t width;
    uint32_t height;
    char message[512];
} SMStatus;
typedef struct SMGatherProgress {
    uint32_t elapsed_ms;
    /* Zero, or the authored end of the last successfully submitted down edge
     * per rule. An interrupted tap can be up to 80ms beyond elapsed_ms. */
    uint32_t after_tap_ms[SM_MAX_HOTBAR_RULES];
} SMGatherProgress;
typedef struct SMFrame {
    uint32_t width;
    uint32_t height;
    uint32_t stride;
    uint32_t reserved;
    uint64_t timestamp_ns;
    uint64_t window;
} SMFrame;

SM_API uint32_t sm_abi_version(void);
SM_API int sm_capabilities(SMCapabilities *out);
/* Only call in direct response to a user choosing Grant permissions. */
SM_API int sm_request_permissions(SMCapabilities *out);
SM_API uint64_t sm_context_create(SMTarget target, char *error, size_t error_capacity);
SM_API int sm_context_destroy(uint64_t context, char *error, size_t error_capacity);
/* Additive ABI 1 entry point. Call only for an explicit user Start/focus action.
 * Restores and activates the context's exact window, then verifies foreground
 * focus. Does not request permissions, send input, or start playback. */
SM_API int sm_focus(uint64_t context, char *error, size_t error_capacity);
/* loops == 0 repeats until stopped. speed must be in [0.1, 10.0]. */
SM_API int sm_start(uint64_t context, const SMAction *actions, size_t count,
    uint32_t loops, double speed, char *error, size_t error_capacity);
SM_API int sm_control(uint64_t context, uint32_t command, char *error, size_t error_capacity);
SM_API void sm_emergency_stop(void);
SM_API void sm_shutdown(void);
SM_API int sm_status(uint64_t context, SMStatus *out, char *error, size_t error_capacity);
/* Optional additive ABI 1 query. Cumulative timed playback waits with nonzero
 * delivered W/A/S/D direction, across batches. Excludes paused/nonmovement waits; this is
 * commanded-input time, not evidence that the game moved the character. */
SM_API int sm_movement_time(uint64_t context, uint64_t *out_ms, char *error, size_t error_capacity);
/* Additive ABI 1 query; the snapshot is reset by each successful sm_start.
 * Read before replacing the batch. Submission is not proof of item use. */
SM_API int sm_gather_progress(uint64_t context, SMGatherProgress *out, char *error, size_t error_capacity);
SM_API int sm_record_begin(uint64_t context, char *error, size_t error_capacity);
/* Call with actions=NULL to query size. This query also ends recording safely. */
SM_API int sm_record_end(uint64_t context, SMAction *actions, size_t capacity,
    size_t *count, char *error, size_t error_capacity);
/* Query buffer size by passing pixels=NULL. Capture only occurs with a real buffer. */
SM_API int sm_capture(uint64_t context, SMFrame *frame, uint8_t *pixels,
    size_t capacity, size_t *required, char *error, size_t error_capacity);
SM_API uint64_t sm_template_create(const uint8_t *bgra, uint32_t width,
    uint32_t height, uint32_t stride, char *error, size_t error_capacity);
SM_API void sm_template_destroy(uint64_t template_id);
SM_API int sm_template_match(uint64_t context, uint64_t template_id,
    int32_t x, int32_t y, double *score, SMFrame *frame,
    char *error, size_t error_capacity);
#ifdef __cplusplus
}
#endif
#endif
