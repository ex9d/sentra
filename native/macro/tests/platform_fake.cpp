#include "platform_fake.hpp"
#include <algorithm>
#include <chrono>
#include <mutex>

namespace {
std::mutex state_mutex;
bool focused = true;
bool stale_frame = false;
bool send_failure = false;
bool release_failure = false;
bool emergency_flag = false;
bool window_exists = true;
bool window_minimized = false;
bool input_permission = true;
bool monitor_permission = true;
bool effective_focus = true;
uint64_t inspected_window = 77;
size_t focus_count = 0;
size_t permission_count = 0;
size_t capture_count = 0;
size_t frame_index = 0;
std::string activation_error;
std::function<void()> focus_callback;
std::function<void()> capture_callback;
std::function<void()> record_begin_callback;
std::function<void()> record_stop_callback;
std::vector<uint8_t> frame_values;
uint32_t frame_width = 8, frame_height = 8;
std::vector<uint8_t> frame_pixels;
std::vector<sentra::macro::InputEvent> delivered;
sentra::macro::RecordCallback recorder;
}
namespace fake {
void reset() {
    std::lock_guard lock(state_mutex);
    focused = true;
    stale_frame = false;
    send_failure = false;
    release_failure = false;
    emergency_flag = false;
    window_exists = true;
    window_minimized = false;
    input_permission = true;
    monitor_permission = true;
    effective_focus = true;
    inspected_window = 77;
    focus_count = permission_count = capture_count = frame_index = 0;
    activation_error.clear();
    focus_callback = {};
    capture_callback = {};
    record_begin_callback = {};
    record_stop_callback = {};
    frame_values.clear();
    frame_width = frame_height = 8;
    frame_pixels.clear();
    delivered.clear();
    recorder = {};
}
void focus(bool value) { std::lock_guard lock(state_mutex); focused = value; }
void fail_sends(bool value) { std::lock_guard lock(state_mutex); send_failure = value; }
void fail_releases(bool value) { std::lock_guard lock(state_mutex); release_failure = value; }
void stale(bool value) { std::lock_guard lock(state_mutex); stale_frame = value; }
void emergency(bool value) { std::lock_guard lock(state_mutex); emergency_flag = value; }
void exists(bool value) { std::lock_guard lock(state_mutex); window_exists = value; }
void minimized(bool value) { std::lock_guard lock(state_mutex); window_minimized = value; }
void window_id(uint64_t value) { std::lock_guard lock(state_mutex); inspected_window = value; }
void permissions(bool value) { std::lock_guard lock(state_mutex); input_permission = value; }
void monitoring(bool value) { std::lock_guard lock(state_mutex); monitor_permission = value; }
void focus_effective(bool value) { std::lock_guard lock(state_mutex); effective_focus = value; }
void focus_failure(std::string message) { std::lock_guard lock(state_mutex); activation_error = std::move(message); }
void on_focus(std::function<void()> callback) { std::lock_guard lock(state_mutex); focus_callback = std::move(callback); }
void on_capture(std::function<void()> callback) { std::lock_guard lock(state_mutex); capture_callback = std::move(callback); }
void on_record_begin(std::function<void()> callback) { std::lock_guard lock(state_mutex); record_begin_callback = std::move(callback); }
void on_record_stop(std::function<void()> callback) { std::lock_guard lock(state_mutex); record_stop_callback = std::move(callback); }
void capture_values(std::vector<uint8_t> values) { std::lock_guard lock(state_mutex); frame_values = std::move(values); frame_index = 0; }
size_t focus_requests() { std::lock_guard lock(state_mutex); return focus_count; }
size_t permission_requests() { std::lock_guard lock(state_mutex); return permission_count; }
size_t capture_requests() { std::lock_guard lock(state_mutex); return capture_count; }
std::vector<sentra::macro::InputEvent> events() { std::lock_guard lock(state_mutex); return delivered; }
void record(sentra::macro::InputEvent event) {
    sentra::macro::RecordCallback callback;
    { std::lock_guard lock(state_mutex); callback = recorder; }
    if (callback) callback(event);
}
}

