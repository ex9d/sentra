#include "../platform.hpp"
#include "window_match.hpp"

#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#import <ScreenCaptureKit/ScreenCaptureKit.h>

#include <array>
#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <memory>
#include <mutex>
#include <optional>
#include <thread>
#include <utility>

namespace sentra::macro {
namespace {
constexpr int64_t synthetic_marker = 0x53454E5452414D;
constexpr std::pair<uint32_t, CGKeyCode> keycodes[] = {
    {0x04,0},{0x05,11},{0x06,8},{0x07,2},{0x08,14},{0x09,3},{0x0A,5},
    {0x0B,4},{0x0C,34},{0x0D,38},{0x0E,40},{0x0F,37},{0x10,46},
    {0x11,45},{0x12,31},{0x13,35},{0x14,12},{0x15,15},{0x16,1},
    {0x17,17},{0x18,32},{0x19,9},{0x1A,13},{0x1B,7},{0x1C,16},{0x1D,6},
    {0x1E,18},{0x1F,19},{0x20,20},{0x21,21},{0x22,23},{0x23,22},
    {0x24,26},{0x25,28},{0x26,25},{0x27,29},{0x28,36},{0x29,53},
    {0x2A,51},{0x2B,48},{0x2C,49},{0x2D,27},{0x2E,24},{0x2F,33},
    {0x30,30},{0x31,42},{0x33,41},{0x34,39},{0x35,50},{0x36,43},
    {0x37,47},{0x38,44},{0x39,57},{0x3A,122},{0x3B,120},{0x3C,99},
    {0x3D,118},{0x3E,96},{0x3F,97},{0x40,98},{0x41,100},{0x42,101},
    {0x43,109},{0x44,103},{0x45,111},{0x46,105},{0x47,107},{0x48,113},
    {0x49,114},{0x4A,115},{0x4B,116},{0x4C,117},{0x4D,119},{0x4E,121},
    {0x4F,124},{0x50,123},{0x51,125},{0x52,126},{0x53,71},
    {0x54,75},{0x55,67},{0x56,78},{0x57,69},{0x58,76},{0x59,83},
    {0x5A,84},{0x5B,85},{0x5C,86},{0x5D,87},{0x5E,88},{0x5F,89},
    {0x60,91},{0x61,92},{0x62,82},{0x63,65},{0x64,10},{0x67,81},
    {0x68,64},{0x69,79},{0x6A,80},{0x6B,90},
    {0xE0,59},{0xE1,56},{0xE2,58},{0xE3,55},
    {0xE4,62},{0xE5,60},{0xE6,61},{0xE7,54}
};
std::atomic<uint8_t> synthetic_modifier_keys{0};
std::atomic<uint8_t> synthetic_buttons{0};
std::mutex recorder_mutex;
std::thread recorder_thread;
std::atomic<bool> recorder_running{false};
CFRunLoopRef recorder_loop = nullptr;

std::optional<CGKeyCode> keycode(uint32_t usage) {
    for (const auto& [hid, code] : keycodes) if (hid == usage) return code;
    return std::nullopt;
}
uint32_t usage_for(CGKeyCode code) {
    for (const auto& [hid, key] : keycodes) if (key == code) return hid;
    return 0;
}
CGEventFlags modifier(uint32_t key) {
    switch (key) {
        case 0xE0: case 0xE4: return kCGEventFlagMaskControl;
        case 0xE1: case 0xE5: return kCGEventFlagMaskShift;
        case 0xE2: case 0xE6: return kCGEventFlagMaskAlternate;
        case 0xE3: case 0xE7: return kCGEventFlagMaskCommand;
        default: return 0;
    }
}
Result failure(std::string message) { return {false, std::move(message)}; }

struct WindowSnapshot {
    std::vector<window_match::Window> windows;
    std::vector<uint64_t> onscreen;
    pid_t frontmost = 0;

