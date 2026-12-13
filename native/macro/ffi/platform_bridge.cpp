#include "sentra_platform.h"
#include "platform.hpp"
#include <algorithm>
#include <cmath>
#include <condition_variable>
#include <cstring>
#include <limits>
#include <memory>
#include <mutex>
#include <stdexcept>

static_assert(sizeof(SPWindowInfo) == 40);
static_assert(sizeof(SPInputEvent) == 48);
static_assert(sizeof(SMCapabilities) == 112);
static_assert(sizeof(SMFrame) == 32);

namespace {
namespace platform = sentra::macro;
void text(char* output, size_t capacity, const char* value) {
    if (!output || !capacity) return;
    const auto length = std::min(capacity - 1, std::strlen(value));
    std::memcpy(output, value, length);
    output[length] = '\0';
}
template<class Function> int checked(char* error, size_t capacity, Function function) noexcept {
    try { function(); text(error, capacity, ""); return 0; }
    catch (const std::exception& exception) { text(error, capacity, exception.what()); }
    catch (...) { text(error, capacity, "The operating-system adapter failed unexpectedly"); }
    return -1;
}
platform::Target target(SMTarget value) {
    if (value.pid <= 0) throw std::runtime_error("Select a running target process");
    return {static_cast<uint32_t>(value.pid), value.window};
}
platform::InputEvent input(const SPInputEvent* value) {
    if (!value || value->kind < SM_KEY_DOWN || value->kind > SM_SCROLL || value->reserved ||
        !std::isfinite(value->x) || !std::isfinite(value->y))
        throw std::runtime_error("The input adapter received an invalid event");
    if ((value->kind == SM_KEY_DOWN || value->kind == SM_KEY_UP) && (value->key < 4 || value->key > 0xE7))
        throw std::runtime_error("The input key must be a physical USB HID keyboard usage");
    if ((value->kind == SM_MOUSE_DOWN || value->kind == SM_MOUSE_UP) && value->button > 2)
        throw std::runtime_error("The input button is invalid");
    platform::InputEvent result;
    result.kind = static_cast<platform::EventKind>(value->kind);
    result.key = value->key;
    result.x = value->x;
    result.y = value->y;
    result.button = value->button;
    result.scroll_x = value->scroll_x;
    result.scroll_y = value->scroll_y;
    result.timestamp_us = value->timestamp_us;
    return result;
}
void require(const platform::Result& result) {
    if (!result) throw std::runtime_error(result.error);
}
struct Recording {
    std::mutex mutex;
    std::condition_variable condition;
    bool accepting = true;
    size_t active = 0;
    SPRecordCallback callback = nullptr;
    void* opaque = nullptr;
};
std::mutex recording_operation;
std::shared_ptr<Recording> recording;
void disable(const std::shared_ptr<Recording>& state) {
    if (!state) return;
    std::lock_guard lock(state->mutex);
    state->accepting = false;
}
void drain(const std::shared_ptr<Recording>& state) {
    if (!state) return;
    std::unique_lock lock(state->mutex);
    state->condition.wait(lock, [&] { return state->active == 0; });
    state->callback = nullptr;
    state->opaque = nullptr;
}
void stop_recording() {
    // The operation lock serializes start/stop; callbacks only use their own
    // gate, so joining the backend thread cannot block on this mutex.
    const auto current = recording;
    disable(current);
    try { platform::recording_stop(); } catch (...) {}
    drain(current);
    recording.reset();
}
void observed(const std::shared_ptr<Recording>& state, const platform::InputEvent& value) noexcept {
    SPRecordCallback callback;
    void* opaque;
    {
        std::lock_guard lock(state->mutex);
        if (!state->accepting) return;
        ++state->active;
        callback = state->callback;
        opaque = state->opaque;
    }
    const SPInputEvent event{static_cast<uint32_t>(value.kind), value.key,
        value.x, value.y, value.button, value.scroll_x, value.scroll_y, 0, value.timestamp_us};
    try { callback(opaque, &event); } catch (...) {}
    {
        std::lock_guard lock(state->mutex);
        --state->active;
        state->condition.notify_all();
    }
}
}