// The Rust host regression can load this adapter as a test-only dylib.
extern "C" void sentra_fake_set_focused(uint32_t focused) { fake::focus(focused != 0); }
extern "C" void sentra_fake_set_frame(uint32_t width, uint32_t height, const uint8_t* bgra) {
    std::lock_guard lock(state_mutex);
    if (bgra && width && height && width <= 2048 && height <= 2048) {
        frame_width = width;
        frame_height = height;
        frame_pixels.assign(bgra, bgra + size_t(width) * height * 4);
    }
}
extern "C" size_t sentra_fake_key_downs(uint32_t key) {
    std::lock_guard lock(state_mutex);
    return std::count_if(delivered.begin(), delivered.end(), [key](const auto& event) {
        return event.kind == sentra::macro::EventKind::key_down && event.key == key;
    });
}

namespace sentra::macro {
Capabilities capabilities(bool request) {
    std::lock_guard lock(state_mutex);
    if (request) ++permission_count;
    Capabilities value;
    value.keyboard = value.mouse = value.recording = value.accessibility = input_permission;
    value.capture = value.screen_recording = true;
    value.input_monitoring = monitor_permission;
    value.input_backend = "Deterministic unit-test adapter";
    return value;
}
WindowInfo inspect(const Target& target) {
    std::lock_guard lock(state_mutex);
    WindowInfo value;
    value.exists = window_exists && target.pid == 42 && (!target.window_id || target.window_id == 77);
    value.focused = focused;
    value.minimized = window_minimized;
    value.width = frame_width;
    value.height = frame_height;
    value.window_id = inspected_window;
    return value;
}
Result focus(const Target& target) {
    std::function<void()> callback;
    { std::lock_guard lock(state_mutex); ++focus_count; callback = focus_callback; }
    if (callback) callback();
    if (!inspect(target).exists || !target.window_id) return {false, "Focus target unavailable"};
    std::lock_guard lock(state_mutex);
    if (!input_permission) return {false, "Accessibility permission is required"};
    if (!activation_error.empty()) return {false, activation_error};
    if (effective_focus) { focused = true; window_minimized = false; }
    return {true, {}};
}
Result send(const Target& target, const InputEvent& event) {
    // Match production send(): a new input validates exact identity and
    // visibility itself, while release() remains safe after focus loss.
    const auto window = inspect(target);
    if (!window.exists || !window.focused || window.minimized ||
        (target.window_id && window.window_id != target.window_id))
        return {false, "The selected target is unavailable"};
    std::lock_guard lock(state_mutex);
    if (send_failure) return {false, "Controlled dispatch failure"};
    delivered.push_back(event);
    delivered.back().timestamp_us = monotonic_us();
    return {true, {}};
}
Result release(const Target&, const InputEvent& event) {
    std::lock_guard lock(state_mutex);
    if (release_failure) return {false, "Controlled cleanup failure"};
    delivered.push_back(event);
    delivered.back().timestamp_us = monotonic_us();
    return {true, {}};
}
Result capture(const Target& target, Frame& value) {
    std::function<void()> callback;
    { std::lock_guard lock(state_mutex); ++capture_count; callback = capture_callback; }
    const auto info = inspect(target);
    if (!info.exists || !info.focused) return {false, "Target unavailable"};
    {
        std::lock_guard lock(state_mutex);
        value.width = frame_width;
        value.height = frame_height;
        value.stride = frame_width * 4;
        value.source_id = 77;
        value.timestamp_us = stale_frame ? 1 : monotonic_us();
        if (!frame_pixels.empty()) {
            value.bgra = frame_pixels;
        } else {
            const auto pixel = frame_values.empty() ? uint8_t(128) : frame_values[std::min(frame_index++, frame_values.size() - 1)];
            value.bgra.assign(256, pixel);
        }
    }
    if (callback) callback();
    return {true, {}};
}
Result recording_start(const Target&, RecordCallback callback) {
    std::function<void()> before;
    { std::lock_guard lock(state_mutex); before = record_begin_callback; }
    if (before) before();
    std::lock_guard lock(state_mutex);
    recorder = std::move(callback);
    return {true, {}};
}
void recording_stop() {
    std::function<void()> before;
    { std::lock_guard lock(state_mutex); before = record_stop_callback; }
    if (before) before();
    std::lock_guard lock(state_mutex);
    recorder = {};
}
bool emergency_requested() { std::lock_guard lock(state_mutex); return emergency_flag; }
void shutdown() { recording_stop(); }
uint64_t monotonic_us() {
    return std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now().time_since_epoch()).count();
}
}