    bool focused(const Target& target) const {
        return window_match::is_focused_target(
            target.pid,
            target.window_id,
            frontmost == static_cast<pid_t>(target.pid),
            windows,
            onscreen);
    }
    std::vector<window_match::Window> visible_windows() const {
        std::vector<window_match::Window> result;
        for (const auto& window : windows)
            if (std::find(onscreen.begin(), onscreen.end(), window.id) != onscreen.end()
                && !window_match::is_auxiliary_overlay(window))
                result.push_back(window);
        return result;
    }
};

WindowSnapshot copy_window_snapshot(uint32_t pid) {
    WindowSnapshot result;
    @autoreleasepool {
        CFArrayRef value = CGWindowListCopyWindowInfo(kCGWindowListOptionAll, kCGNullWindowID);
        if (!value) return result;
        NSArray* windows = CFBridgingRelease(value);
        result.frontmost = NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier;
        for (NSDictionary* info in windows) {
            if ([info[(__bridge NSString*)kCGWindowOwnerPID] unsignedIntValue] != pid
                || [info[(__bridge NSString*)kCGWindowLayer] intValue] != 0) continue;
            NSDictionary* rectangle = info[(__bridge NSString*)kCGWindowBounds];
            CGRect bounds{};
            if (![rectangle isKindOfClass:NSDictionary.class]
                || !CGRectMakeWithDictionaryRepresentation((__bridge CFDictionaryRef)rectangle, &bounds)) continue;
            const window_match::Rect frame{bounds.origin.x, bounds.origin.y, bounds.size.width, bounds.size.height};
            if (!window_match::same_frame(frame, frame)) continue;
            const auto identifier = [info[(__bridge NSString*)kCGWindowNumber] unsignedLongLongValue];
            if (!identifier) continue;
            NSString* name = info[(__bridge NSString*)kCGWindowName];
            const char* title = [name isKindOfClass:NSString.class] ? name.UTF8String : nullptr;
            result.windows.push_back({identifier, pid, frame, title ? title : ""});
            if ([info[(__bridge NSString*)kCGWindowIsOnscreen] boolValue]) result.onscreen.push_back(identifier);
        }
    }
    return result;
}

bool request_activation(NSRunningApplication* application) {
    if (@available(macOS 14.0, *)) {
        // Cooperative activation is public AppKit API. It requests a focus
        // handoff only; exact CG-window verification still decides success.
        [NSApplication.sharedApplication yieldActivationToApplication:application];
        return [application activateFromApplication:NSRunningApplication.currentApplication options:0];
    }
    return [application activateWithOptions:0];
}

std::optional<window_match::Candidate> copy_window_candidate(AXUIElementRef window, uint32_t pid, AXError& last_error) {
    if (!window || CFGetTypeID(window) != AXUIElementGetTypeID()) return std::nullopt;
    pid_t owner = 0;
    if (AXUIElementGetPid(window, &owner) != kAXErrorSuccess || owner != static_cast<pid_t>(pid)) return std::nullopt;
    AXUIElementSetMessagingTimeout(window, 0.1);
    CFTypeRef position = nullptr, size = nullptr, title = nullptr;
    CGPoint point{};
    CGSize dimensions{};
    const auto position_error = AXUIElementCopyAttributeValue(window, kAXPositionAttribute, &position);
    const auto size_error = AXUIElementCopyAttributeValue(window, kAXSizeAttribute, &size);
    if (position_error != kAXErrorSuccess) last_error = position_error;
    if (size_error != kAXErrorSuccess) last_error = size_error;
    const bool valid = position && size && CFGetTypeID(position) == AXValueGetTypeID() && CFGetTypeID(size) == AXValueGetTypeID()
        && AXValueGetValue(static_cast<AXValueRef>(position), static_cast<AXValueType>(kAXValueCGPointType), &point)
        && AXValueGetValue(static_cast<AXValueRef>(size), static_cast<AXValueType>(kAXValueCGSizeType), &dimensions);
    std::optional<window_match::Candidate> result;
    if (valid) {
        AXUIElementCopyAttributeValue(window, kAXTitleAttribute, &title);
        const char* name = title && CFGetTypeID(title) == CFStringGetTypeID() ? ((__bridge NSString*)title).UTF8String : nullptr;
        result = window_match::Candidate{pid, {point.x, point.y, dimensions.width, dimensions.height}, name ? name : ""};
    }
    if (position) CFRelease(position);
    if (size) CFRelease(size);
    if (title) CFRelease(title);
    return result;
}

void request_next_permission() {
    // IPC reaches this adapter from a worker thread. AppKit and the system
    // permission UI belong on the app's main queue. Keep this synchronous so
    // the dynamically loaded adapter cannot unload with a queued block alive.
    const auto request = ^{
        @autoreleasepool {
            NSString* pane = nil;
            if (!CGPreflightPostEventAccess()) {
                CGRequestPostEventAccess();
                const auto version = NSProcessInfo.processInfo.operatingSystemVersion;
                const bool modern_controls = version.majorVersion > 27 || (version.majorVersion == 27 && version.minorVersion >= 3);
                // Newer systems separate automation control from assistive
                // Accessibility. Open Privacy & Security without guessing an
                // undocumented URL for the renamed control pane.
                pane = modern_controls ? @"" : @"Privacy_Accessibility";
            } else if (!CGPreflightListenEventAccess()) {
                CGRequestListenEventAccess();
                pane = @"Privacy_ListenEvent";
            } else if (@available(macOS 14.0, *)) {
                if (!CGPreflightScreenCaptureAccess()) {
                    CGRequestScreenCaptureAccess();
                    pane = @"Privacy_ScreenCapture";
                }
            }
            // macOS may suppress a prompt after a prior decision. Open its
            // settings page as well so repeated clicks still have an effect.
            // The user grants access there; this never edits the TCC database.
            if (pane) {
                NSString* location = @"x-apple.systempreferences:com.apple.preference.security";
                if (pane.length) location = [[location stringByAppendingString:@"?"] stringByAppendingString:pane];
                NSURL* destination = [NSURL URLWithString:location];
                if (![NSWorkspace.sharedWorkspace openURL:destination]) {
                    [NSWorkspace.sharedWorkspace openURL:[NSURL URLWithString:@"x-apple.systempreferences:com.apple.preference.security"]];
                }
            }
        }
    };
    if (NSThread.isMainThread) request();
    else dispatch_sync(dispatch_get_main_queue(), request);
}

bool minimized_window(pid_t pid, CGRect bounds) {
    AXUIElementRef app = AXUIElementCreateApplication(pid);
    if (!app) return false;
    CFTypeRef windows = nullptr;
    bool minimized = false;
    if (AXUIElementCopyAttributeValue(app, kAXWindowsAttribute, &windows) == kAXErrorSuccess && windows && CFGetTypeID(windows) == CFArrayGetTypeID()) {
        auto list = static_cast<CFArrayRef>(windows);
        for (CFIndex i = 0; i < CFArrayGetCount(list); ++i) {
            auto window = static_cast<AXUIElementRef>(CFArrayGetValueAtIndex(list, i));
            CFTypeRef position = nullptr;
            CFTypeRef size = nullptr;
            CFTypeRef value = nullptr;
            CGPoint point{};
            CGSize dimensions{};
            AXUIElementCopyAttributeValue(window, kAXPositionAttribute, &position);
            AXUIElementCopyAttributeValue(window, kAXSizeAttribute, &size);
            bool matches = position && size && CFGetTypeID(position) == AXValueGetTypeID() && CFGetTypeID(size) == AXValueGetTypeID()
                && AXValueGetValue(static_cast<AXValueRef>(position), static_cast<AXValueType>(kAXValueCGPointType), &point)
                && AXValueGetValue(static_cast<AXValueRef>(size), static_cast<AXValueType>(kAXValueCGSizeType), &dimensions)
                && std::abs(point.x-bounds.origin.x)<2 && std::abs(point.y-bounds.origin.y)<2
                && std::abs(dimensions.width-bounds.size.width)<2 && std::abs(dimensions.height-bounds.size.height)<2;
            if (position) CFRelease(position);
            if (size) CFRelease(size);
            if (matches && AXUIElementCopyAttributeValue(window, kAXMinimizedAttribute, &value) == kAXErrorSuccess) {
                minimized = value == kCFBooleanTrue;
                if (value) CFRelease(value);
                break;
            }
        }
    }
    if (windows) CFRelease(windows);
    CFRelease(app);
    return minimized;
}

struct Recording {
    Target target;
    RecordCallback callback;
    CFMachPortRef tap = nullptr;
    std::array<bool, 256> pressed{};
    WindowInfo geometry;
    uint64_t geometry_at = 0;
};

CGEventRef observe(CGEventTapProxy, CGEventType type, CGEventRef event, void* context) {
    auto& recording = *static_cast<Recording*>(context);
    if (type == kCGEventTapDisabledByTimeout || type == kCGEventTapDisabledByUserInput) {
        if (recorder_running && recording.tap) CGEventTapEnable(recording.tap, true);
        return event;
    }
    if (!recorder_running || CGEventGetIntegerValueField(event, kCGEventSourceUserData) == synthetic_marker) return event;
    @autoreleasepool {
        if (NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier != static_cast<pid_t>(recording.target.pid)) return event;
        InputEvent result;
        result.timestamp_us = monotonic_us();
        switch (type) {
            case kCGEventKeyDown:
            case kCGEventKeyUp:
            case kCGEventFlagsChanged: {
                const auto code = static_cast<CGKeyCode>(CGEventGetIntegerValueField(event, kCGKeyboardEventKeycode));
                result.key = usage_for(code);
                if (!result.key || result.key >= recording.pressed.size()) return event;
                const bool down = type == kCGEventFlagsChanged
                    ? CGEventSourceKeyState(kCGEventSourceStateHIDSystemState, code)
                    : type == kCGEventKeyDown;
                if (recording.pressed[result.key] == down) return event;
                recording.pressed[result.key] = down;
                result.kind = down ? EventKind::key_down : EventKind::key_up;
                break;
            }
            case kCGEventLeftMouseDown: case kCGEventRightMouseDown: case kCGEventOtherMouseDown:
            case kCGEventLeftMouseUp: case kCGEventRightMouseUp: case kCGEventOtherMouseUp:
                result.kind = (type == kCGEventLeftMouseDown || type == kCGEventRightMouseDown || type == kCGEventOtherMouseDown)
                    ? EventKind::button_down : EventKind::button_up;
                result.button = static_cast<uint32_t>(CGEventGetIntegerValueField(event, kCGMouseEventButtonNumber));
                if (result.button > 2) return event;
                break;
            case kCGEventMouseMoved: case kCGEventLeftMouseDragged: case kCGEventRightMouseDragged: case kCGEventOtherMouseDragged:
                result.kind = EventKind::mouse_move;
                break;
            case kCGEventScrollWheel:
                result.kind = EventKind::scroll;
                result.scroll_y = static_cast<int32_t>(CGEventGetIntegerValueField(event, kCGScrollWheelEventDeltaAxis1));
                result.scroll_x = static_cast<int32_t>(CGEventGetIntegerValueField(event, kCGScrollWheelEventDeltaAxis2));
                break;
            default: return event;
        }
        if (result.kind != EventKind::key_down && result.kind != EventKind::key_up) {
            if (result.timestamp_us - recording.geometry_at > 500000) {
                recording.geometry = inspect(recording.target);
                recording.geometry_at = result.timestamp_us;
            }
            const auto point = CGEventGetLocation(event);
            result.x = point.x - recording.geometry.x;
            result.y = point.y - recording.geometry.y;
            if (!recording.geometry.exists || result.x < 0 || result.y < 0 || result.x >= recording.geometry.width || result.y >= recording.geometry.height) return event;
        }
        try { recording.callback(result); } catch (...) { recorder_running = false; }
    }
    return event;
}

Result deliver(const Target& target, const InputEvent& input, bool cleanup) {
    if (!CGPreflightPostEventAccess()) return failure("App-control permission is required for macro input. Allow Sentra to control Roblox in Privacy & Security.");
    if (cleanup && input.kind != EventKind::key_up && input.kind != EventKind::button_up) return failure("Cleanup can only release held inputs.");
    WindowInfo window{};
    if (cleanup && input.kind == EventKind::key_up) {
        // A held-key release needs no window geometry. Full CG window-list
        // inspection here extends every timed walk after its deadline. Keep
        // releases on the original PID when another app has taken foreground.
        window.focused = NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier == static_cast<pid_t>(target.pid);
    } else window = inspect(target);
    if (!cleanup && (!window.exists || !window.focused || window.minimized)) return failure("The selected Roblox window must be focused and visible.");
    CGEventRef event = nullptr;
    const auto source = CGEventSourceCreate(kCGEventSourceStatePrivate);
    if (!source) return failure("macOS could not allocate an input event source.");
    switch (input.kind) {
        case EventKind::key_down:
        case EventKind::key_up: {
            const auto code = keycode(input.key);
            if (!code) { CFRelease(source); return failure("This keyboard key is unsupported on macOS."); }
            const bool down = input.kind == EventKind::key_down;
            event = CGEventCreateKeyboardEvent(source, *code, down);
            break;
        }
        case EventKind::mouse_move:
        case EventKind::button_down:
        case EventKind::button_up: {
            if (input.button > 2 || !std::isfinite(input.x) || !std::isfinite(input.y)) { CFRelease(source); return failure("Invalid mouse input."); }
            if (!cleanup && (input.x < 0 || input.y < 0 || input.x >= window.width || input.y >= window.height)) { CFRelease(source); return failure("Mouse coordinates are outside the selected window."); }
            const auto position = CGPointMake(window.x + input.x, window.y + input.y);
            CGEventType type = kCGEventMouseMoved;
            const uint8_t held = synthetic_buttons.load();
            if (input.kind == EventKind::mouse_move && held)
                type = (held & 1) ? kCGEventLeftMouseDragged : (held & 2) ? kCGEventRightMouseDragged : kCGEventOtherMouseDragged;
            if (input.kind == EventKind::button_down) type = input.button == 0 ? kCGEventLeftMouseDown : input.button == 1 ? kCGEventRightMouseDown : kCGEventOtherMouseDown;
            if (input.kind == EventKind::button_up) type = input.button == 0 ? kCGEventLeftMouseUp : input.button == 1 ? kCGEventRightMouseUp : kCGEventOtherMouseUp;
            event = CGEventCreateMouseEvent(source, type, position, static_cast<CGMouseButton>(input.button));
            if (event && input.kind != EventKind::mouse_move) CGEventSetIntegerValueField(event, kCGMouseEventClickState, 1);
            break;
        }
        case EventKind::scroll:
            event = CGEventCreateScrollWheelEvent(source, kCGScrollEventUnitLine, 2, input.scroll_y, input.scroll_x);
            break;
        case EventKind::delay:
            CFRelease(source);
            return {true, {}};
    }
    CFRelease(source);
    if (!event) return failure("macOS could not allocate the input event.");
    // Failed allocations did not deliver an input. Commit synthetic state only
    // after allocation succeeds, so a failed context cannot contaminate the
    // modifier flags or mouse-drag state of the next foreground owner.
    const bool modifier_key = (input.kind == EventKind::key_down || input.kind == EventKind::key_up) &&
        input.key >= 0xE0 && input.key <= 0xE7;
    if (modifier_key) {
        const auto bit = static_cast<uint8_t>(1u << (input.key-0xE0));
        if (input.kind == EventKind::key_down) synthetic_modifier_keys.fetch_or(bit);
        else synthetic_modifier_keys.fetch_and(static_cast<uint8_t>(~bit));
    }
    if (input.kind == EventKind::button_down) synthetic_buttons.fetch_or(static_cast<uint8_t>(1u << input.button));
    if (input.kind == EventKind::button_up) synthetic_buttons.fetch_and(static_cast<uint8_t>(~(1u << input.button)));
    CGEventSetIntegerValueField(event, kCGEventSourceUserData, synthetic_marker);
    CGEventFlags flags = CGEventSourceFlagsState(kCGEventSourceStateHIDSystemState);
    if (modifier_key && input.kind == EventKind::key_up) {
        // HID flags can still include the synthetic down we're releasing.
        // Strip its flag before overlaying held synthetic modifiers, unless
        // the opposite physical key still supplies the same modifier.
        const auto opposite = keycode(input.key ^ 4u);
        if (!opposite || !CGEventSourceKeyState(kCGEventSourceStateHIDSystemState, *opposite))
            flags &= ~modifier(input.key);
    }
    const uint8_t modifiers = synthetic_modifier_keys.load();
    for (uint32_t index = 0; index < 8; ++index) if (modifiers & (1u << index)) flags |= modifier(0xE0+index);
    CGEventSetFlags(event, flags);
    // Releases stay with the original process after focus changes. Normal
    // playback uses the documented foreground input path.
    if (cleanup && !window.focused) CGEventPostToPid(static_cast<pid_t>(target.pid), event);
    else CGEventPost(kCGHIDEventTap, event);
    CFRelease(event);
    return {true, {}};
}
}

uint64_t monotonic_us() {
    return std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now().time_since_epoch()).count();
}