extern "C" {
int sp_capabilities(uint32_t request, SMCapabilities* out) {
    if (!out || request > 1) return -1;
    return checked(nullptr, 0, [&] {
        *out = {};
        const auto capability = platform::capabilities(request != 0);
        out->abi_version = SM_ABI_VERSION;
        out->focused_input = capability.keyboard && capability.mouse;
        out->recording = capability.recording;
        out->capture = capability.capture;
        out->accessibility_permission = capability.accessibility;
        out->screen_recording_permission = capability.screen_recording;
        out->input_monitoring_permission = capability.input_monitoring;
        out->background_input = capability.background_input;
        out->minimized_input = capability.minimized_input;
        out->physical_input_isolation = capability.physical_input_isolated;
        out->emergency_hook = capability.keyboard && capability.input_monitoring;
        text(out->backend, sizeof(out->backend), capability.input_backend.c_str());
    });
}
int sp_inspect(SMTarget value, SPWindowInfo* out, char* error, size_t capacity) {
    return checked(error, capacity, [&] {
        if (!out) throw std::runtime_error("Missing window metadata output");
        *out = {};
        const auto window = platform::inspect(target(value));
        *out = {window.window_id, window.exists, window.focused, window.minimized,
            window.x, window.y, window.width, window.height, 0};
    });
}
int sp_send(SMTarget value, const SPInputEvent* event, char* error, size_t capacity) {
    return checked(error, capacity, [&] { require(platform::send(target(value), input(event))); });
}
int sp_focus(SMTarget value, char* error, size_t capacity) {
    return checked(error, capacity, [&] {
        if (!value.window) throw std::runtime_error("Select an exact target window before focusing");
        require(platform::focus(target(value)));
    });
}
int sp_release(SMTarget value, const SPInputEvent* event, char* error, size_t capacity) {
    return checked(error, capacity, [&] {
        const auto release = input(event);
        if (release.kind != platform::EventKind::key_up && release.kind != platform::EventKind::button_up)
            throw std::runtime_error("Cleanup may only release keys or buttons");
        require(platform::release(target(value), release));
    });
}
int sp_capture(SMTarget value, SMFrame* out, uint8_t* pixels, size_t pixel_capacity,
               size_t* required, char* error, size_t capacity) {
    return checked(error, capacity, [&] {
        if (!out || !required) throw std::runtime_error("Missing capture metadata output");
        *out = {};
        *required = 0;
        const auto selected = target(value);
        if (!pixels) {
            const auto info = platform::inspect(selected);
            if (!info.exists || !info.window_id || !info.width || !info.height || info.width > 8192 || info.height > 8192)
                throw std::runtime_error("The capture window is unavailable or too large");
            *out = {info.width, info.height, info.width * 4, 0, 0, info.window_id};
            *required = static_cast<size_t>(info.width) * info.height * 4;
            return;
        }
        platform::Frame frame;
        require(platform::capture(selected, frame));
        if (!frame.width || !frame.height || frame.width > 8192 || frame.height > 8192 ||
            frame.stride < uint64_t(frame.width) * 4 || frame.stride > 8192 * 4 ||
            frame.bgra.size() < uint64_t(frame.stride) * frame.height ||
            frame.timestamp_us > std::numeric_limits<uint64_t>::max() / 1000)
            throw std::runtime_error("The capture backend returned an invalid frame");
        *out = {frame.width, frame.height, frame.stride, 0, frame.timestamp_us * 1000, frame.source_id};
        *required = static_cast<size_t>(frame.stride) * frame.height;
        if (pixel_capacity < *required)
            throw std::runtime_error("The capture window resized. Retry with the new frame size.");
        std::memcpy(pixels, frame.bgra.data(), *required);
    });
}
int sp_record_begin(SMTarget value, SPRecordCallback callback, void* opaque, char* error, size_t capacity) {
    return checked(error, capacity, [&] {
        if (!callback) throw std::runtime_error("Missing recording callback");
        const auto selected = target(value);
        std::lock_guard operation(recording_operation);
        if (recording) throw std::runtime_error("Another recording is already active");
        const auto current = std::make_shared<Recording>();
        current->callback = callback;
        current->opaque = opaque;
        recording = current;
        try {
            require(platform::recording_start(selected, [current](const platform::InputEvent& event) { observed(current, event); }));
        } catch (...) {
            stop_recording();
            throw;
        }
    });
}
void sp_record_stop(void) {
    try { std::lock_guard operation(recording_operation); stop_recording(); } catch (...) {}
}
int sp_emergency_requested(void) {
    try { return platform::emergency_requested() ? 1 : 0; } catch (...) { return 0; }
}
uint64_t sp_monotonic_us(void) {
    try { return platform::monotonic_us(); } catch (...) { return 0; }
}
void sp_shutdown(void) {
    sp_record_stop();
    try { platform::shutdown(); } catch (...) {}
}
}
