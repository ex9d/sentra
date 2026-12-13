#include "sentra_macro.h"
#include "platform_fake.hpp"
#include <chrono>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <condition_variable>
#include <future>
#include <iostream>
#include <mutex>
#include <stdexcept>
#include <thread>
#include <vector>
using namespace std::chrono_literals;
namespace {
char error[SM_ERROR_CAPACITY] = {};
void require(bool condition, const char* message) {
    if (!condition) throw std::runtime_error(std::string(message) + ": " + error);
}
SMStatus status(uint64_t id) {
    SMStatus result = {};
    require(sm_status(id, &result, error, sizeof(error)) == 0, "Read status");
    return result;
}
void await_state(uint64_t id, uint32_t expected) {
    const auto deadline = std::chrono::steady_clock::now() + 2s;
    while (std::chrono::steady_clock::now() < deadline) {
        if (status(id).state == expected) return;
        std::this_thread::sleep_for(2ms);
    }
    throw std::runtime_error("Timed out waiting for state " + std::to_string(expected));
}
uint64_t context() {
    const auto id = sm_context_create({42, 0, 0}, error, sizeof(error));
    require(id != 0, "Create target");
    require(status(id).target.window == 77, "Resolve stable window identity");
    return id;
}
void destroy(uint64_t id) { require(sm_context_destroy(id, error, sizeof(error)) == 0, "Destroy context"); }
SMAction key(uint32_t kind, uint32_t code, uint32_t delay = 0) {
    SMAction action = {};
    action.kind = kind;
    action.code = code;
    action.delay_ms = delay;
    return action;
}
SMAction delay(uint32_t duration) {
    SMAction action = {};
    action.duration_ms = duration;
    return action;
}
SMAction tool_clicks(uint32_t boundary) {
    SMAction action = {};
    action.kind = boundary;
    action.x = 4;
    action.y = 3;
    return action;
}
SMAction gather_checkpoint(uint32_t elapsed) { return key(SM_GATHER_CHECKPOINT, elapsed); }
SMAction hotbar_tap(uint32_t slot, int32_t rule) {
    auto action = key(SM_GATHER_HOTBAR_TAP, 29 + slot);
    action.x = rule;
    action.duration_ms = SM_HOTBAR_TAP_MS;
    return action;
}
SMGatherProgress gather_progress(uint64_t id) {
    SMGatherProgress result = {};
    require(sm_gather_progress(id, &result, error, sizeof(error)) == 0, "Read Gather progress");
    return result;
}
void await_button_down() {
    const auto until = std::chrono::steady_clock::now() + 1s;
    while (std::chrono::steady_clock::now() < until) {
        const auto events = fake::events();
        for (const auto& event : events) {
            if (event.kind == sentra::macro::EventKind::button_down) return;
        }
        std::this_thread::sleep_for(1ms);
    }
    throw std::runtime_error("No native tool click was submitted");
}
struct Gate {
    std::mutex mutex;
    std::condition_variable changed;
    bool entered = false;
    bool open = false;
    void block() {
        std::unique_lock lock(mutex);
        entered = true;
        changed.notify_all();
        if (!changed.wait_for(lock, 2s, [&] { return open; }))
            throw std::runtime_error("Timed out awaiting test gate");
    }
    void await_entry() {
        std::unique_lock lock(mutex);
        if (!changed.wait_for(lock, 2s, [&] { return entered; }))
            throw std::runtime_error("Timed out awaiting native operation");
    }
    void release() { std::lock_guard lock(mutex); open = true; changed.notify_all(); }
};
void explicit_focus() {
    fake::reset();
    const auto id = context();
    fake::focus(false);
    fake::minimized(true);
    std::strcpy(error, "old error");
    require(sm_focus(id, error, sizeof(error)) == 0 && !error[0], "Explicit focus clears the prior error");
    const auto snapshot = status(id);
    require(snapshot.target.window == 77 && snapshot.focused && !snapshot.minimized, "Explicit focus restores the exact pinned window");
    require(snapshot.state == SM_IDLE && snapshot.dispatched_events == 0, "Focus does not start playback");
    require(fake::events().empty() && fake::permission_requests() == 0, "Focus sends no input or permission prompt");
    require(fake::focus_requests() == 1, "Focus invokes only one explicit activation");
    const auto action = delay(1);
    require(sm_start(id, &action, 1, 1, 1, error, sizeof(error)) == 0, "Playback starts after observed focus");
    await_state(id, SM_COMPLETED);
    destroy(id);
}
void focus_readiness_and_errors() {
    fake::reset();
    const auto id = context();
    const auto other = context();
    const auto action = delay(500);
    fake::focus(false);
    require(sm_start(id, &action, 1, 1, 1, error, sizeof(error)) != 0 && fake::focus_requests() == 0, "Playback never focuses implicitly");
    fake::focus_effective(false);
    require(sm_focus(id, error, sizeof(error)) != 0 && std::strstr(error, "foreground focus"), "Focus success requires observed foreground readiness");
    fake::permissions(false);
    require(sm_focus(id, error, sizeof(error)) != 0 && std::strstr(error, "Accessibility"), "Focus reports unavailable control permission");
    require(fake::permission_requests() == 0, "Failed focus never requests permission");
    fake::permissions(true);
    fake::exists(false);
    require(sm_focus(id, error, sizeof(error)) != 0 && std::strstr(error, "unavailable"), "Focus rejects an unavailable pinned target");
    fake::exists(true);
    fake::focus_effective(true);
    fake::window_id(88);
    require(sm_focus(id, error, sizeof(error)) != 0 && std::strstr(error, "window changed"), "Focus verifies exact window identity after activation");
    fake::window_id(77);
    fake::emergency(true);
    const auto attempted = fake::focus_requests();
    require(sm_focus(id, error, sizeof(error)) != 0 && std::strstr(error, "Emergency Stop"), "Physical emergency cancels activation");
    require(fake::focus_requests() == attempted, "Emergency guard runs before OS activation");
    fake::emergency(false);
    require(sm_start(other, &action, 1, 1, 1, error, sizeof(error)) == 0, "Failed focus relinquishes temporary ownership");
    require(sm_control(other, SM_STOP, error, sizeof(error)) == 0, "Stop test owner");
    destroy(id);
    require(sm_focus(id, nullptr, 0) != 0, "Removed contexts cannot focus without an error buffer");
    char truncated[2] = {'x', 'x'};
    require(sm_focus(id, truncated, sizeof(truncated)) != 0 && truncated[1] == '\0', "Focus errors respect buffer bounds");
    require(fake::focus_requests() == attempted, "Removed contexts never reach OS activation");
    require(sm_request_permissions(nullptr) != 0 && fake::permission_requests() == 0, "Null capability output cannot prompt for permissions");
    destroy(other);
}
void focus_ownership_reservation() {
    fake::reset();
    const auto first = context();
    const auto second = context();
    const auto action = delay(500);
    require(sm_start(first, &action, 1, 1, 1, error, sizeof(error)) == 0, "Start foreground owner");
    require(sm_focus(second, error, sizeof(error)) != 0 && fake::focus_requests() == 0, "Focus cannot steal a running context's owner");
    require(sm_focus(first, error, sizeof(error)) == 0, "Current owner can explicitly refocus");
    require(sm_start(second, &action, 1, 1, 1, error, sizeof(error)) != 0, "Refocusing preserves pre-existing ownership");
    require(sm_control(first, SM_STOP, error, sizeof(error)) == 0, "Stop foreground owner");
    Gate gate;
    fake::on_focus([&] { gate.block(); });
    auto pending = std::async(std::launch::async, [&] { char message[512] = {}; return sm_focus(first, message, sizeof(message)); });
    gate.await_entry();
    const auto competing = sm_start(second, &action, 1, 1, 1, error, sizeof(error));
    gate.release();
    require(competing != 0, "Activation reserves foreground ownership while the OS call is pending");
    require(pending.get() == 0, "Pending focus completes after activation");
    fake::on_focus({});
    require(sm_start(second, &action, 1, 1, 1, error, sizeof(error)) == 0, "Completed focus releases a temporary reservation");
    require(sm_control(second, SM_STOP, error, sizeof(error)) == 0, "Stop subsequent owner");
    destroy(first);
    destroy(second);
}
void focus_emergency_and_destroy() {
    fake::reset();
    const auto id = context();
    fake::on_focus([] { sm_emergency_stop(); });
    require(sm_focus(id, error, sizeof(error)) != 0 && std::strstr(error, "Emergency Stop"), "Emergency during OS activation cancels focus success");
    require(fake::events().empty(), "Emergency-cancelled focus sends no input");
    Gate gate;
    fake::on_focus([&] { gate.block(); });
    auto focusing = std::async(std::launch::async, [&] { char message[512] = {}; return sm_focus(id, message, sizeof(message)); });
    gate.await_entry();
    auto removing = std::async(std::launch::async, [&] { char message[512] = {}; return sm_context_destroy(id, message, sizeof(message)); });
    const bool serialized = removing.wait_for(20ms) == std::future_status::timeout;
    gate.release();
    require(serialized && focusing.get() == 0 && removing.get() == 0, "Context removal serializes with activation");
    const auto attempted = fake::focus_requests();
    require(sm_focus(id, error, sizeof(error)) != 0 && fake::focus_requests() == attempted, "Destroyed contexts cannot re-enter activation");
    fake::on_focus({});
}
void playback_cleanup() {
    fake::reset();
    const auto id = context();
    SMAction actions[] = {key(SM_KEY_DOWN, 26), key(SM_KEY_UP, 26, 40)};
    const auto began = std::chrono::steady_clock::now();
    require(sm_start(id, actions, 2, 2, 1.0, error, sizeof(error)) == 0, "Start finite macro");
    await_state(id, SM_COMPLETED);
    require(std::chrono::steady_clock::now() - began >= 75ms, "Preserve event timing");
    const auto snapshot = status(id);
    require(snapshot.completed_loops == 2 && snapshot.dispatched_events == 4 && snapshot.held_keys == 0, "Finite loops and cleanup");
    destroy(id);
}
void gather_hotbar_reports_dispatch_not_plan_completion() {
    using sentra::macro::EventKind;
    fake::reset();
    const auto id = context();
    uint8_t pixels[4] = {128, 128, 128, 128};
    const auto image = sm_template_create(pixels, 1, 1, 4, error, sizeof(error));
    require(image != 0, "Create backpack image");
    auto branch = key(SM_IF_IMAGE, 0);
    branch.template_id = image;
    branch.threshold = .99;
    branch.reserved = 1;
    branch.skip_count = 4;
    // The same physical slot is also used by the ordinary sprinkler action.
    // Neither it nor the return route has anything to do with the report.
    SMAction actions[] = {
        key(SM_KEY_DOWN, 32), key(SM_KEY_UP, 32, 16), gather_checkpoint(0),
        delay(20), gather_checkpoint(20), branch,
        hotbar_tap(3, 0), hotbar_tap(4, 1), delay(20), gather_checkpoint(200),
        key(SM_KEY_DOWN, 55), key(SM_KEY_UP, 55, 25)
    };
    for (const bool full : {false, true}) {
        fake::capture_values({uint8_t(full ? 128 : 0)});
        const auto offset = fake::events().size();
        require(sm_start(id, actions, std::size(actions), 1, 1, error, sizeof(error)) == 0, "Start Gather with an image exit");
        await_state(id, SM_COMPLETED);
        const auto report = gather_progress(id);
        const auto events = fake::events();
        require(report.elapsed_ms == (full ? 20u : 200u), "Credit only the reached checkpoint");
        require(report.after_tap_ms[0] == (full ? 0u : 100u) && report.after_tap_ms[1] == (full ? 0u : 180u),
            "Successful down edges are attributed to the right batch and rule");
        require(events.size() - offset == (full ? 4u : 8u), "Skipped or replaced taps emit no edges");
        require(events.back().key == 55 && events.back().timestamp_us - events[events.size() - 2].timestamp_us >= 24'000,
            "The camera still receives its authored hold on both paths");
        if (!full) {
            const auto& down = events[offset + 2];
            const auto& up = events[offset + 3];
            require(down.kind == EventKind::key_down && up.kind == EventKind::key_up && down.key == 32 && up.key == 32,
                "Submit balanced physical hotbar edges");
            require(up.timestamp_us - down.timestamp_us >= 79'000, "Preserve the 80 ms hotbar hold");
        }
    }
    sm_template_destroy(image);
    destroy(id);
}
void gather_hotbar_pause_does_not_replay_the_pulse() {
    using sentra::macro::EventKind;
    fake::reset();
    const auto id = context();
    SMAction actions[] = {gather_checkpoint(0), delay(10), gather_checkpoint(10), hotbar_tap(1, 0),
                          delay(40), gather_checkpoint(130)};
    require(sm_start(id, actions, std::size(actions), 1, 1, error, sizeof(error)) == 0, "Start a hotbar pulse");
    const auto until = std::chrono::steady_clock::now() + 1s;
    while (gather_progress(id).after_tap_ms[0] == 0 && std::chrono::steady_clock::now() < until)
        std::this_thread::sleep_for(1ms);
    require(gather_progress(id).after_tap_ms[0] == 90 && status(id).held_keys == 1, "Observe a submitted hotbar down edge");
    require(sm_control(id, SM_PAUSE, error, sizeof(error)) == 0, "Pause during hotbar pulse");
    require(status(id).held_keys == 0, "Pause releases the pulse");
    std::this_thread::sleep_for(100ms);
    require(gather_progress(id).elapsed_ms == 10 && fake::events().size() == 2, "Paused wall time and repeated input do not accrue");
    require(sm_control(id, SM_RESUME, error, sizeof(error)) == 0, "Resume after a hotbar pulse");
    await_state(id, SM_COMPLETED);
    const auto events = fake::events();
    require(events.size() == 2 && events[0].kind == EventKind::key_down && events[1].kind == EventKind::key_up,
        "Resume neither repeats a consumable nor sends a stray release");
    const auto report = gather_progress(id);
    require(report.elapsed_ms == 130 && report.after_tap_ms[0] == 90, "Only the authored time and original receipt are retained");
    destroy(id);
}
void gather_hotbar_rejects_unsafe_or_failed_submission() {
    fake::reset();
    const auto id = context();
    const auto bad_rule = hotbar_tap(1, SM_MAX_HOTBAR_RULES);
    require(sm_start(id, &bad_rule, 1, 1, 1, error, sizeof(error)) != 0, "Reject an out-of-range rule index");
    const auto valid = hotbar_tap(1, 0);
    require(sm_start(id, &valid, 1, 0, 1, error, sizeof(error)) != 0, "Reject an endlessly repeated receipt batch");
    SMAction moving[] = {key(SM_KEY_DOWN, 26), valid};
    require(sm_start(id, moving, std::size(moving), 1, 1, error, sizeof(error)) == 0, "Test a nonstationary boundary");
    await_state(id, SM_ERROR);
    require(fake::events().size() == 2 && status(id).held_keys == 0 && gather_progress(id).after_tap_ms[0] == 0,
        "Do not submit or credit a hotbar key while WASD is held");
    fake::fail_sends(true);
    require(sm_start(id, &valid, 1, 1, 1, error, sizeof(error)) == 0, "Test an OS submission failure");
    await_state(id, SM_ERROR);
    require(gather_progress(id).after_tap_ms[0] == 0 && fake::events().size() == 2, "A rejected down edge has no receipt");
    destroy(id);
}
void gather_tool_clicks_and_movement() {
    using sentra::macro::EventKind;
    for (const bool moving : {false, true}) {
        for (const bool enabled : {false, true}) {
            fake::reset();
            const auto id = context();
            std::vector<SMAction> actions{key(SM_KEY_DOWN, 30), key(SM_KEY_UP, 30, 10)};
            if (enabled) actions.push_back(tool_clicks(SM_BEGIN_TOOL_CLICKS));
            if (moving) actions.push_back(key(SM_KEY_DOWN, 26));
            for (int index = 0; index < 7; ++index) actions.push_back(delay(100));
            if (moving) actions.push_back(key(SM_KEY_UP, 26));
            if (enabled) actions.push_back(tool_clicks(SM_END_TOOL_CLICKS));
            actions.push_back(key(SM_KEY_DOWN, 22));
            actions.push_back(key(SM_KEY_UP, 22, 75));
            require(sm_start(id, actions.data(), actions.size(), 1, 1, error, sizeof(error)) == 0, "Start gather timing test");
            await_state(id, SM_COMPLETED);
            const auto events = fake::events();
            require(status(id).held_buttons == 0 && status(id).held_keys == 0, "Gather exits with released inputs");
            require(events[1].kind == EventKind::key_up && events[1].key == 30, "Sprinkler is released before any click");
            require(events[events.size() - 2].kind == EventKind::key_down && events[events.size() - 2].key == 22, "Tool clicks stop before the return route");
            uint64_t walk_began = 0, last_down = 0, last_up = 0;
            size_t presses = 0;
            bool down = false;
            for (const auto& event : events) {
                if (event.kind == EventKind::key_down && event.key == 26) walk_began = event.timestamp_us;
                if (event.kind == EventKind::key_up && event.key == 26) {
                    const auto held = event.timestamp_us - walk_began;
                    // A late release can only make the hold longer, never
                    // shorter, because the deadline is absolute. Shared CI
                    // runners are VMs that occasionally deschedule the worker,
                    // so allow slack while staying below the authored 700 ms
                    // plus one full 250 ms down/up click cycle: a walk stretched
                    // by click work can never finish sooner than 950 ms.
                    if (held < 695'000 || held >= 950'000) {
                        throw std::runtime_error(
                            "Clicking does not stretch the authored 700 ms walk: held " +
                            std::to_string(held) + " us");
                    }
                }
                if (event.kind == EventKind::button_down) {
                    require(!down && event.button == 0 && event.x == 4 && event.y == 3, "Left down at the configured client coordinate");
                    if (last_up) require(event.timestamp_us - last_up >= 198'000, "No catch-up clicks");
                    last_down = event.timestamp_us;
                    down = true;
                    ++presses;
                }
                if (event.kind == EventKind::button_up) {
                    require(down && event.button == 0 && event.x == 4 && event.y == 3, "Each down has one matching left up");
                    require(event.timestamp_us - last_down >= 48'000, "A normal pulse holds long enough to be observed");
                    last_up = event.timestamp_us;
                    down = false;
                }
            }
            require(!down && (enabled ? presses >= 2 && presses <= 3 : presses == 0), "The tool repeats only when enabled");
            destroy(id);
        }
    }
}
void gather_early_return_releases_before_capture() {
    using sentra::macro::EventKind;
    fake::reset();
    const auto id = context();
    const std::vector<uint8_t> pixels(16, 128);
    const auto image = sm_template_create(pixels.data(), 2, 2, 8, error, sizeof(error));
    require(image != 0, "Create backpack test image");
    auto branch = SMAction{};
    branch.kind = SM_IF_IMAGE;
    branch.template_id = image;
    branch.threshold = 1;
    branch.reserved = 1;
    branch.skip_count = 1;
    SMAction actions[] = {tool_clicks(SM_BEGIN_TOOL_CLICKS), delay(20), branch, delay(1000),
        tool_clicks(SM_END_TOOL_CLICKS), key(SM_KEY_DOWN, 4), key(SM_KEY_UP, 4, 60)};
    actions[2].skip_count = 2;
    require(sm_start(id, actions, 7, 1, 1, error, sizeof(error)) != 0, "Reject a branch that would bypass cleanup");
    actions[2] = branch;
    std::atomic<bool> released_before_capture{false};
    fake::on_capture([&] {
        const auto events = fake::events();
        released_before_capture = events.size() == 2 && events[0].kind == EventKind::button_down && events[1].kind == EventKind::button_up;
    });
    require(sm_start(id, actions, 7, 1, 1, error, sizeof(error)) == 0, "Start guarded early return");
    await_state(id, SM_COMPLETED);
    const auto events = fake::events();
    require(released_before_capture && events.size() == 4 && events[2].kind == EventKind::key_down, "Backpack exit captures released input then returns without clicking");
    fake::on_capture({});
    sm_template_destroy(image);
    destroy(id);
}
void gather_click_interruptions_do_not_restore_button_down() {
    using sentra::macro::EventKind;
    const uint32_t interruptions[] = {SM_PAUSE, SM_RELEASE_ALL, SM_STOP, 0};
    for (const auto command : interruptions) {
        fake::reset();
        const auto id = context();
        SMAction actions[] = {tool_clicks(SM_BEGIN_TOOL_CLICKS), delay(630), tool_clicks(SM_END_TOOL_CLICKS)};
        require(sm_start(id, actions, 3, 1, 1, error, sizeof(error)) == 0, "Start interruptible tool click");
        await_button_down();
        if (command) require(sm_control(id, command, error, sizeof(error)) == 0, "Interrupt tool click");
        else {
            fake::focus(false);
            await_state(id, SM_ERROR);
        }
        auto events = fake::events();
        require(events.size() == 2 && events[1].kind == EventKind::button_up && status(id).held_buttons == 0, "Interruption releases the left button");
        if (command == SM_PAUSE || command == SM_RELEASE_ALL) {
            std::this_thread::sleep_for(75ms);
            require(fake::events().size() == 2, "Tool clicks never advance while paused");
            const auto resumed_at = sentra::macro::monotonic_us();
            require(sm_control(id, SM_RESUME, error, sizeof(error)) == 0, "Resume interrupted gather batch");
            await_state(id, SM_COMPLETED);
            events = fake::events();
            if (command == SM_PAUSE) {
                require(events.size() >= 4 && events[2].kind == EventKind::button_down && events[2].timestamp_us - resumed_at >= 195'000, "The interrupted down is not replayed on Resume");
            } else {
                require(events.size() == 2, "Release All clears future tool clicks for this batch");
            }
        }
        destroy(id);
    }
}
void pause_resume_and_ownership() {
    fake::reset();
    const auto first = context();
    const auto second = context();
    SMAction actions[] = {key(SM_KEY_DOWN, 26), key(SM_KEY_UP, 26, 500)};
    require(sm_start(first, actions, 2, 1, 1.0, error, sizeof(error)) == 0, "Start first context");
    std::this_thread::sleep_for(30ms);
    require(sm_start(second, actions, 2, 1, 1.0, error, sizeof(error)) != 0, "Prevent concurrent foreground input");
    require(sm_control(first, SM_PAUSE, error, sizeof(error)) == 0, "Pause first context");
    require(status(first).held_keys == 0, "Pause releases actual inputs");
    const auto paused_elapsed = status(first).elapsed_ms;
    require(sm_start(second, actions, 2, 1, 1.0, error, sizeof(error)) == 0, "Paused context relinquishes ownership");
    std::this_thread::sleep_for(30ms);
    require(status(first).elapsed_ms == paused_elapsed, "A paused context's playback clock stays frozen while another context runs");
    require(sm_control(first, SM_RESUME, error, sizeof(error)) != 0, "Resume respects ownership");
    require(sm_control(second, SM_STOP, error, sizeof(error)) == 0, "Stop second context");
    require(sm_control(first, SM_RESUME, error, sizeof(error)) == 0, "Resume paused macro");
    std::this_thread::sleep_for(30ms);
    require(status(first).held_keys == 1, "Resume restores held combination");
    require(sm_control(first, SM_STOP, error, sizeof(error)) == 0, "Stop releases input");
    require(status(first).held_keys == 0, "Stop cleanup");
    destroy(first);
    destroy(second);
}
void focus_failure() {
    fake::reset();
    const auto id = context();
    SMAction actions[] = {key(SM_KEY_DOWN, 4), key(SM_KEY_UP, 4, 500)};
    require(sm_start(id, actions, 2, 0, 1.0, error, sizeof(error)) == 0, "Start focus guard");
    std::this_thread::sleep_for(30ms);
    fake::focus(false);
    await_state(id, SM_ERROR);
    require(status(id).held_keys == 0, "Focus loss releases input");
    const auto events = fake::events();
    require(events.back().kind == sentra::macro::EventKind::key_up, "Cleanup after losing focus");
    destroy(id);
}
void recording_and_images() {
    fake::reset();
    const auto id = context();
    require(sm_record_begin(id, error, sizeof(error)) == 0, "Start recording");
    sentra::macro::InputEvent event;
    event.kind = sentra::macro::EventKind::key_down;
    event.key = 4;
    event.timestamp_us = sentra::macro::monotonic_us();
    fake::record(event);
    event.kind = sentra::macro::EventKind::key_up;
    event.timestamp_us += 40'000;
    fake::record(event);
    size_t count = 0;
    require(sm_record_end(id, nullptr, 0, &count, error, sizeof(error)) == 0 && count == 2, "Stop and size recording");
    std::vector<SMAction> actions(count);
    require(sm_record_end(id, actions.data(), actions.size(), &count, error, sizeof(error)) == 0, "Read recording");
    require(actions[1].kind == SM_KEY_UP && actions[1].delay_ms == 40, "Recorded key releases and timing");
    std::vector<uint8_t> pixels(16, 128);
    const auto image = sm_template_create(pixels.data(), 2, 2, 8, error, sizeof(error));
    require(image != 0, "Create actual shared image template");
    require(sm_template_create(pixels.data(), 2, 2, 8, error, sizeof(error)) == image, "Share identical templates");
    SMFrame frame = {};
    double score = 0;
    require(sm_template_match(id, image, 1, 1, &score, &frame, error, sizeof(error)) == 0 && std::abs(score - 1) < 0.0001, "Match pixel evidence");
    fake::stale(true);
    require(sm_template_match(id, image, 1, 1, &score, &frame, error, sizeof(error)) != 0, "Reject stale frames");
    fake::stale(false);
    SMAction conditional = {};
    conditional.kind = SM_IF_IMAGE;
    conditional.template_id = image;
    conditional.threshold = 0.95;
    conditional.skip_count = 1;
    conditional.reserved = 1;
    SMAction branches[] = {conditional, key(SM_KEY_DOWN, 5), key(SM_KEY_UP, 5)};
    require(sm_start(id, branches, 3, 1, 1.0, error, sizeof(error)) == 0, "Start inverted image branch");
    await_state(id, SM_COMPLETED);
    require(status(id).dispatched_events == 1, "Inverted image condition skips the matching branch");
    sm_template_destroy(image);
    require(sm_template_match(id, image, 1, 1, &score, &frame, error, sizeof(error)) == 0, "Shared template survives another owner release");
    sm_template_destroy(image);
    require(sm_record_begin(id, error, sizeof(error)) == 0, "Record held input");
    event.kind = sentra::macro::EventKind::key_down;
    event.timestamp_us = sentra::macro::monotonic_us();
    fake::record(event);
    require(sm_record_end(id, nullptr, 0, &count, error, sizeof(error)) == 0 && count == 2, "Balance interrupted recorded holds");
    actions.resize(count);
    require(sm_record_end(id, actions.data(), actions.size(), &count, error, sizeof(error)) == 0 && actions.back().kind == SM_KEY_UP, "Append logical key release");
    destroy(id);
}
void cleanup_failure() {
    fake::reset();
    const auto first = context();
    const auto second = context();
    const SMAction actions[] = {key(SM_KEY_DOWN, 4), key(SM_KEY_UP, 4, 1000)};
    require(sm_start(first, actions, 2, 1, 1.0, error, sizeof(error)) == 0, "Start cleanup-failure target");
    std::this_thread::sleep_for(30ms);
    fake::fail_releases(true);
    require(sm_control(first, SM_STOP, error, sizeof(error)) != 0, "Report failed releases");
    require(status(first).held_keys == 1 && status(first).state == SM_ERROR, "Retain failed input ownership");
    require(sm_start(second, actions, 2, 1, 1.0, error, sizeof(error)) != 0, "Cleanup failure blocks competing input");
    fake::fail_releases(false);
    require(sm_control(first, SM_RELEASE_ALL, error, sizeof(error)) == 0, "Retry failed cleanup");
    require(status(first).held_keys == 0, "Clear state after confirmed OS cleanup");
    destroy(first);
    destroy(second);
}
void invalid_and_emergency() {
    fake::reset();
    const auto id = context();
    SMAction invalid = key(SM_KEY_DOWN, 0);
    require(sm_start(id, &invalid, 1, 1, 1.0, error, sizeof(error)) != 0, "Reject invalid HID usage");
    const SMAction actions[] = {key(SM_KEY_DOWN, 4), key(SM_KEY_UP, 4, 1000)};
    require(sm_start(id, actions, 2, 0, 1.0, error, sizeof(error)) == 0, "Start emergency target");
    std::this_thread::sleep_for(30ms);
    sm_emergency_stop();
    await_state(id, SM_STOPPED);
    require(status(id).held_keys == 0, "Emergency releases held keys");
    destroy(id);
}
void identity_and_resume_guards() {
    fake::reset();
    const auto id = context();
    const SMAction actions[] = {key(SM_KEY_DOWN, 4), key(SM_KEY_UP, 4, 1000)};
    fake::window_id(88);
    require(sm_start(id, actions, 2, 1, 1, error, sizeof(error)) != 0 && fake::events().empty(), "Playback refuses a substituted window identity");
    fake::window_id(77);
    require(sm_start(id, actions, 2, 1, 1, error, sizeof(error)) == 0, "Start resume guard target");
    std::this_thread::sleep_for(30ms);
    require(sm_control(id, SM_PAUSE, error, sizeof(error)) == 0, "Pause resume guard target");
    fake::window_id(88);
    require(sm_control(id, SM_RESUME, error, sizeof(error)) != 0, "Resume requires the pinned window identity");
    fake::window_id(77);
    fake::monitoring(false);
    require(sm_control(id, SM_RESUME, error, sizeof(error)) != 0 && status(id).held_keys == 0, "Resume rechecks emergency-monitoring permission before restoring keys");
    fake::monitoring(true);
    fake::emergency(true);
    require(sm_control(id, SM_RESUME, error, sizeof(error)) != 0 && status(id).held_keys == 0, "Physical emergency prevents Resume");
    fake::emergency(false);
    destroy(id);
}
void recording_ownership_and_event_guards() {
    fake::reset();
    const auto first = context();
    const auto second = context();
    size_t count = 0;
    const auto action = delay(500);
    require(sm_record_end(first, nullptr, 0, &count, error, sizeof(error)) != 0, "Idle contexts cannot retrieve a nonexistent recording");
    require(sm_record_begin(first, error, sizeof(error)) == 0, "Begin recording ownership test");
    require(sm_control(first, SM_RELEASE_ALL, error, sizeof(error)) != 0, "Release all cannot relinquish a live recording owner");
    require(sm_start(second, &action, 1, 1, 1, error, sizeof(error)) != 0, "Recording retains ownership after rejected Release all");
    sentra::macro::InputEvent event;
    event.kind = sentra::macro::EventKind::key_down;
    event.key = 4;
    event.timestamp_us = sentra::macro::monotonic_us() + 20'000;
    fake::window_id(88);
    fake::record(event);
    fake::window_id(77);
    require(status(first).recording_actions == 0, "Recording callback refuses another window before monitor polling");
    event.key = 0;
    fake::record(event);
    require(status(first).recording_actions == 0, "Recording callback refuses invalid key usages");
    event.key = 4;
    fake::record(event);
    event.kind = sentra::macro::EventKind::key_up;
    event.timestamp_us -= 10'000;
    fake::record(event);
    event.kind = sentra::macro::EventKind::mouse_move;
    event.timestamp_us += 20'000;
    fake::record(event);
    require(sm_record_end(first, nullptr, 0, &count, error, sizeof(error)) == 0 && count == 3, "Drain and finalize validated recorded events");
    std::vector<SMAction> recorded(count);
    require(sm_record_end(first, recorded.data(), recorded.size(), &count, error, sizeof(error)) == 0 && recorded.back().delay_ms == 10, "Out-of-order recording timestamps cannot rewind the timing cursor");
    require(sm_start(first, &action, 1, 1, 1, error, sizeof(error)) == 0, "Start playback after recording");
    require(sm_record_end(first, nullptr, 0, &count, error, sizeof(error)) != 0, "Retrieving an old recording cannot free a running playback owner");
    require(sm_start(second, &action, 1, 1, 1, error, sizeof(error)) != 0, "Rejected recording retrieval preserves playback ownership");
    require(sm_control(first, SM_STOP, error, sizeof(error)) == 0, "Stop recording guard playback");
    destroy(first);
    destroy(second);
}
void image_plan_and_timeout_guards() {
    fake::reset();
    const auto id = context();
    const std::vector<uint8_t> pixels(16, 128);
    auto image = sm_template_create(pixels.data(), 2, 2, 8, error, sizeof(error));
    require(image != 0, "Create retained-plan template");
    SMAction conditional = {};
    conditional.kind = SM_IF_IMAGE;
    conditional.template_id = image;
    conditional.threshold = 1;
    conditional.delay_ms = 40;
    require(sm_start(id, &conditional, 1, 1, 1, error, sizeof(error)) == 0, "Start an immutable image plan");
    sm_template_destroy(image);
    await_state(id, SM_COMPLETED);
    require(status(id).message[0] == '\0', "An executing image plan retains pixels after public handle deletion");
    image = sm_template_create(pixels.data(), 2, 2, 8, error, sizeof(error));
    conditional.template_id = image;
    conditional.delay_ms = 0;
    conditional.kind = SM_WAIT_IMAGE;
    conditional.duration_ms = 1;
    fake::capture_values({0, 128});
    const auto before_timeout = fake::capture_requests();
    require(sm_start(id, &conditional, 1, 1, 1, error, sizeof(error)) == 0, "Start bounded image wait");
    await_state(id, SM_ERROR);
    require(fake::capture_requests() == before_timeout + 1 && std::strstr(status(id).message, "timeout"), "A 1ms image wait cannot accept a later frame after its timeout");
    fake::capture_values({128});
    fake::on_capture([] { fake::focus(false); });
    conditional.kind = SM_IF_IMAGE;
    conditional.duration_ms = 0;
    require(sm_start(id, &conditional, 1, 1, 1, error, sizeof(error)) == 0, "Start post-capture focus guard");
    await_state(id, SM_ERROR);
    require(std::strstr(status(id).message, "foreground focus"), "Image decisions recheck focus after acquisition");
    fake::on_capture({});
    fake::focus(true);
    Gate gate;
    const auto before_handoff = fake::capture_requests();
    fake::capture_values({0, 128});
    fake::on_capture([&] { gate.block(); });
    require(sm_start(id, &conditional, 1, 1, 1, error, sizeof(error)) == 0, "Start pause-during-capture target");
    gate.await_entry();
    require(sm_control(id, SM_PAUSE, error, sizeof(error)) == 0, "Pause while capture is pending");
    gate.release();
    std::this_thread::sleep_for(20ms);
    require(status(id).state == SM_PAUSED, "Captured evidence cannot finish a paused plan");
    require(sm_control(id, SM_RESUME, error, sizeof(error)) == 0, "Resume captured image decision");
    await_state(id, SM_COMPLETED);
    require(fake::capture_requests() == before_handoff + 2, "Resuming reacquires evidence instead of deciding from the pre-pause frame");
    fake::on_capture({});
    sm_template_destroy(image);
    destroy(id);
}
void recording_session_interleavings() {
    fake::reset();
    const auto first = context();
    auto second = context();
    require(sm_record_begin(first, error, sizeof(error)) == 0, "Begin recorder drain target");
    Gate drain;
    fake::on_record_stop([&] { drain.block(); });
    auto stopping = std::async(std::launch::async, [&] { char message[512] = {}; return sm_control(first, SM_STOP, message, sizeof(message)); });
    drain.await_entry();
    auto next = std::async(std::launch::async, [&] { char message[512] = {}; return sm_record_begin(second, message, sizeof(message)); });
    const bool waiting = next.wait_for(20ms) == std::future_status::timeout;
    const auto second_state = status(second).state;
    drain.release();
    require(stopping.get() == 0 && next.get() == 0 && waiting && second_state == SM_IDLE, "A new recording cannot claim ownership or replace a session before its predecessor drains");
    fake::on_record_stop({});
    sentra::macro::InputEvent event;
    event.kind = sentra::macro::EventKind::key_down;
    event.key = 4;
    fake::record(event);
    require(status(second).recording_actions == 1, "The replacement recorder remains active after the previous Stop completes");
    size_t count = 0;
    require(sm_record_end(second, nullptr, 0, &count, error, sizeof(error)) == 0 && count == 2, "Finalize replacement recording");
    destroy(second);
    Gate startup;
    fake::on_record_begin([&] { startup.block(); });
    auto beginning = std::async(std::launch::async, [&] { char message[512] = {}; return sm_record_begin(first, message, sizeof(message)); });
    startup.await_entry();
    auto emergency = std::async(std::launch::async, [] { sm_emergency_stop(); });
    await_state(first, SM_STOPPED);
    // This context is created after Emergency Stop took its snapshot, so the
    // assertion below isolates old-startup cleanup from a new emergency stop.
    second = context();
    auto replacement = std::async(std::launch::async, [&] { char message[512] = {}; return sm_record_begin(second, message, sizeof(message)); });
    startup.release();
    require(beginning.get() != 0, "Emergency cancellation during recorder startup is reported");
    emergency.get();
    const auto replacement_result = replacement.get();
    fake::on_record_begin({});
    if (replacement_result != 0)
        require(sm_record_begin(second, error, sizeof(error)) == 0, "Retry a replacement after cancelled startup has drained");
    fake::record(event);
    require(status(second).state == SM_RECORDING && status(second).recording_actions == 1, "Cancelled startup cleanup cannot stop a later recorder's callback");
    require(sm_record_end(second, nullptr, 0, &count, error, sizeof(error)) == 0, "Finalize post-emergency recording");
    destroy(first);
    destroy(second);
}
void image_resident_budget() {
    fake::reset();
    const auto id = context();
    std::vector<uint8_t> pixels(2048 * 2048 * 4, 128);
    std::vector<uint64_t> images;
    for (uint8_t shade = 0; shade < 4; ++shade) {
        pixels[0] = shade;
        const auto image = sm_template_create(pixels.data(), 2048, 2048, 8192, error, sizeof(error));
        require(image != 0, "Create resident image budget entry");
        images.push_back(image);
    }
    SMAction conditional = {};
    conditional.kind = SM_IF_IMAGE;
    conditional.template_id = images[0];
    conditional.threshold = 1;
    conditional.delay_ms = 1000;
    require(sm_start(id, &conditional, 1, 1, 1, error, sizeof(error)) == 0, "Retain an image in a pending plan");
    sm_template_destroy(images[0]);
    pixels[0] = 4;
    require(sm_template_create(pixels.data(), 2048, 2048, 8192, error, sizeof(error)) == 0, "Deleted-but-active image pixels count toward the shared memory budget");
    require(sm_control(id, SM_STOP, error, sizeof(error)) == 0, "Release the image plan's retained pixels");
    const auto replacement = sm_template_create(pixels.data(), 2048, 2048, 8192, error, sizeof(error));
    require(replacement != 0, "Completed cleanup restores the resident image budget");
    for (size_t index = 1; index < images.size(); ++index) sm_template_destroy(images[index]);
    sm_template_destroy(replacement);
    destroy(id);
}
void shutdown_serializes_focus_and_retains_cleanup() {
    fake::reset();
    const auto id = context();
    const SMAction actions[] = {key(SM_KEY_DOWN, 4), key(SM_KEY_UP, 4, 1000)};
    require(sm_start(id, actions, 2, 1, 1, error, sizeof(error)) == 0, "Start final shutdown cleanup target");
    std::this_thread::sleep_for(30ms);
    fake::fail_releases(true);
    require(sm_control(id, SM_STOP, error, sizeof(error)) != 0 && status(id).held_keys == 1, "Retain a failed input release for shutdown");
    require(sm_record_begin(id, error, sizeof(error)) != 0, "Failed playback cleanup blocks recording");
    Gate gate;
    fake::on_focus([&] { gate.block(); });
    auto focusing = std::async(std::launch::async, [&] { char message[512] = {}; return sm_focus(id, message, sizeof(message)); });
    gate.await_entry();
    auto closing = std::async(std::launch::async, [] { sm_shutdown(); });
    const bool serialized = closing.wait_for(20ms) == std::future_status::timeout;
    gate.release();
    require(serialized && focusing.get() == 0, "Final shutdown waits for explicit activation to finish");
    closing.get();
    require(status(id).state == SM_ERROR && status(id).held_keys == 1, "Shutdown retains failed cleanup state and ownership");
    const auto attempted = fake::focus_requests();
    require(sm_focus(id, error, sizeof(error)) != 0 && fake::focus_requests() == attempted, "A closed runtime cannot activate retained cleanup contexts");
    require(sm_context_create({42, 0, 0}, error, sizeof(error)) == 0, "Final shutdown rejects new contexts and monitor restarts");
    fake::on_focus({});
    fake::fail_releases(false);
    require(sm_control(id, SM_RELEASE_ALL, error, sizeof(error)) == 0, "Explicit cleanup remains available after shutdown");
    destroy(id);
}
}
int main() {
    try {
        explicit_focus();
        focus_readiness_and_errors();
        focus_ownership_reservation();
        focus_emergency_and_destroy();
        playback_cleanup();
        gather_hotbar_reports_dispatch_not_plan_completion();
        gather_hotbar_pause_does_not_replay_the_pulse();
        gather_hotbar_rejects_unsafe_or_failed_submission();
        gather_tool_clicks_and_movement();
        gather_early_return_releases_before_capture();
        gather_click_interruptions_do_not_restore_button_down();
        pause_resume_and_ownership();
        focus_failure();
        recording_and_images();
        cleanup_failure();
        invalid_and_emergency();
        identity_and_resume_guards();
        recording_ownership_and_event_guards();
        recording_session_interleavings();
        image_plan_and_timeout_guards();
        image_resident_budget();
        shutdown_serializes_focus_and_retains_cleanup();
        sm_shutdown();
        std::cout << "22 native runtime regression scenarios passed using a deterministic adapter.\n";
        std::cout << "OS input delivery and Roblox compatibility were not exercised.\n";
        return 0;
    } catch (const std::exception& exception) {
        sm_shutdown();
        std::cerr << exception.what() << '\n';
        return 1;
    }
}