Capabilities capabilities(bool request_permissions) {
    Capabilities result;
    @autoreleasepool {
        if (request_permissions) request_next_permission();
        // Retain the ABI field name while checking the permission required by
        // the actual event-posting API. Assistive AX window access can differ
        // from automation control on newer macOS versions.
        result.accessibility = CGPreflightPostEventAccess();
        result.screen_recording = CGPreflightScreenCaptureAccess();
        result.input_monitoring = CGPreflightListenEventAccess();
        result.keyboard = result.mouse = result.accessibility;
        result.recording = result.accessibility && result.input_monitoring;
        if (@available(macOS 14.0, *)) result.capture = result.screen_recording;
        result.input_backend = "Quartz focused input";
        result.capture_backend = "ScreenCaptureKit window screenshots (macOS 14+)";
        result.limitation = "Focused input shares the physical keyboard and cursor. Background, minimized, and isolated input are unsupported. Capture requires macOS 14+ and Screen Recording permission. OS API submission does not verify game acceptance.";
    }
    return result;
}

WindowInfo inspect(const Target& target) {
    WindowInfo result;
    if (!target.pid) return result;
    @autoreleasepool {
        const auto snapshot = copy_window_snapshot(target.pid);
        const auto selected = window_match::inspect_target(target.pid, target.window_id, snapshot.windows, snapshot.onscreen);
        if (!selected) return result;
        const auto& window = snapshot.windows[*selected];
        const auto& frame = window.frame;
        result.exists = true;
        result.window_id = window.id;
        result.focused = snapshot.focused({target.pid, window.id});
        result.x = static_cast<int32_t>(frame.x);
        result.y = static_cast<int32_t>(frame.y);
        result.width = static_cast<uint32_t>(frame.width);
        result.height = static_cast<uint32_t>(frame.height);
        result.minimized = minimized_window(static_cast<pid_t>(target.pid), CGRectMake(frame.x, frame.y, frame.width, frame.height));
    }
    return result;
}
Result focus(const Target& target) {
    if (!target.pid || !target.window_id) return failure("Select an exact target window before focusing.");
    __block Result outcome = failure("The selected window could not be focused.");
    const auto activate = ^{
        @autoreleasepool {
            const auto geometry = copy_window_snapshot(target.pid);
            const auto pinned = window_match::inspect_target(target.pid, target.window_id, geometry.windows, geometry.onscreen);
            if (!pinned) {
                outcome = failure("The selected window closed or no longer belongs to the verified process.");
                return;
            }
            // This exact CG window is already foreground and onscreen. Some
            // games expose no AX window attributes even with Control granted.
            if (geometry.focused(target)) { outcome = {true, {}}; return; }
            NSRunningApplication* application = [NSRunningApplication runningApplicationWithProcessIdentifier:static_cast<pid_t>(target.pid)];
            if (!application || application.terminated) {
                outcome = failure("The verified target process is no longer running.");
                return;
            }
            // Roblox also owns offscreen auxiliary/titlebar windows. They
            // cannot establish foreground identity and must not become a
            // PID-only target. A sole onscreen pinned window can instead use
            // public app activation, with exact-ID verification below.
            if (window_match::unique_target(target.pid, target.window_id, geometry.visible_windows())) {
                const auto current = copy_window_snapshot(target.pid);
                if (!window_match::unique_target(target.pid, target.window_id, current.visible_windows())) {
                    outcome = failure("The selected window changed before it could be focused.");
                    return;
                }
                outcome = request_activation(application)
                    ? Result{true, {}}
                    : failure("macOS denied the request to bring Roblox forward. Select the exact window and try Start again.");
                return;
            }
            // No permission request or settings change occurs here. Multiple
            // windows need an unambiguous control API match before mutation.
            if (!AXIsProcessTrusted()) {
                outcome = failure("macOS has not authorized this Sentra process to control Roblox's windows. Check its Control permission for Roblox, or bring the selected window forward before Start.");
                return;
            }
            AXUIElementRef app = AXUIElementCreateApplication(static_cast<pid_t>(target.pid));
            if (!app) { outcome = failure("macOS could not inspect the selected application's windows."); return; }
            AXUIElementSetMessagingTimeout(app, 0.25);
            CFTypeRef value = nullptr;
            std::vector<window_match::Candidate> candidates;
            std::vector<AXUIElementRef> elements;
            const auto copied = AXUIElementCopyAttributeValue(app, kAXWindowsAttribute, &value);
            AXError last_error = copied;
            bool complete = true;
            const auto inspection_deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(750);
            if (copied == kAXErrorSuccess && value && CFGetTypeID(value) == CFArrayGetTypeID()) {
                const auto windows = static_cast<CFArrayRef>(value);
                if (CFArrayGetCount(windows) > 32) complete = false;
                for (CFIndex index = 0; index < CFArrayGetCount(windows); ++index) {
                    if (!complete || std::chrono::steady_clock::now() >= inspection_deadline) { complete = false; break; }
                    const auto window = static_cast<AXUIElementRef>(CFArrayGetValueAtIndex(windows, index));
                    if (std::any_of(elements.begin(), elements.end(), [window](AXUIElementRef existing) { return window && CFEqual(existing, window); })) continue;
                    if (auto candidate = copy_window_candidate(window, target.pid, last_error)) {
                        candidates.push_back(std::move(*candidate));
                        elements.push_back(window);
                    }
                }
            }
            const auto match = window_match::select(target.pid, target.window_id, geometry.windows, candidates);
            if (!complete || !match.index) {
                if (value) CFRelease(value);
                CFRelease(app);
                if (!complete) outcome = failure("Roblox's window controls did not respond in time. Bring the selected window forward and try Start again.");
                else if (match.ambiguous) outcome = failure("Several Roblox windows have the same identity information. Bring the selected window forward and try Start again.");
                else if (last_error == kAXErrorAPIDisabled || last_error == kAXErrorCannotComplete)
                    outcome = failure("macOS could not access Roblox's window controls. Check Sentra's Control permission for Roblox, or bring the selected window forward before Start.");
                else outcome = failure("Roblox did not expose enough window information to select this window automatically. Bring the selected window forward and try Start again.");
                return;
            }
            // CG window IDs and AX windows have no public direct conversion.
            // Require the AX/CG relationship to be unique in both directions,
            // including frame/content differences, then recheck it before use.
            const auto current = copy_window_snapshot(target.pid);
            const auto rechecked = window_match::select(target.pid, target.window_id, current.windows, candidates);
            if (rechecked.index != match.index) {
                outcome = failure("The selected window changed before it could be focused.");
            } else {
                const auto selected = elements[*match.index];
                CFTypeRef minimized = nullptr;
                AXUIElementCopyAttributeValue(selected, kAXMinimizedAttribute, &minimized);
                AXError restored = kAXErrorSuccess;
                if (minimized == kCFBooleanTrue) restored = AXUIElementSetAttributeValue(selected, kAXMinimizedAttribute, kCFBooleanFalse);
                if (minimized) CFRelease(minimized);
                if (restored != kAXErrorSuccess) {
                    outcome = failure("macOS could not restore the selected minimized window.");
                } else {
                    // Clients support different subsets of these controls.
                    // At least one must accept the exact AX window; the final
                    // CG inspection still decides whether it became focused.
                    const auto main = AXUIElementSetAttributeValue(selected, kAXMainAttribute, kCFBooleanTrue);
                    const auto focused = AXUIElementSetAttributeValue(app, kAXFocusedWindowAttribute, selected);
                    const auto raised = AXUIElementPerformAction(selected, kAXRaiseAction);
                    const bool activated = (raised == kAXErrorSuccess || main == kAXErrorSuccess || focused == kAXErrorSuccess) && request_activation(application);
                    if (activated) {
                        AXUIElementPerformAction(selected, kAXRaiseAction);
                        outcome = {true, {}};
                    } else outcome = failure("macOS could not control the selected Roblox window. Check Sentra's Control permission for Roblox, or bring that exact window forward before Start.");
                }
            }
            if (value) CFRelease(value);
            CFRelease(app);
        }
    };
    if (NSThread.isMainThread) activate();
    else dispatch_sync(dispatch_get_main_queue(), activate);
    if (!outcome) return outcome;
    const auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(750);
    do {
        const auto current = copy_window_snapshot(target.pid);
        if (!window_match::inspect_target(target.pid, target.window_id, current.windows, current.onscreen)) return failure("The selected window closed while focusing.");
        if (current.focused(target)) return {true, {}};
        if (NSThread.isMainThread) {
            @autoreleasepool {
                [[NSRunLoop currentRunLoop] runMode:NSDefaultRunLoopMode beforeDate:[NSDate dateWithTimeIntervalSinceNow:0.01]];
            }
        } else std::this_thread::sleep_for(std::chrono::milliseconds(10));
    } while (std::chrono::steady_clock::now() < deadline);
    return failure("The selected window did not become focused and visible. Select it and try Start again.");
}
Result send(const Target& target, const InputEvent& input) { return deliver(target, input, false); }
Result release(const Target& target, const InputEvent& input) { return deliver(target, input, true); }

