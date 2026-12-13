#ifndef SENTRA_INFERENCE_H
#define SENTRA_INFERENCE_H
#include "sentra_macro.h"
#ifdef __cplusplus
extern "C" {
#endif
#define SM_MAX_DETECTIONS 512u
/* Coordinates refer to the original captured window pixels. Each returned
 * result retains client identity and the original acquisition timestamp. */
typedef struct SMDetection {
    uint64_t client_id;
    uint64_t timestamp_ns;
    uint32_t class_id;
    float confidence;
    float x;
    float y;
    float width;
    float height;
} SMDetection;
typedef struct SMInferenceFrame {
    uint64_t client_id;
    uint64_t timestamp_ns;
    uint64_t inference_us;
    uint32_t source_width;
    uint32_t source_height;
    uint32_t truncated;
    uint32_t reserved;
} SMInferenceFrame;
/* Zero means the library was built without ONNX Runtime. */
SM_API int sm_inference_available(void);
/* The supplied SHA-256 is verified by the native loader. Models are shared by
 * verified digest. Inputs must be float32 NCHW, one image, three RGB channels.
 * Output supports YOLO BCN or BNC with 4+classes, or 5+classes when objectness=1.
 * No model is bundled, downloaded, or claimed to recognize BSS. */
SM_API uint64_t sm_model_load(const char *path, const char *sha256,
    uint32_t input_width, uint32_t input_height, uint32_t classes,
    uint32_t objectness, float confidence, float nms,
    char *error, size_t error_capacity);
SM_API void sm_model_destroy(uint64_t model);
/* Returns 0 on success and -1 on failure, matching the macro runtime ABI. */
SM_API int sm_infer(uint64_t model, const uint8_t *bgra,
    uint32_t width, uint32_t height, uint32_t stride,
    uint64_t client_id, uint64_t timestamp_ns,
    SMDetection *detections, size_t capacity, size_t *count,
    SMInferenceFrame *frame, char *error, size_t error_capacity);
#ifdef __cplusplus
}
#endif
#endif
