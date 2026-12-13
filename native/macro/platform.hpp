#pragma once

#include <cstdint>
#include <functional>
#include <string>
#include <vector>

namespace sentra::macro {

struct Target {
    uint32_t pid = 0;
    uint64_t window_id = 0;
};

struct WindowInfo {
    uint64_t window_id = 0;
    bool exists = false;
    bool focused = false;
    bool minimized = false;
    int32_t x = 0;
    int32_t y = 0;
    uint32_t width = 0;
    uint32_t height = 0;
};

struct Capabilities {
    bool keyboard = false;
    bool mouse = false;
    bool recording = false;
    bool capture = false;
    bool accessibility = false;
    bool screen_recording = false;
    bool input_monitoring = false;
    bool background_input = false;
    bool minimized_input = false;
    bool physical_input_isolated = false;
    std::string input_backend;
    std::string capture_backend;
    std::string limitation;
};

enum class EventKind : uint32_t {
    delay = 0,
    key_down = 1,
    key_up = 2,
    mouse_move = 3,
    button_down = 4,
    button_up = 5,
    scroll = 6,
};

struct InputEvent {
    EventKind kind = EventKind::delay;
    // USB HID keyboard usage (0x04 = A, 0x28 = Return, 0xE1 = Left Shift).
    uint32_t key = 0;
    double x = 0;
    double y = 0;
    // Mouse buttons are 0=left, 1=right, 2=middle.
    uint32_t button = 0;
    int32_t scroll_x = 0;
    int32_t scroll_y = 0;
    uint64_t timestamp_us = 0;
};

struct Frame {
    std::vector<uint8_t> bgra;
    uint32_t width = 0;
    uint32_t height = 0;
    uint32_t stride = 0;
    uint64_t timestamp_us = 0;
    uint64_t source_id = 0;
};

struct Result {
    bool ok = false;
    std::string error;
    explicit operator bool() const { return ok; }
};

using RecordCallback = std::function<void(const InputEvent&)>;

Capabilities capabilities(bool request_permissions = false);
WindowInfo inspect(const Target& target);
// Explicit user action only. Restore and activate this exact PID/window; no input
// or permission request is submitted, and success requires foreground focus.
Result focus(const Target& target);
// Success means accepted by the operating-system API, never verified gameplay.
Result send(const Target& target, const InputEvent& event);
// Cleanup permits key/button releases after focus loss, never presses or moves.
Result release(const Target& target, const InputEvent& event);
Result capture(const Target& target, Frame& frame);
Result recording_start(const Target& target, RecordCallback callback);
void recording_stop();
// Ctrl+Shift+F12, sampled from physical state without synthetic focus changes.
bool emergency_requested();
void shutdown();
uint64_t monotonic_us();

}