Result capture(const Target& target, Frame& frame) {
    frame = {};
    if (!CGPreflightScreenCaptureAccess()) return failure("Screen Recording permission is required for window capture.");
    const auto geometry = inspect(target);
    if (!geometry.exists || geometry.minimized) return failure("The selected window is unavailable or minimized. No fresh frame was captured.");
    if (@available(macOS 14.0, *)) {
        struct CaptureResult {
            std::mutex mutex;
            CGImageRef image = nullptr;
            std::string error;
            bool abandoned = false;
            ~CaptureResult() { if (image) CGImageRelease(image); }
        };
        auto output = std::make_shared<CaptureResult>();
        const Target selected_target{target.pid, geometry.window_id};
        dispatch_semaphore_t ready = dispatch_semaphore_create(0);
        const uint64_t began = monotonic_us();
        @autoreleasepool {
            [SCShareableContent getShareableContentExcludingDesktopWindows:YES onScreenWindowsOnly:NO completionHandler:^(SCShareableContent* content, NSError* error) {
                if (error || !content) {
                    std::lock_guard lock(output->mutex);
                    output->error = "ScreenCaptureKit could not enumerate the selected window.";
                    dispatch_semaphore_signal(ready);
                    return;
                }
                SCWindow* selected = nil;
                for (SCWindow* window in content.windows) {
                    if (window.owningApplication.processID == static_cast<pid_t>(selected_target.pid)
                        && (!selected_target.window_id || window.windowID == selected_target.window_id)
                        && window.windowLayer == 0) { selected = window; break; }
                }
                if (!selected) {
                    std::lock_guard lock(output->mutex);
                    output->error = "The selected window disappeared before capture.";
                    dispatch_semaphore_signal(ready);
                    return;
                }
                SCContentFilter* filter = [[SCContentFilter alloc] initWithDesktopIndependentWindow:selected];
                SCStreamConfiguration* config = [[SCStreamConfiguration alloc] init];
                config.width = geometry.width;
                config.height = geometry.height;
                config.showsCursor = NO;
                config.ignoreShadowsSingleWindow = YES;
                if ([config respondsToSelector:@selector(setColorSpaceName:)]) {
                    config.colorSpaceName = kCGColorSpaceSRGB;
                }
                [SCScreenshotManager captureImageWithFilter:filter configuration:config completionHandler:^(CGImageRef image, NSError* capture_error) {
                    std::lock_guard lock(output->mutex);
                    if (output->abandoned) return;
                    if (capture_error || !image) output->error = "ScreenCaptureKit did not return a fresh window frame.";
                    else output->image = CGImageRetain(image);
                    dispatch_semaphore_signal(ready);
                }];
            }];
        }
        if (dispatch_semaphore_wait(ready, dispatch_time(DISPATCH_TIME_NOW, 3*NSEC_PER_SEC)) != 0) {
            std::lock_guard lock(output->mutex);
            output->abandoned = true;
            return failure("Window capture timed out. No cached frame was returned.");
        }
        std::lock_guard lock(output->mutex);
        if (!output->image) return failure(output->error.empty() ? "Window capture returned no image." : output->error);
        const auto width = CGImageGetWidth(output->image);
        const auto height = CGImageGetHeight(output->image);
        if (!width || !height || width > 8192 || height > 8192) return failure("The capture dimensions are unsupported.");
        frame.width = static_cast<uint32_t>(width);
        frame.height = static_cast<uint32_t>(height);
        frame.stride = frame.width*4;
        frame.bgra.resize(static_cast<size_t>(frame.stride)*height);
        CGColorSpaceRef color = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
        if (!color) {
            color = CGColorSpaceCreateDeviceRGB();
        }
        CGContextRef context = CGBitmapContextCreate(frame.bgra.data(), width, height, 8, frame.stride, color,
            static_cast<uint32_t>(kCGImageAlphaPremultipliedFirst) | static_cast<uint32_t>(kCGBitmapByteOrder32Little));
        CGColorSpaceRelease(color);
        if (!context) { frame = {}; return failure("macOS could not decode the captured frame."); }
        CGContextDrawImage(context, CGRectMake(0,0,width,height), output->image);
        CGContextRelease(context);
        frame.timestamp_us = began;
        frame.source_id = geometry.window_id;
        return {true, {}};
    }
    return failure("ScreenCaptureKit screenshots require macOS 14 or later.");
}

