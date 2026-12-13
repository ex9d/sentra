#include "sentra_macro.h"
#include "platform.hpp"
#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <condition_variable>
#include <cstring>
#include <limits>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <set>
#include <stdexcept>
#include <thread>
#include <unordered_map>
#include <vector>

static_assert(sizeof(SMTarget) == 16);
static_assert(sizeof(SMAction) == 48);
static_assert(sizeof(SMStatus) == 608);
static_assert(sizeof(SMGatherProgress) == 36);
static_assert(sizeof(SMCapabilities) == 112);
static_assert(sizeof(SMFrame) == 32);

namespace {
using namespace std::chrono_literals;
namespace platform = sentra::macro;
constexpr size_t max_contexts = 64;
constexpr size_t max_templates = 128;
constexpr size_t max_template_bytes = 64 * 1024 * 1024;
constexpr uint64_t max_frame_age_us = 2'000'000;
constexpr uint32_t tool_button = 1;
constexpr uint64_t tool_down_us = 50'000;
constexpr uint64_t tool_up_us = 200'000;
constexpr uint32_t max_gather_ms = 3'600'000 + SM_MAX_HOTBAR_RULES * SM_HOTBAR_TAP_MS;

void write_text(char* output, size_t capacity, const std::string& text) {
    if (!output || !capacity) return;
    const auto length = std::min(capacity - 1, text.size());
    std::memcpy(output, text.data(), length);
    output[length] = '\0';
}
int fail(char* error, size_t capacity, const std::string& message) {
    write_text(error, capacity, message);
    return -1;
}
struct ImageTemplate;
struct ToolClicks {
    int32_t x, y;
    uint64_t next_edge_us;
};
struct Context {
    uint64_t id = 0;
    platform::Target target;
    std::mutex operation;
    std::mutex mutex;
    std::condition_variable condition;
    std::thread worker;
    uint32_t state = SM_IDLE;
    bool cancel = false;
    bool restore = false;
    bool recording_stopped = false;
    bool recording_finalized = false;
    bool had_recording = false;
    bool removed = false;
    uint64_t generation = 0;
    uint32_t index = 0;
    uint32_t loops = 1;
    double speed = 1;
    uint64_t completed_loops = 0;
    uint64_t dispatched = 0;
    SMGatherProgress gather_progress = {};
    uint64_t started_us = 0;
    uint64_t elapsed_us = 0;
    bool elapsed_finalized = false;
    uint64_t paused_us = 0;
    uint64_t pause_started_us = 0;
    uint64_t pause_epoch = 0;
    uint64_t movement_us = 0;
    uint64_t movement_started_us = 0;
    uint64_t movement_deadline_us = 0;
    bool movement_clock_running = false;
    bool movement_deadline_valid = false;
    uint64_t paused_movement_deadline_us = 0;
    bool paused_movement_deadline_valid = false;
    uint64_t last_recorded_us = 0;
    std::set<uint32_t> logical_keys;
    std::set<uint32_t> logical_buttons;
    std::set<uint32_t> delivered_keys;
    std::set<uint32_t> delivered_buttons;
    std::optional<ToolClicks> tool_clicks;
    int32_t cursor_x = 0;
    int32_t cursor_y = 0;
    std::vector<SMAction> actions;
    std::unordered_map<uint64_t, std::shared_ptr<const ImageTemplate>> images;
    std::vector<SMAction> recording;
    std::string message;
    ~Context() { if (worker.joinable()) worker.join(); }
};
struct ImageTemplate {
    uint32_t width;
    uint32_t height;
    std::vector<uint8_t> bgra;
};
std::mutex manager_mutex;
// Serialize context/monitor creation and explicit window activation against
// final shutdown. No OS activation runs under manager_mutex or Context::mutex.
std::mutex lifecycle_mutex;
std::unordered_map<uint64_t, std::shared_ptr<Context>> contexts;
std::unordered_map<uint64_t, std::shared_ptr<const ImageTemplate>> templates;
std::unordered_map<uint64_t, size_t> template_references;
std::vector<std::weak_ptr<const ImageTemplate>> resident_templates;
uint64_t next_context = 1;
uint64_t next_template = 1;
uint64_t input_owner = 0;
bool accepting = true;
std::atomic<uint64_t> emergency_generation{0};
std::once_flag monitor_once;
// std::jthread is C++20 but the libc++ shipped with older Xcode toolchains
// (CI's Xcode 16.4) has no <thread> stop-token support, so the monitor owns a
// plain thread plus an atomic stop flag and joins itself on teardown.
struct Monitor {
    std::atomic<bool> stop{false};
    std::thread thread;
    ~Monitor() {
        stop.store(true, std::memory_order_relaxed);
        if (thread.joinable()) thread.join();
    }
};
Monitor monitor;
std::mutex recording_operation;
uint64_t recording_context = 0;

std::shared_ptr<Context> find_context(uint64_t id) {
    std::lock_guard lock(manager_mutex);
    const auto found = contexts.find(id);
    if (found == contexts.end()) throw std::runtime_error("The macro context does not exist");
    return found->second;
}
std::shared_ptr<const ImageTemplate> find_template(uint64_t id) {
    std::lock_guard lock(manager_mutex);
    const auto found = templates.find(id);
    if (found == templates.end()) throw std::runtime_error("The image template does not exist");
    return found->second;
}
void claim_input(uint64_t id) {
    std::lock_guard lock(manager_mutex);
    if (!accepting) throw std::runtime_error("The native macro runtime is shutting down");
    if (input_owner && input_owner != id)
        throw std::runtime_error("Another focused macro owns the keyboard and mouse. Pause or stop it first.");
    input_owner = id;
}
void ensure_live(const Context& context) {
    if (context.removed) throw std::runtime_error("The macro context does not exist");
}
// Context::mutex protects the playback clock as well as state transitions.
// Wall-clock waits cannot infer a brief pause that ended before the worker
// reacquired its mutex, so record every pause explicitly on the control path.
uint64_t active_elapsed_us(const Context& context) {
    if (context.elapsed_finalized) return context.elapsed_us;
    if (!context.started_us) return 0;
    const auto now = platform::monotonic_us();
    const auto wall = now > context.started_us ? now - context.started_us : 0;
    const auto current_pause = context.pause_started_us && now > context.pause_started_us
        ? now - context.pause_started_us : 0;
    const auto paused = context.paused_us + std::min(current_pause,
        std::numeric_limits<uint64_t>::max() - context.paused_us);
    return wall > paused ? wall - paused : 0;
}
void pause_clock(Context& context) {
    if (context.pause_started_us) return;
    context.pause_started_us = platform::monotonic_us();
    ++context.pause_epoch;
}
void resume_clock(Context& context) {
    if (!context.pause_started_us) return;
    const auto now = platform::monotonic_us();
    const auto paused = now > context.pause_started_us ? now - context.pause_started_us : 0;
    context.paused_us += std::min(paused, std::numeric_limits<uint64_t>::max() - context.paused_us);
    context.pause_started_us = 0;
}
void finalize_clock(Context& context) {
    if (context.elapsed_finalized) return;
    context.elapsed_us = active_elapsed_us(context);
    context.elapsed_finalized = true;
}
uint64_t add_time(uint64_t left, uint64_t right) {
    return left + std::min(right, std::numeric_limits<uint64_t>::max() - left);
}
bool moving(const Context& context) {
    return context.delivered_keys.count(0x1a) != context.delivered_keys.count(0x16) ||
        context.delivered_keys.count(0x04) != context.delivered_keys.count(0x07);
}
// Measure accepted WASD holds, including inspection and dispatch overhead.
// Pauses freeze this clock by releasing inputs, rather than estimating how
// much of a timed sleep ran before the pause acquired the context mutex.
uint64_t movement_elapsed_us(const Context& context) {
    if (!context.movement_clock_running) return context.movement_us;
    const auto now = platform::monotonic_us();
    return add_time(context.movement_us,
        now > context.movement_started_us ? now - context.movement_started_us : 0);
}
void sync_movement_clock(Context& context) {
    const bool running = moving(context);
    if (running == context.movement_clock_running) return;
    if (running) {
        context.movement_started_us = platform::monotonic_us();
        context.movement_deadline_us = context.movement_us;
        context.movement_deadline_valid = true;
    } else {
        context.movement_us = movement_elapsed_us(context);
        context.movement_deadline_valid = false;
    }
    context.movement_clock_running = running;
}
void rebase_movement_deadline(Context& context) {
    context.movement_deadline_us = movement_elapsed_us(context);
    context.movement_deadline_valid = context.movement_clock_running;
}
void free_input(uint64_t id) {
    std::lock_guard lock(manager_mutex);
    if (input_owner == id) input_owner = 0;
}
struct FocusReservation {
    uint64_t id;
    bool temporary = false;
    explicit FocusReservation(uint64_t context_id) : id(context_id) {
        std::lock_guard lock(manager_mutex);
        if (!accepting) throw std::runtime_error("The native macro runtime is shutting down");
        if (input_owner && input_owner != id)
            throw std::runtime_error("Another focused macro owns the keyboard and mouse. Pause or stop it first.");
        temporary = input_owner == 0;
        input_owner = id;
    }
    ~FocusReservation() {
        if (temporary) free_input(id);
    }
};
platform::InputEvent input_event(const SMAction& action) {
    platform::InputEvent event;
    event.kind = static_cast<platform::EventKind>(action.kind);
    event.key = action.code;
    event.button = action.code ? action.code - 1 : 0;
    event.x = action.x;
    event.y = action.y;
    event.scroll_x = action.x;
    event.scroll_y = action.y;
    return event;
}
// Caller holds Context::mutex. Logical state survives a pause. The delivered
// sets contain only inputs accepted by the OS backend and require cleanup.
bool release_inputs(Context& context, bool clear_logical) {
    std::string cleanup_error;
    for (auto current = context.delivered_keys.begin(); current != context.delivered_keys.end();) {
        platform::InputEvent event;
        event.kind = platform::EventKind::key_up;
        event.key = *current;
        const auto result = platform::release(context.target, event);
        if (result) {
            current = context.delivered_keys.erase(current);
            sync_movement_clock(context);
        }
        else { cleanup_error = result.error; ++current; }
    }
    for (auto current = context.delivered_buttons.begin(); current != context.delivered_buttons.end();) {
        platform::InputEvent event;
        event.kind = platform::EventKind::button_up;
        event.button = *current - 1;
        event.x = context.cursor_x;
        event.y = context.cursor_y;
        const auto result = platform::release(context.target, event);
        if (result) {
            // Pause releases a pulse, but there is no logical mouse down to
            // restore. Wait a full up interval before sending the next one.
            if (!clear_logical && context.tool_clicks && *current == tool_button)
                context.tool_clicks->next_edge_us = add_time(active_elapsed_us(context), tool_up_us);
            current = context.delivered_buttons.erase(current);
        }
        else { cleanup_error = result.error; ++current; }
    }
    if (clear_logical) {
        context.logical_keys.clear();
        context.logical_buttons.clear();
        context.paused_movement_deadline_valid = false;
        context.tool_clicks.reset();
    }
    if (!cleanup_error.empty()) context.message = "Input release failed: " + cleanup_error;
    return cleanup_error.empty();
}
void restore_inputs(Context& context) {
    // A successful Pause saves the authored cursor, not the overrun observed
    // while releasing keys. Consume it before restoring so a partial failure
    // cannot leave a cursor that a later operation might accidentally reuse.
    const auto paused_deadline = context.paused_movement_deadline_us;
    const bool preserve_deadline = context.paused_movement_deadline_valid;
    context.paused_movement_deadline_valid = false;
    const auto info = platform::inspect(context.target);
    if (!info.exists || info.window_id != context.target.window_id || !info.focused || info.minimized)
        throw std::runtime_error("The target must remain focused and visible. Input was released.");
    const auto restore_key = [&](uint32_t key) {
        platform::InputEvent event;
        event.kind = platform::EventKind::key_down;
        event.key = key;
        const auto result = platform::send(context.target, event);
        if (!result) throw std::runtime_error(result.error);
        context.delivered_keys.insert(key);
        sync_movement_clock(context);
    };
    // Restore modifiers first so a paused chord never produces a plain letter.
    for (const auto key : context.logical_keys) if (key >= 0xE0) restore_key(key);
    for (const auto key : context.logical_keys) if (key < 0xE0) restore_key(key);
    for (const auto button : context.logical_buttons) {
        platform::InputEvent event;
        event.kind = platform::EventKind::button_down;
        event.button = button - 1;
        event.x = context.cursor_x;
        event.y = context.cursor_y;
        const auto result = platform::send(context.target, event);
        if (!result) throw std::runtime_error(result.error);
        context.delivered_buttons.insert(button);
    }
    context.restore = false;
    if (preserve_deadline && context.movement_clock_running) {
        context.movement_deadline_us = paused_deadline;
        context.movement_deadline_valid = true;
    }
}
void validate_focus(const Context& context) {
    const auto info = platform::inspect(context.target);
    if (!info.exists) throw std::runtime_error("The target window closed. The macro stopped.");
    if (info.window_id != context.target.window_id)
        throw std::runtime_error("The target window changed. The macro stopped.");
    if (!info.focused || info.minimized)
        throw std::runtime_error("The target lost foreground focus. The macro stopped and released its inputs.");
}
void wait_active(Context& context, std::unique_lock<std::mutex>& lock, bool check_focus = true) {
    while (context.state == SM_PAUSED && !context.cancel) {
        if (context.generation != emergency_generation.load() || platform::emergency_requested()) {
            context.cancel = true;
            throw std::runtime_error("Cancelled");
        }
        context.condition.wait_for(lock, 20ms);
    }
    if (context.cancel) throw std::runtime_error("Cancelled");
    if (context.generation != emergency_generation.load() || platform::emergency_requested()) {
        context.cancel = true;
        throw std::runtime_error("Cancelled");
    }
    if (context.restore) restore_inputs(context);
    else if (check_focus) validate_focus(context);
}
void release_tool_click(Context& context) {
    if (!context.tool_clicks || !context.delivered_buttons.count(tool_button)) return;
    platform::InputEvent event;
    event.kind = platform::EventKind::button_up;
    event.button = tool_button - 1;
    event.x = context.tool_clicks->x;
    event.y = context.tool_clicks->y;
    const auto result = platform::release(context.target, event);
    if (!result) throw std::runtime_error(result.error);
    context.delivered_buttons.erase(tool_button);
    ++context.dispatched;
    context.tool_clicks->next_edge_us = add_time(active_elapsed_us(context), tool_up_us);
}
void press_tool_click(Context& context) {
    auto& click = *context.tool_clicks;
    platform::InputEvent event;
    event.kind = platform::EventKind::button_down;
    event.button = tool_button - 1;
    event.x = click.x;
    event.y = click.y;
    const auto result = platform::send(context.target, event);
    if (!result) throw std::runtime_error(result.error);
    context.delivered_buttons.insert(tool_button);
    context.cursor_x = click.x;
    context.cursor_y = click.y;
    ++context.dispatched;
    // Base each edge on delivery, not missed ticks. Never burst to catch up.
    click.next_edge_us = add_time(active_elapsed_us(context), tool_down_us);
}
void wait_time(Context& context, std::chrono::microseconds duration, bool gather = true) {
    std::unique_lock lock(context.mutex);
    wait_active(context, lock, false);
    if (duration <= 0us) return;
    bool movement_clock = context.movement_clock_running;
    const auto clock = [&] {
        return movement_clock ? movement_elapsed_us(context) : active_elapsed_us(context);
    };
    // Consecutive waits while WASD stays down share an absolute hold deadline.
    // Otherwise each 20ms focus inspection and each 250ms route chunk silently
    // lengthens the authored walk. New key presses still validate in send().
    auto deadline = add_time(movement_clock && context.movement_deadline_valid
        ? context.movement_deadline_us : clock(), uint64_t(duration.count()));
    while (true) {
        wait_active(context, lock, false);
        if (movement_clock && !context.movement_clock_running) {
            // Release All clears logical keys. A later Resume must finish the
            // remaining delay without waiting forever for cleared WASD input.
            const auto now = clock();
            const auto remaining = deadline > now ? deadline - now : 0;
            movement_clock = false;
            deadline = add_time(clock(), remaining);
        }
        if (clock() >= deadline) break;
        const bool clicks = gather && context.tool_clicks.has_value();
        if (clicks && active_elapsed_us(context) >= context.tool_clicks->next_edge_us) {
            // A down validates the pinned window in send(). Owned releases
            // are safe even after focus loss; check focus before waiting again.
            if (context.delivered_buttons.count(tool_button)) {
                release_tool_click(context);
                if (clock() < deadline) validate_focus(context);
            } else {
                press_tool_click(context);
            }
        } else {
            validate_focus(context);
        }
        const auto now = clock();
        if (now >= deadline) break;
        auto until = std::min<uint64_t>(deadline - now, 20'000);
        if (clicks) {
            const auto active = active_elapsed_us(context);
            const auto edge = context.tool_clicks->next_edge_us;
            until = std::min(until, edge > active ? edge - active : 0);
        }
        const auto tick = std::chrono::microseconds(until);
        context.condition.wait_for(lock, tick, [&] { return context.cancel || context.state == SM_PAUSED; });
    }
    if (movement_clock && context.movement_clock_running) {
        context.movement_deadline_us = deadline;
        context.movement_deadline_valid = true;
    }
}
platform::Frame capture_fresh(const platform::Target& target) {
    platform::Frame frame;
    const auto result = platform::capture(target, frame);
    if (!result) throw std::runtime_error(result.error);
    if (!frame.width || !frame.height || frame.width > 8192 || frame.height > 8192 ||
        frame.stride < frame.width * 4 || frame.stride > 8192 * 4 ||
        frame.bgra.size() < uint64_t(frame.stride) * frame.height || frame.bgra.size() > 8192ull * 8192 * 4 ||
        frame.timestamp_us > std::numeric_limits<uint64_t>::max() / 1000)
        throw std::runtime_error("The capture backend returned an invalid frame");
    const auto now = platform::monotonic_us();
    if (frame.source_id != target.window_id)
        throw std::runtime_error("The capture frame belongs to a different window");
    if (!frame.timestamp_us || now < frame.timestamp_us || now - frame.timestamp_us > max_frame_age_us)
        throw std::runtime_error("The capture frame is stale. No image decision was made.");
    frame.bgra.resize(uint64_t(frame.stride) * frame.height);
    return frame;
}
double match_image(const platform::Frame& frame, const ImageTemplate& image, int32_t x, int32_t y) {
    if (x < 0 || y < 0 || uint64_t(x) + image.width > frame.width || uint64_t(y) + image.height > frame.height)
        throw std::runtime_error("The image region is outside the captured window");
    uint64_t difference = 0;
    uint64_t channels = 0;
    // Deterministic exact ROI comparison. BGRA alpha is deliberately excluded.
    // A 256x256 sample ceiling bounds work for large calibration templates.
    const uint32_t sample_step = std::max(1u, std::max(image.width, image.height) / 256);
    for (uint32_t row = 0; row < image.height; row += sample_step) {
        const auto* actual = frame.bgra.data() + uint64_t(row + y) * frame.stride + uint64_t(x) * 4;
        const auto* expected = image.bgra.data() + uint64_t(row) * image.width * 4;
        for (uint32_t column = 0; column < image.width; column += sample_step) {
            for (uint32_t channel = 0; channel < 3; ++channel) {
                difference += std::abs(int(actual[column * 4 + channel]) - int(expected[column * 4 + channel]));
                ++channels;
            }
        }
    }
    return 1.0 - double(difference) / (double(channels) * 255.0);
}
double score_template(Context& context, const SMAction& action, uint64_t active_deadline_us = 0) {
    const auto image = context.images.at(action.template_id);
    const auto check_deadline = [&] {
        if (active_deadline_us && active_elapsed_us(context) >= active_deadline_us)
            throw std::runtime_error("The expected image did not appear before the configured timeout");
    };
    while (true) {
        uint64_t pause_epoch;
        {
            std::unique_lock lock(context.mutex);
            wait_active(context, lock);
            check_deadline();
            pause_epoch = context.pause_epoch;
        }
        const auto frame = capture_fresh(context.target);
        // A paused client may have handed foreground input to another context.
        // Its old frame must not decide a branch after that handoff resumes.
        std::unique_lock lock(context.mutex);
        wait_active(context, lock);
        check_deadline();
        if (context.pause_epoch != pause_epoch) continue;
        const auto now = platform::monotonic_us();
        if (now < frame.timestamp_us || now - frame.timestamp_us > max_frame_age_us) continue;
        const auto score = match_image(frame, *image, action.x, action.y);
        check_deadline();
        // Image decisions consume an unspecified amount of time. An explicit
        // wait after a decision must retain its full authored duration, even
        // for universal macros that deliberately keep WASD held while matching.
        rebase_movement_deadline(context);
        return score;
    }
}
void apply_input(Context& context, const SMAction& action) {
    const bool owned_release =
        (action.kind == SM_KEY_UP && context.delivered_keys.count(action.code)) ||
        (action.kind == SM_MOUSE_UP && context.delivered_buttons.count(action.code));
    // Releasing this context's accepted input is safe after focus loss and
    // should not enumerate windows again after a movement deadline expires.
    const auto event = input_event(action);
    const auto result = owned_release ? platform::release(context.target, event)
        : platform::send(context.target, event);
    if (!result) throw std::runtime_error(result.error);
    ++context.dispatched;
    switch (action.kind) {
    case SM_KEY_DOWN:
        context.logical_keys.insert(action.code);
        context.delivered_keys.insert(action.code);
        break;
    case SM_KEY_UP:
        context.logical_keys.erase(action.code);
        context.delivered_keys.erase(action.code);
        break;
    case SM_MOUSE_DOWN:
        context.logical_buttons.insert(action.code);
        context.delivered_buttons.insert(action.code);
        context.cursor_x = action.x;
        context.cursor_y = action.y;
        break;
    case SM_MOUSE_UP:
        context.logical_buttons.erase(action.code);
        context.delivered_buttons.erase(action.code);
        context.cursor_x = action.x;
        context.cursor_y = action.y;
        break;
    case SM_MOUSE_MOVE:
        context.cursor_x = action.x;
        context.cursor_y = action.y;
        break;
    default: break;
    }
    sync_movement_clock(context);
    const bool direction_key = (action.kind == SM_KEY_DOWN || action.kind == SM_KEY_UP) &&
        (action.code == 0x1a || action.code == 0x16 || action.code == 0x04 || action.code == 0x07);
    // Camera/interaction pulses are authored after their input event. Do not
    // erase a short jump or camera hold to catch up with an earlier walk's
    // inspection overrun; uninterrupted walk chunks still share their cursor.
    if (!direction_key) rebase_movement_deadline(context);
}
void gather_hotbar_tap(Context& context, SMAction tap) {
    uint32_t after_ms;
    {
        std::unique_lock lock(context.mutex);
        wait_active(context, lock, false);
        if (!context.logical_keys.empty() || !context.delivered_keys.empty() ||
            !context.logical_buttons.empty())
            throw std::runtime_error("Hotbar taps require a released Gather boundary");
        if (context.gather_progress.elapsed_ms > max_gather_ms - SM_HOTBAR_TAP_MS)
            throw std::runtime_error("Hotbar tap is outside the Gather budget");
        tap.kind = SM_KEY_DOWN;
        apply_input(context, tap);
        // A consumable is a pulse, not a logical hold. Pause releases it, but
        // Resume must never submit a second down for the same attempt.
        context.logical_keys.erase(tap.code);
        after_ms = context.gather_progress.elapsed_ms + SM_HOTBAR_TAP_MS;
        context.gather_progress.after_tap_ms[tap.x] = after_ms;
    }
    wait_time(context, std::chrono::milliseconds(SM_HOTBAR_TAP_MS));
    std::unique_lock lock(context.mutex);
    wait_active(context, lock, false);
    if (context.delivered_keys.count(tap.code)) {
        tap.kind = SM_KEY_UP;
        apply_input(context, tap);
    }
    context.gather_progress.elapsed_ms = after_ms;
}
void finish_context(const std::shared_ptr<Context>& context, const std::string& error = {}) {
    {
        std::lock_guard lock(context->mutex);
        const bool released = release_inputs(*context, true);
        finalize_clock(*context);
        if (!released) context->state = SM_ERROR;
        else if (context->cancel) context->state = SM_STOPPED;
        else if (!error.empty()) {
            context->state = SM_ERROR;
            context->message = error;
        } else context->state = SM_COMPLETED;
        context->images.clear();
        if (released) free_input(context->id);
    }
}
void run(const std::shared_ptr<Context>& context) {
    try {
        while (true) {
            size_t index = 0;
            while (index < context->actions.size()) {
                const auto action = context->actions[index];
                {
                    std::lock_guard lock(context->mutex);
                    context->index = static_cast<uint32_t>(index);
                }
                wait_time(*context, std::chrono::microseconds(uint64_t(double(action.delay_ms) * 1000.0 / context->speed)));
                if (action.kind == SM_DELAY) {
                    wait_time(*context, std::chrono::microseconds(uint64_t(double(action.duration_ms) * 1000.0 / context->speed)));
                } else if (action.kind == SM_BEGIN_TOOL_CLICKS || action.kind == SM_END_TOOL_CLICKS) {
                    std::unique_lock lock(context->mutex);
                    wait_active(*context, lock, false);
                    if (action.kind == SM_BEGIN_TOOL_CLICKS) {
                        if (context->delivered_buttons.count(tool_button))
                            throw std::runtime_error("Release the left button before starting tool clicks");
                        context->tool_clicks = ToolClicks{action.x, action.y, active_elapsed_us(*context)};
                    } else {
                        release_tool_click(*context);
                        context->tool_clicks.reset();
                    }
                } else if (action.kind == SM_WAIT_IMAGE) {
                    uint64_t began;
                    {
                        std::lock_guard lock(context->mutex);
                        release_tool_click(*context);
                        began = active_elapsed_us(*context);
                    }
                    const auto timeout = uint64_t(action.duration_ms) * 1000;
                    const auto remaining_time = [&] {
                        std::lock_guard lock(context->mutex);
                        const auto now = active_elapsed_us(*context);
                        const auto elapsed = now > began ? now - began : 0;
                        if (elapsed >= timeout)
                            throw std::runtime_error("The expected image did not appear before the configured timeout");
                        return std::chrono::microseconds(timeout - elapsed);
                    };
                    while (true) {
                        wait_time(*context, 0us);
                        remaining_time();
                        const auto score = score_template(*context, action, began + timeout);
                        const auto remaining = remaining_time();
                        if (score >= action.threshold) break;
                        const auto poll = std::min(remaining, std::chrono::microseconds(100ms));
                        wait_time(*context, poll, false);
                    }
                } else if (action.kind == SM_IF_IMAGE) {
                    {
                        std::lock_guard lock(context->mutex);
                        // Capture can block; never keep a pulse down during a
                        // backpack decision or send a new one on the exit.
                        release_tool_click(*context);
                    }
                    const bool matched = score_template(*context, action) >= action.threshold;
                    const bool skip = (action.reserved & 1u) ? matched : !matched;
                    if (skip) index += action.skip_count;
                } else if (action.kind == SM_GATHER_CHECKPOINT) {
                    std::unique_lock lock(context->mutex);
                    wait_active(*context, lock, false);
                    if (action.code < context->gather_progress.elapsed_ms)
                        throw std::runtime_error("Gather checkpoint moved backwards");
                    context->gather_progress.elapsed_ms = action.code;
                } else if (action.kind == SM_GATHER_HOTBAR_TAP) {
                    gather_hotbar_tap(*context, action);
                } else {
                    std::unique_lock lock(context->mutex);
                    wait_active(*context, lock, false);
                    apply_input(*context, action);
                }
                ++index;
            }
            {
                std::unique_lock lock(context->mutex);
                wait_active(*context, lock, false);
                if (!release_inputs(*context, true)) throw std::runtime_error(context->message);
                ++context->completed_loops;
                if (context->loops && context->completed_loops >= context->loops) break;
            }
            // An empty-delay input-only loop still yields to cancellation and
            // avoids flooding the OS event queue at the end of every pass.
            wait_time(*context, 1ms);
        }
        finish_context(context);
    } catch (const std::exception& error) {
        finish_context(context, error.what());
    } catch (...) {
        finish_context(context, "The native macro worker stopped unexpectedly");
    }
}
void finalize_recording(Context& context) {
    if (context.recording_finalized) return;
    context.recording_finalized = true;
    std::set<uint32_t> keys;
    std::set<uint32_t> buttons;
    for (const auto& action : context.recording) {
        if (action.kind == SM_KEY_DOWN) keys.insert(action.code);
        else if (action.kind == SM_KEY_UP) keys.erase(action.code);
        else if (action.kind == SM_MOUSE_DOWN) buttons.insert(action.code);
        else if (action.kind == SM_MOUSE_UP) buttons.erase(action.code);
    }
    const auto now = platform::monotonic_us();
    const auto delta = now > context.last_recorded_us ? now - context.last_recorded_us : 0;
    auto delay = static_cast<uint32_t>(std::min<uint64_t>(delta / 1000, 86'400'000));
    const auto append = [&](uint32_t kind, uint32_t code) {
        SMAction release = {};
        release.kind = kind;
        release.code = code;
        release.x = context.cursor_x;
        release.y = context.cursor_y;
        release.delay_ms = delay;
        delay = 0;
        context.recording.push_back(release);
    };
    for (const auto key : keys) append(SM_KEY_UP, key);
    for (const auto button : buttons) append(SM_MOUSE_UP, button);
    finalize_clock(context);
}
void stop_recording(uint64_t id) {
    std::lock_guard operation(recording_operation);
    if (recording_context != id) return;
    platform::recording_stop();
    recording_context = 0;
}
void stop_context(const std::shared_ptr<Context>& context) {
    bool recording = false;
    bool released = false;
    {
        std::lock_guard lock(context->mutex);
        recording = context->state == SM_RECORDING;
        if (recording) finalize_recording(*context);
        finalize_clock(*context);
        context->cancel = true;
        context->state = SM_STOPPED;
        context->recording_stopped = true;
        released = release_inputs(*context, true);
        if (!released) context->state = SM_ERROR;
        if (released) free_input(context->id);
        context->condition.notify_all();
    }
    if (recording) stop_recording(context->id);
}
void start_monitor() {
    std::call_once(monitor_once, [] {
        monitor.thread = std::thread([] {
            while (!monitor.stop.load(std::memory_order_relaxed)) {
                std::shared_ptr<Context> active;
                {
                    std::lock_guard lock(manager_mutex);
                    const auto found = contexts.find(input_owner);
                    if (found != contexts.end()) active = found->second;
                }
                if (platform::emergency_requested()) {
                    sm_emergency_stop();
                } else if (active) {
                    bool recording = false;
                    {
                        std::lock_guard lock(active->mutex);
                        recording = active->state == SM_RECORDING;
                    }
                    if (recording) {
                        try { validate_focus(*active); }
                        catch (...) { stop_context(active); }
                    }
                }
                std::this_thread::sleep_for(20ms);
            }
        });
    });
}
std::unordered_map<uint64_t, std::shared_ptr<const ImageTemplate>> validate_actions(const SMAction* actions, size_t count, bool one_pass) {
    std::unordered_map<uint64_t, std::shared_ptr<const ImageTemplate>> images;
    if (!actions || !count || count > SM_MAX_ACTIONS)
        throw std::runtime_error("A macro needs between 1 and 100000 actions");
    size_t tool_scope = 0;
    std::vector<size_t> tool_scopes;
    for (size_t index = 0; index < count; ++index) {
        const auto& action = actions[index];
        if (action.kind > SM_GATHER_HOTBAR_TAP || action.delay_ms > 86'400'000 || action.duration_ms > 86'400'000)
            throw std::runtime_error("The macro contains an invalid action or duration");
        if ((action.kind == SM_IF_IMAGE && action.reserved > 1) ||
            (action.kind != SM_IF_IMAGE && action.reserved != 0))
            throw std::runtime_error("The action contains unsupported conditional flags");
        if ((action.kind == SM_KEY_DOWN || action.kind == SM_KEY_UP) &&
            !(action.code >= 4 && action.code <= 0xE7))
            throw std::runtime_error("The key must be a physical USB HID keyboard usage");
        if ((action.kind == SM_MOUSE_DOWN || action.kind == SM_MOUSE_UP) && (action.code < 1 || action.code > 3))
            throw std::runtime_error("Choose the left, right, or middle mouse button");
        if (action.kind == SM_GATHER_CHECKPOINT &&
            (!one_pass || action.delay_ms || action.duration_ms || action.code > max_gather_ms))
            throw std::runtime_error("Invalid Gather checkpoint");
        if (action.kind == SM_GATHER_HOTBAR_TAP &&
            (!one_pass || action.delay_ms || action.duration_ms != SM_HOTBAR_TAP_MS ||
             action.code < 30 || action.code > 38 || uint32_t(action.x) >= SM_MAX_HOTBAR_RULES))
            throw std::runtime_error("Invalid Gather hotbar tap");
        if (action.kind == SM_BEGIN_TOOL_CLICKS || action.kind == SM_END_TOOL_CLICKS) {
            const bool begin = action.kind == SM_BEGIN_TOOL_CLICKS;
            if (begin == (tool_scope != 0) || action.delay_ms || action.duration_ms)
                throw std::runtime_error("Invalid tool-click boundaries");
            if (tool_scopes.empty()) tool_scopes.resize(count + 1);
            tool_scope = begin ? index + 1 : 0;
        } else if (tool_scope && action.kind >= SM_MOUSE_MOVE && action.kind <= SM_MOUSE_UP) {
            throw std::runtime_error("Recorded mouse inputs cannot run with tool clicks");
        }
        if (!tool_scopes.empty()) tool_scopes[index + 1] = tool_scope;
        if (action.kind == SM_WAIT_IMAGE || action.kind == SM_IF_IMAGE) {
            if (!std::isfinite(action.threshold) || action.threshold < 0 || action.threshold > 1)
                throw std::runtime_error("Image confidence must be between zero and one");
            images.emplace(action.template_id, find_template(action.template_id));
            if (action.kind == SM_WAIT_IMAGE && !action.duration_ms)
                throw std::runtime_error("An image wait needs a positive timeout");
            if (action.skip_count > count - index - 1)
                throw std::runtime_error("The conditional image branch is outside the macro");
        }
    }
    if (tool_scope) throw std::runtime_error("Tool clicks must end within the macro");
    if (!tool_scopes.empty()) {
        for (size_t index = 0; index < count; ++index) {
            if (actions[index].kind == SM_IF_IMAGE &&
                tool_scopes[index] != tool_scopes[index + 1 + actions[index].skip_count])
                throw std::runtime_error("An image branch bypasses a tool-click boundary");
        }
    }
    return images;
}
}

extern "C" {
uint32_t sm_abi_version(void) { return SM_ABI_VERSION; }
int sm_capabilities(SMCapabilities* out) {
    if (!out) return -1;
    try {
        *out = {};
        const auto capability = platform::capabilities();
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
        write_text(out->backend, sizeof(out->backend), capability.input_backend);
        return 0;
    } catch (...) { return -1; }
}
int sm_request_permissions(SMCapabilities* out) {
    if (!out) return -1;
    try {
        platform::capabilities(true);
        return sm_capabilities(out);
    } catch (...) { return -1; }
}
uint64_t sm_context_create(SMTarget target, char* error, size_t capacity) {
    try {
        std::lock_guard lifecycle(lifecycle_mutex);
        {
            std::lock_guard lock(manager_mutex);
            if (!accepting) throw std::runtime_error("The native macro runtime is shutting down");
        }
        if (target.pid <= 0) throw std::runtime_error("Select a running Roblox process");
        auto context = std::make_shared<Context>();
        context->target = {static_cast<uint32_t>(target.pid), target.window};
        const auto window = platform::inspect(context->target);
        if (!window.exists || !window.window_id)
            throw std::runtime_error("The selected process has no available window");
        if (target.window && window.window_id != target.window)
            throw std::runtime_error("The selected window no longer belongs to this process");
        context->target.window_id = window.window_id;
        start_monitor();
        {
            std::lock_guard lock(manager_mutex);
            if (contexts.size() >= max_contexts) throw std::runtime_error("Too many macro contexts");
            context->id = next_context++;
            contexts.emplace(context->id, context);
        }
        return context->id;
    } catch (const std::exception& exception) { fail(error, capacity, exception.what()); return 0; }
    catch (...) { fail(error, capacity, "The native macro context could not be created"); return 0; }
}
int sm_context_destroy(uint64_t id, char* error, size_t capacity) {
    try {
        const auto context = find_context(id);
        std::lock_guard operation(context->operation);
        { std::lock_guard lock(context->mutex); ensure_live(*context); }
        stop_context(context);
        if (context->worker.joinable()) context->worker.join();
        {
            std::lock_guard lock(context->mutex);
            if (!context->delivered_keys.empty() || !context->delivered_buttons.empty())
                throw std::runtime_error("Input cleanup failed. Release all keys before removing this context.");
            context->removed = true;
            std::lock_guard manager_lock(manager_mutex);
            contexts.erase(id);
        }
        return 0;
    } catch (const std::exception& exception) { return fail(error, capacity, exception.what()); }
    catch (...) { return fail(error, capacity, "The macro context could not be destroyed"); }
}
int sm_focus(uint64_t id, char* error, size_t capacity) {
    try {
        const auto generation = emergency_generation.load();
        std::lock_guard lifecycle(lifecycle_mutex);
        const auto context = find_context(id);
        std::lock_guard operation(context->operation);
        { std::lock_guard lock(context->mutex); ensure_live(*context); }
        const FocusReservation reservation(id);
        if (emergency_generation.load() != generation || platform::emergency_requested())
            throw std::runtime_error("Window focus was cancelled by Emergency Stop");
        const auto focused = platform::focus(context->target);
        if (!focused) throw std::runtime_error(focused.error);
        if (emergency_generation.load() != generation || platform::emergency_requested())
            throw std::runtime_error("Window focus was cancelled by Emergency Stop");
        validate_focus(*context);
        write_text(error, capacity, "");
        return 0;
    } catch (const std::exception& exception) { return fail(error, capacity, exception.what()); }
    catch (...) { return fail(error, capacity, "The selected window could not be focused"); }
}
int sm_start(uint64_t id, const SMAction* actions, size_t count, uint32_t loops,
             double speed, char* error, size_t capacity) {
    try {
        const auto generation = emergency_generation.load();
        auto images = validate_actions(actions, count, loops == 1 && speed == 1.0);
        if (!std::isfinite(speed) || speed < 0.1 || speed > 10)
            throw std::runtime_error("Playback speed must be between 0.1 and 10");
        const auto context = find_context(id);
        std::lock_guard operation(context->operation);
        {
            std::lock_guard lock(context->mutex);
            ensure_live(*context);
            if (context->state == SM_RUNNING || context->state == SM_PAUSED || context->state == SM_RECORDING)
                throw std::runtime_error("Stop the current macro or recording before starting another");
            if (!context->delivered_keys.empty() || !context->delivered_buttons.empty())
                throw std::runtime_error("Previous input cleanup failed. Release all keys before starting again.");
        }
        if (context->worker.joinable()) context->worker.join();
        const auto capability = platform::capabilities();
        if (!capability.keyboard || !capability.mouse)
            throw std::runtime_error("Native input permission is required before playback");
        if (!capability.input_monitoring)
            throw std::runtime_error("Input Monitoring permission is required for the global emergency stop before playback");
        validate_focus(*context);
        std::unique_lock lock(context->mutex);
        claim_input(id);
        if (emergency_generation.load() != generation || platform::emergency_requested()) {
            free_input(id);
            throw std::runtime_error("Macro start was cancelled by Emergency Stop");
        }
        try {
            context->actions.assign(actions, actions + count);
            context->images = std::move(images);
            context->cancel = false;
            context->restore = false;
            context->generation = generation;
            context->loops = loops;
            context->speed = speed;
            context->index = 0;
            context->completed_loops = 0;
            context->dispatched = 0;
            context->gather_progress = {};
            context->started_us = platform::monotonic_us();
            context->elapsed_us = 0;
            context->elapsed_finalized = false;
            context->paused_us = 0;
            context->pause_started_us = 0;
            context->message.clear();
            context->state = SM_RUNNING;
            context->worker = std::thread(run, context);
        } catch (...) {
            context->cancel = true;
            context->state = SM_ERROR;
            context->message = "The native worker could not be created";
            finalize_clock(*context);
            context->images.clear();
            free_input(id);
            throw;
        }
        return 0;
    } catch (const std::exception& exception) { return fail(error, capacity, exception.what()); }
    catch (...) { return fail(error, capacity, "The native macro could not start"); }
}
int sm_control(uint64_t id, uint32_t command, char* error, size_t capacity) {
    try {
        const auto generation = emergency_generation.load();
        const auto context = find_context(id);
        std::lock_guard operation(context->operation);
        { std::lock_guard lock(context->mutex); ensure_live(*context); }
        if (command == SM_STOP) {
            stop_context(context);
            if (context->worker.joinable()) context->worker.join();
            std::lock_guard lock(context->mutex);
            if (!context->delivered_keys.empty() || !context->delivered_buttons.empty())
                throw std::runtime_error("Some held inputs could not be released. Retry Release all keys.");
            return 0;
        }
        std::lock_guard lock(context->mutex);
        if (command == SM_PAUSE) {
            if (context->state != SM_RUNNING) throw std::runtime_error("Only a running macro can be paused");
            // Resume can be paused again before the worker restores its keys.
            // Retain that pending cursor across the second successful Pause.
            const bool pending_restore = context->restore && context->paused_movement_deadline_valid;
            const auto deadline = pending_restore ? context->paused_movement_deadline_us : context->movement_deadline_us;
            const bool preserve_deadline = pending_restore ||
                (context->movement_clock_running && context->movement_deadline_valid);
            context->paused_movement_deadline_valid = false;
            pause_clock(*context);
            context->state = SM_PAUSED;
            if (!release_inputs(*context, false)) {
                context->condition.notify_all();
                throw std::runtime_error(context->message);
            }
            context->paused_movement_deadline_us = deadline;
            context->paused_movement_deadline_valid = preserve_deadline;
            free_input(id);
        } else if (command == SM_RESUME) {
            if (context->state != SM_PAUSED) throw std::runtime_error("Only a paused macro can be resumed");
            if (!context->delivered_keys.empty() || !context->delivered_buttons.empty())
                throw std::runtime_error("Input cleanup failed. Release all keys before resuming.");
            validate_focus(*context);
            const auto capability = platform::capabilities();
            if (!capability.keyboard || !capability.mouse || !capability.input_monitoring)
                throw std::runtime_error("Native input and Input Monitoring permissions are required before resuming");
            claim_input(id);
            if (emergency_generation.load() != generation || platform::emergency_requested()) {
                free_input(id);
                throw std::runtime_error("Macro resume was cancelled by Emergency Stop");
            }
            resume_clock(*context);
            context->restore = true;
            context->state = SM_RUNNING;
        } else if (command == SM_RELEASE_ALL) {
            if (context->state == SM_RECORDING)
                throw std::runtime_error("Stop recording before releasing playback inputs");
            // Continue only after explicit Resume, so a release cannot leave a
            // running worker halfway through a key combination.
            if (context->state == SM_RUNNING) {
                pause_clock(*context);
                context->state = SM_PAUSED;
            }
            context->restore = false;
            if (!release_inputs(*context, true)) {
                context->condition.notify_all();
                throw std::runtime_error(context->message);
            }
            free_input(id);
        } else throw std::runtime_error("Unknown macro control");
        context->condition.notify_all();
        return 0;
    } catch (const std::exception& exception) { return fail(error, capacity, exception.what()); }
    catch (...) { return fail(error, capacity, "The macro control failed"); }
}
void sm_emergency_stop(void) {
    emergency_generation.fetch_add(1);
    std::vector<std::shared_ptr<Context>> snapshot;
    {
        std::lock_guard lock(manager_mutex);
        for (const auto& [id, context] : contexts) snapshot.push_back(context);
    }
    for (const auto& context : snapshot) stop_context(context);
}
void sm_shutdown(void) {
    std::lock_guard lifecycle(lifecycle_mutex);
    {
        std::lock_guard lock(manager_mutex);
        accepting = false;
    }
    sm_emergency_stop();
    monitor.stop.store(true, std::memory_order_relaxed);
    if (monitor.thread.joinable()) monitor.thread.join();
    std::vector<std::shared_ptr<Context>> snapshot;
    {
        std::lock_guard lock(manager_mutex);
        for (const auto& [id, context] : contexts) snapshot.push_back(context);
        templates.clear();
        template_references.clear();
    }
    for (const auto& context : snapshot) {
        std::lock_guard operation(context->operation);
        if (context->worker.joinable()) context->worker.join();
        std::lock_guard lock(context->mutex);
        // Failed releases keep their context and ownership available for an
        // explicit cleanup retry before the caller unloads the library.
        if (context->delivered_keys.empty() && context->delivered_buttons.empty()) {
            context->removed = true;
            std::lock_guard manager_lock(manager_mutex);
            contexts.erase(context->id);
        }
    }
    platform::shutdown();
}
int sm_status(uint64_t id, SMStatus* out, char* error, size_t capacity) {
    try {
        if (!out) throw std::runtime_error("Missing macro status output");
        const auto context = find_context(id);
        const auto info = platform::inspect(context->target);
        std::lock_guard lock(context->mutex);
        ensure_live(*context);
        *out = {};
        out->context_id = id;
        out->target = {static_cast<int32_t>(context->target.pid), 0, context->target.window_id};
        out->state = context->state;
        out->action_index = context->index;
        out->completed_loops = context->completed_loops;
        out->dispatched_events = context->dispatched;
        out->elapsed_ms = active_elapsed_us(*context) / 1000;
        out->held_keys = static_cast<uint32_t>(context->delivered_keys.size());
        out->held_buttons = static_cast<uint32_t>(context->delivered_buttons.size());
        out->cursor_x = context->cursor_x;
        out->cursor_y = context->cursor_y;
        out->focused = info.focused;
        out->minimized = info.minimized;
        out->exists = info.exists;
        out->recording_actions = static_cast<uint32_t>(context->recording.size());
        out->width = info.width;
        out->height = info.height;
        write_text(out->message, sizeof(out->message), context->message);
        return 0;
    } catch (const std::exception& exception) { return fail(error, capacity, exception.what()); }
    catch (...) { return fail(error, capacity, "The macro status is unavailable"); }
}
int sm_movement_time(uint64_t id, uint64_t* out_ms, char* error, size_t capacity) {
    try {
        if (!out_ms) throw std::runtime_error("Missing movement time output");
        const auto context = find_context(id);
        std::lock_guard lock(context->mutex);
        ensure_live(*context);
        *out_ms = movement_elapsed_us(*context) / 1000;
        return 0;
    } catch (const std::exception& exception) { return fail(error, capacity, exception.what()); }
    catch (...) { return fail(error, capacity, "The movement time is unavailable"); }
}
int sm_gather_progress(uint64_t id, SMGatherProgress* out, char* error, size_t capacity) {
    try {
        if (!out) throw std::runtime_error("Missing Gather progress output");
        const auto context = find_context(id);
        std::lock_guard lock(context->mutex);
        ensure_live(*context);
        *out = context->gather_progress;
        return 0;
    } catch (const std::exception& exception) { return fail(error, capacity, exception.what()); }
    catch (...) { return fail(error, capacity, "Gather progress is unavailable"); }
}
int sm_record_begin(uint64_t id, char* error, size_t capacity) {
    try {
        const auto generation = emergency_generation.load();
        const auto context = find_context(id);
        std::lock_guard operation(context->operation);
        {
            std::lock_guard lock(context->mutex);
            ensure_live(*context);
            if (context->state == SM_RUNNING || context->state == SM_PAUSED || context->state == SM_RECORDING)
                throw std::runtime_error("Stop playback or the current recording first");
            if (!context->delivered_keys.empty() || !context->delivered_buttons.empty())
                throw std::runtime_error("Previous input cleanup failed. Release all keys before recording.");
        }
        if (context->worker.joinable()) context->worker.join();
        validate_focus(*context);
        const auto capability = platform::capabilities();
        if (!capability.recording || !capability.keyboard || !capability.input_monitoring)
            throw std::runtime_error("Native recording and Input Monitoring permissions are required");
        std::unique_lock recording_lock(recording_operation);
        if (recording_context)
            throw std::runtime_error("Another native recording is still stopping. Try again after it finishes.");
        {
            std::lock_guard lock(context->mutex);
            claim_input(id);
            if (emergency_generation.load() != generation || platform::emergency_requested())
                { free_input(id); throw std::runtime_error("Recording start was cancelled by Emergency Stop"); }
            context->recording.clear();
            context->cancel = false;
            context->recording_stopped = false;
            context->recording_finalized = false;
            context->had_recording = true;
            context->generation = generation;
            context->started_us = platform::monotonic_us();
            context->last_recorded_us = context->started_us;
            context->elapsed_us = 0;
            context->elapsed_finalized = false;
            context->paused_us = 0;
            context->pause_started_us = 0;
            context->message.clear();
            context->state = SM_RECORDING;
        }
        {
            std::lock_guard lock(context->mutex);
            if (context->cancel || context->state != SM_RECORDING)
                throw std::runtime_error("Recording was cancelled");
        }
        recording_context = id;
        std::weak_ptr<Context> weak = context;
        const auto observed = [weak](const platform::InputEvent& event) {
            if (const auto current = weak.lock()) {
                const auto kind = static_cast<uint32_t>(event.kind);
                if (kind < SM_KEY_DOWN || kind > SM_SCROLL ||
                    ((kind == SM_KEY_DOWN || kind == SM_KEY_UP) && (event.key < 4 || event.key > 0xE7)) ||
                    ((kind == SM_MOUSE_DOWN || kind == SM_MOUSE_UP) && event.button > 2) ||
                    !std::isfinite(event.x) || !std::isfinite(event.y) ||
                    event.x < std::numeric_limits<int32_t>::min() || event.x > std::numeric_limits<int32_t>::max() ||
                    event.y < std::numeric_limits<int32_t>::min() || event.y > std::numeric_limits<int32_t>::max()) return;
                try { validate_focus(*current); } catch (...) { return; }
                std::lock_guard lock(current->mutex);
                if (current->state != SM_RECORDING || current->recording_stopped || current->cancel) return;
                if (current->generation != emergency_generation.load() || platform::emergency_requested()) {
                    current->recording_stopped = true;
                    return;
                }
                if (current->recording.size() >= SM_MAX_ACTIONS - 512) {
                    current->message = "Recording reached its action limit. Stop and save it.";
                    current->recording_stopped = true;
                    return;
                }
                SMAction action = {};
                action.kind = static_cast<uint32_t>(event.kind);
                action.code = event.kind == platform::EventKind::key_down || event.kind == platform::EventKind::key_up ? event.key : event.button + 1;
                action.x = event.kind == platform::EventKind::scroll ? event.scroll_x : static_cast<int32_t>(event.x);
                action.y = event.kind == platform::EventKind::scroll ? event.scroll_y : static_cast<int32_t>(event.y);
                const auto time = event.timestamp_us ? event.timestamp_us : platform::monotonic_us();
                const auto delta = time > current->last_recorded_us ? time - current->last_recorded_us : 0;
                action.delay_ms = static_cast<uint32_t>(std::min<uint64_t>(delta / 1000, 86'400'000));
                current->last_recorded_us = std::max(time, current->last_recorded_us);
                current->recording.push_back(action);
                if (event.kind == platform::EventKind::mouse_move || event.kind == platform::EventKind::button_down || event.kind == platform::EventKind::button_up) {
                    current->cursor_x = action.x;
                    current->cursor_y = action.y;
                }
            }
        };
        platform::Result result;
        try {
            result = platform::recording_start(context->target, observed);
        } catch (...) {
            // An adapter can fail after it has installed its callback. Drain
            // the exact session before releasing its token and ownership.
            recording_lock.unlock();
            stop_recording(id);
            stop_context(context);
            throw;
        }
        recording_lock.unlock();
        bool cancelled = false;
        {
            std::lock_guard lock(context->mutex);
            cancelled = context->cancel || context->state != SM_RECORDING || emergency_generation.load() != generation;
        }
        if (!result || cancelled) {
            stop_recording(id);
            stop_context(context);
            throw std::runtime_error(cancelled ? "Recording was cancelled" : result.error);
        }
        return 0;
    } catch (const std::exception& exception) { return fail(error, capacity, exception.what()); }
    catch (...) { return fail(error, capacity, "Native recording could not start"); }
}
int sm_record_end(uint64_t id, SMAction* actions, size_t action_capacity, size_t* count,
                  char* error, size_t capacity) {
    try {
        if (!count) throw std::runtime_error("Missing recording count output");
        const auto context = find_context(id);
        std::lock_guard operation(context->operation);
        bool should_stop = false;
        {
            std::lock_guard lock(context->mutex);
            ensure_live(*context);
            if (!context->had_recording) throw std::runtime_error("This context has no recording");
            if (context->state == SM_RUNNING || context->state == SM_PAUSED)
                throw std::runtime_error("Stop playback before retrieving a recording");
            should_stop = context->state == SM_RECORDING;
            finalize_recording(*context);
            context->recording_stopped = true;
            if (should_stop) context->state = SM_STOPPED;
        }
        stop_recording(id);
        std::lock_guard lock(context->mutex);
        if (context->delivered_keys.empty() && context->delivered_buttons.empty()) free_input(id);
        *count = context->recording.size();
        if (!actions) return 0;
        if (action_capacity < *count) throw std::runtime_error("The recording output buffer is too small");
        std::copy(context->recording.begin(), context->recording.end(), actions);
        return 0;
    } catch (const std::exception& exception) { return fail(error, capacity, exception.what()); }
    catch (...) { return fail(error, capacity, "The recording could not be retrieved"); }
}
int sm_capture(uint64_t id, SMFrame* out, uint8_t* pixels, size_t pixel_capacity,
               size_t* required, char* error, size_t capacity) {
    try {
        if (!out || !required) throw std::runtime_error("Missing frame metadata output");
        const auto context = find_context(id);
        { std::lock_guard lock(context->mutex); ensure_live(*context); }
        if (!pixels) {
            const auto info = platform::inspect(context->target);
            if (!info.exists || info.window_id != context->target.window_id || !info.width || !info.height ||
                info.width > 8192 || info.height > 8192)
                throw std::runtime_error("The capture window is unavailable or too large");
            std::lock_guard lock(context->mutex);
            ensure_live(*context);
            *out = {info.width, info.height, info.width * 4, 0, 0, context->target.window_id};
            *required = uint64_t(info.width) * info.height * 4;
            return 0;
        }
        const auto frame = capture_fresh(context->target);
        std::lock_guard lock(context->mutex);
        ensure_live(*context);
        *required = frame.bgra.size();
        *out = {frame.width, frame.height, frame.stride, 0, frame.timestamp_us * 1000, frame.source_id};
        if (pixel_capacity < *required) throw std::runtime_error("The capture window resized. Retry with the new frame size.");
        std::copy(frame.bgra.begin(), frame.bgra.end(), pixels);
        return 0;
    } catch (const std::exception& exception) { return fail(error, capacity, exception.what()); }
    catch (...) { return fail(error, capacity, "Native capture failed"); }
}
uint64_t sm_template_create(const uint8_t* bgra, uint32_t width, uint32_t height,
                            uint32_t stride, char* error, size_t capacity) {
    try {
        const uint64_t bytes = uint64_t(width) * height * 4;
        if (!bgra || !width || !height || width > 2048 || height > 2048 || stride < uint64_t(width) * 4 || bytes > max_template_bytes)
            throw std::runtime_error("Use a BGRA image template between 1 and 2048 pixels per dimension");
        auto image = std::make_shared<ImageTemplate>();
        image->width = width;
        image->height = height;
        image->bgra.resize(bytes);
        for (uint32_t row = 0; row < height; ++row)
            std::memcpy(image->bgra.data() + uint64_t(row) * width * 4, bgra + uint64_t(row) * stride, uint64_t(width) * 4);
        std::lock_guard lock(manager_mutex);
        if (!accepting) throw std::runtime_error("The native macro runtime is shutting down");
        for (const auto& [id, previous] : templates) {
            if (previous->width == width && previous->height == height && previous->bgra == image->bgra) {
                ++template_references[id];
                return id;
            }
        }
        size_t resident_bytes = 0;
        std::erase_if(resident_templates, [&](const auto& weak) {
            const auto previous = weak.lock();
            if (!previous) return true;
            resident_bytes += previous->bgra.size();
            return false;
        });
        if (resident_templates.size() >= max_templates || resident_bytes + bytes > max_template_bytes)
            throw std::runtime_error("The shared image-template memory budget is full");
        const auto id = next_template++;
        resident_templates.push_back(image);
        templates.emplace(id, std::move(image));
        template_references.emplace(id, 1);
        return id;
    } catch (const std::exception& exception) { fail(error, capacity, exception.what()); return 0; }
    catch (...) { fail(error, capacity, "The image template could not be created"); return 0; }
}
void sm_template_destroy(uint64_t id) {
    std::lock_guard lock(manager_mutex);
    const auto found = templates.find(id);
    if (found == templates.end()) return;
    if (--template_references.at(id)) return;
    template_references.erase(id);
    templates.erase(found);
}
int sm_template_match(uint64_t id, uint64_t template_id, int32_t x, int32_t y,
                      double* score, SMFrame* out, char* error, size_t capacity) {
    try {
        if (!score || !out) throw std::runtime_error("Missing image-match output");
        const auto context = find_context(id);
        { std::lock_guard lock(context->mutex); ensure_live(*context); }
        const auto image = find_template(template_id);
        const auto frame = capture_fresh(context->target);
        const auto matched = match_image(frame, *image, x, y);
        std::lock_guard lock(context->mutex);
        ensure_live(*context);
        *score = matched;
        *out = {frame.width, frame.height, frame.stride, 0, frame.timestamp_us * 1000, frame.source_id};
        return 0;
    } catch (const std::exception& exception) { return fail(error, capacity, exception.what()); }
    catch (...) { return fail(error, capacity, "The image match failed"); }
}
}