Result recording_start(const Target& target, RecordCallback callback) {
    std::lock_guard lock(recorder_mutex);
    if (recorder_running || recorder_thread.joinable()) return failure("Another recording is already active.");
    const auto geometry = inspect(target);
    if (!geometry.exists) return failure("The selected window is unavailable.");
    if (!CGPreflightListenEventAccess()) return failure("Input Monitoring permission is required for recording.");
    auto recording = std::make_shared<Recording>();
    recording->target = target;
    recording->callback = std::move(callback);
    recording->geometry = geometry;
    recording->geometry_at = monotonic_us();
    const CGEventMask mask = CGEventMaskBit(kCGEventKeyDown) | CGEventMaskBit(kCGEventKeyUp) | CGEventMaskBit(kCGEventFlagsChanged)
        | CGEventMaskBit(kCGEventLeftMouseDown) | CGEventMaskBit(kCGEventLeftMouseUp) | CGEventMaskBit(kCGEventRightMouseDown)
        | CGEventMaskBit(kCGEventRightMouseUp) | CGEventMaskBit(kCGEventOtherMouseDown) | CGEventMaskBit(kCGEventOtherMouseUp)
        | CGEventMaskBit(kCGEventMouseMoved) | CGEventMaskBit(kCGEventLeftMouseDragged) | CGEventMaskBit(kCGEventRightMouseDragged)
        | CGEventMaskBit(kCGEventOtherMouseDragged) | CGEventMaskBit(kCGEventScrollWheel);
    recording->tap = CGEventTapCreate(kCGHIDEventTap, kCGHeadInsertEventTap, kCGEventTapOptionListenOnly, mask, observe, recording.get());
    if (!recording->tap) return failure("macOS refused the recording event tap. Enable Input Monitoring and reopen Sentra.");
    recorder_running = true;
    recorder_thread = std::thread([recording] {
        @autoreleasepool {
            CFRunLoopSourceRef source = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, recording->tap, 0);
            if (!source) { CFRelease(recording->tap); recorder_running = false; return; }
            {
                std::lock_guard lock(recorder_mutex);
                recorder_loop = CFRunLoopGetCurrent();
                CFRetain(recorder_loop);
            }
            CFRunLoopAddSource(CFRunLoopGetCurrent(), source, kCFRunLoopCommonModes);
            CGEventTapEnable(recording->tap, true);
            while (recorder_running) CFRunLoopRunInMode(kCFRunLoopDefaultMode, 0.1, false);
            CGEventTapEnable(recording->tap, false);
            CFRunLoopRemoveSource(CFRunLoopGetCurrent(), source, kCFRunLoopCommonModes);
            CFRelease(source);
            CFRelease(recording->tap);
            std::lock_guard lock(recorder_mutex);
            CFRelease(recorder_loop);
            recorder_loop = nullptr;
        }
    });
    return {true, {}};
}
void recording_stop() {
    std::thread thread;
    {
        std::lock_guard lock(recorder_mutex);
        recorder_running = false;
        if (recorder_loop) CFRunLoopStop(recorder_loop);
        thread = std::move(recorder_thread);
    }
    if (thread.joinable()) {
        if (thread.get_id() == std::this_thread::get_id()) thread.detach();
        else thread.join();
    }
}
bool emergency_requested() {
    return CGEventSourceKeyState(kCGEventSourceStateHIDSystemState, 111)
        && (CGEventSourceKeyState(kCGEventSourceStateHIDSystemState, 59) || CGEventSourceKeyState(kCGEventSourceStateHIDSystemState, 62))
        && (CGEventSourceKeyState(kCGEventSourceStateHIDSystemState, 56) || CGEventSourceKeyState(kCGEventSourceStateHIDSystemState, 60));
}
void shutdown() { recording_stop(); synthetic_modifier_keys = 0; synthetic_buttons = 0; }
}
