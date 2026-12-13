#import <Cocoa/Cocoa.h>
#include "receiver.hpp"
#include "sentra_macro.h"
#include <atomic>
#include <chrono>
#include <unistd.h>
#include <vector>
#include <cmath>

namespace {
std::atomic<bool> capture_second_frame{false};
std::atomic<uint32_t> key_down{0}, key_up{0}, mouse_down{0}, mouse_up{0}, scroll_count{0};
}
@interface SentraMacroProbeView : NSView
@end
@implementation SentraMacroProbeView
- (BOOL)acceptsFirstResponder { return YES; }
- (void)keyDown:(NSEvent*)event { if (event.keyCode == 0) ++key_down; }
- (void)keyUp:(NSEvent*)event { if (event.keyCode == 0) ++key_up; }
- (void)mouseDown:(NSEvent*)event { (void)event; ++mouse_down; }
- (void)mouseUp:(NSEvent*)event { (void)event; ++mouse_up; }
- (void)scrollWheel:(NSEvent*)event { (void)event; ++scroll_count; }
- (void)drawRect:(NSRect)rect {
    if (capture_second_frame) [[NSColor colorWithRed:0.75 green:0.15 blue:0.12 alpha:1] setFill];
    else [[NSColor colorWithRed:0.15 green:0.3 blue:0.55 alpha:1] setFill];
    NSRectFill(rect);
    [@"Sentra controlled input receiver" drawAtPoint:NSMakePoint(30, 180)
        withAttributes:@{NSForegroundColorAttributeName:NSColor.whiteColor,
                         NSFontAttributeName:[NSFont systemFontOfSize:18]}];
}
@end
std::string exercise_focused_receiver() {
    SMCapabilities capability = {};
    sm_capabilities(&capability);
    if (!capability.focused_input || !capability.emergency_hook) {
        const std::string missing = !capability.accessibility_permission && !capability.input_monitoring_permission
            ? "Accessibility and Input Monitoring" : !capability.accessibility_permission ? "Accessibility" : "Input Monitoring";
        return "{\"physicalInputSubmitted\":false,\"status\":\"permissionRequired\",\"accessibilityPermission\":"
            + std::to_string(capability.accessibility_permission) + ",\"inputMonitoringPermission\":"
            + std::to_string(capability.input_monitoring_permission)
            + ",\"reason\":\"" + missing + " permission is unavailable to this execution process. No permission request or input was submitted.\"}";
    }
    @autoreleasepool {
        [NSApplication sharedApplication];
        [NSApp setActivationPolicy:NSApplicationActivationPolicyRegular];
        NSWindow* window = [[NSWindow alloc] initWithContentRect:NSMakeRect(100,100,400,260)
            styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable
            backing:NSBackingStoreBuffered defer:NO];
        window.releasedWhenClosed = NO;
        window.title = @"Sentra macro compatibility receiver";
        auto* view = [[SentraMacroProbeView alloc] initWithFrame:NSMakeRect(0,0,400,260)];
        window.contentView = view;
        [window center];
        [window makeKeyAndOrderFront:nil];
        [window makeFirstResponder:view];
        [NSApp activateIgnoringOtherApps:YES];
        const auto pump = [] {
            NSEvent* event;
            while ((event = [NSApp nextEventMatchingMask:NSEventMaskAny untilDate:NSDate.distantPast
                inMode:NSDefaultRunLoopMode dequeue:YES])) [NSApp sendEvent:event];
            [[NSRunLoop currentRunLoop] runMode:NSDefaultRunLoopMode beforeDate:[NSDate dateWithTimeIntervalSinceNow:0.005]];
        };
        const auto focus_deadline = std::chrono::steady_clock::now() + std::chrono::seconds(2);
        while (!NSApp.active && std::chrono::steady_clock::now() < focus_deadline) pump();
        char error[512] = {};
        const auto context = sm_context_create({getpid(),0,static_cast<uint64_t>(window.windowNumber)}, error, sizeof(error));
        if (!context) { [window close]; return "{\"physicalInputSubmitted\":false,\"status\":\"failed\",\"reason\":\"The controlled receiver target could not be created.\"}"; }
        SMAction actions[6] = {};
        actions[0].kind = SM_KEY_DOWN; actions[0].code = 4;
        actions[1].kind = SM_KEY_UP; actions[1].code = 4; actions[1].delay_ms = 40;
        actions[2].kind = SM_MOUSE_MOVE; actions[2].x = 50; actions[2].y = 60;
        actions[3].kind = SM_MOUSE_DOWN; actions[3].code = 1; actions[3].x = 50; actions[3].y = 60;
        actions[4].kind = SM_MOUSE_UP; actions[4].code = 1; actions[4].x = 50; actions[4].y = 60; actions[4].delay_ms = 40;
        actions[5].kind = SM_SCROLL; actions[5].y = -1;
        const bool focused = sm_focus(context, error, sizeof(error)) == 0;
        const bool started = focused && sm_start(context, actions, 6, 1, 1, error, sizeof(error)) == 0;
        const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(3);
        SMStatus status = {};
        while (started && std::chrono::steady_clock::now() < deadline) {
            pump();
            sm_status(context, &status, error, sizeof(error));
            if (status.state == SM_ERROR || status.state == SM_STOPPED ||
                (status.state == SM_COMPLETED && key_up && mouse_up && scroll_count)) break;
        }
        sm_control(context, SM_STOP, error, sizeof(error));
        sm_context_destroy(context, error, sizeof(error));
        [window close];
        const bool keyboard = started && key_down > 0 && key_up > 0;
        const bool mouse = started && mouse_down > 0 && mouse_up > 0 && scroll_count > 0;
        return std::string("{\"physicalInputSubmitted\":") + (started ? "true" : "false") +
            ",\"receiver\":\"Cocoa NSView owned by this probe\",\"focusedWindow\":\"" + (focused ? "supported" : "failed") +
            "\",\"focusedKeyboard\":\"" + (keyboard ? "supported" : "failed") +
            "\",\"focusedMouse\":\"" + (mouse ? "supported" : "failed") + "\",\"robloxCompatibility\":\"notTested\"}";
    }
}

std::string exercise_capture_receiver() {
    SMCapabilities capability = {};
    sm_capabilities(&capability);
    if (!capability.capture)
        return "{\"physicalInputSubmitted\":false,\"capturePerformed\":false,\"status\":\"permissionRequired\",\"reason\":\"Window screenshots require macOS14+ and Screen Recording permission.\"}";
    @autoreleasepool {
        [NSApplication sharedApplication];
        [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
        NSWindow* window = [[NSWindow alloc] initWithContentRect:NSMakeRect(120,120,400,260)
            styleMask:NSWindowStyleMaskTitled backing:NSBackingStoreBuffered defer:NO];
        window.releasedWhenClosed = NO;
        window.title = @"Sentra capture compatibility receiver";
        auto* view = [[SentraMacroProbeView alloc] initWithFrame:NSMakeRect(0,0,400,260)];
        window.contentView = view;
        [window orderFrontRegardless];
        const auto paint = [&] {
            [view setNeedsDisplay:YES];
            [window displayIfNeeded];
            const auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(120);
            while (std::chrono::steady_clock::now() < deadline)
                [[NSRunLoop currentRunLoop] runMode:NSDefaultRunLoopMode beforeDate:[NSDate dateWithTimeIntervalSinceNow:0.01]];
        };
        paint();
        char error[512] = {};
        const auto context = sm_context_create({getpid(),0,static_cast<uint64_t>(window.windowNumber)},error,sizeof(error));
        if (!context) { [window close]; return "{\"physicalInputSubmitted\":false,\"capturePerformed\":false,\"status\":\"failed\",\"reason\":\"The controlled capture window was not found.\"}"; }
        const auto take = [&](SMFrame& frame, std::vector<uint8_t>& bytes) {
            size_t required = 0;
            if (sm_capture(context,&frame,nullptr,0,&required,error,sizeof(error)) != 0 || required > 64*1024*1024) return false;
            bytes.resize(required);
            for (int attempt = 0; attempt < 2; ++attempt) {
                if (sm_capture(context,&frame,bytes.data(),bytes.size(),&required,error,sizeof(error)) == 0) return true;
                if (required <= bytes.size() || required > 64*1024*1024) return false;
                bytes.resize(required);
            }
            return false;
        };
        SMFrame first = {}, second = {};
        std::vector<uint8_t> first_pixels, second_pixels;
        capture_second_frame = false;
        paint();
        const bool first_ok = take(first,first_pixels);
        capture_second_frame = true;
        paint();
        const bool second_ok = first_ok && take(second,second_pixels);
        SMStatus target = {};
        sm_status(context,&target,error,sizeof(error));
        sm_context_destroy(context,error,sizeof(error));
        [window close];
        bool changed = false;
        if (second_ok && first.width == second.width && first.height == second.height) {
            const auto at_first = size_t(first.height/2)*first.stride + size_t(first.width/2)*4;
            const auto at_second = size_t(second.height/2)*second.stride + size_t(second.width/2)*4;
            changed = std::abs(int(first_pixels[at_first])-int(second_pixels[at_second])) > 50
                && std::abs(int(first_pixels[at_first+2])-int(second_pixels[at_second+2])) > 50;
        }
        const bool valid = second_ok && changed && first.window == second.window && second.timestamp_ns > first.timestamp_ns;
        return std::string("{\"physicalInputSubmitted\":false,\"capturePerformed\":") + (first_ok ? "true" : "false") +
            ",\"receiver\":\"Unfocused Cocoa window owned by this probe\",\"freshUnfocusedFrames\":\"" + (valid && !target.focused ? "supported" : "failed") +
            "\",\"changedPixelEvidence\":" + (changed ? "true" : "false") + ",\"firstFrameTimestampNs\":" + std::to_string(first.timestamp_ns) +
            ",\"secondFrameTimestampNs\":" + std::to_string(second.timestamp_ns) + ",\"windowId\":" + std::to_string(first.window) +
            ",\"robloxCompatibility\":\"notTested\"}";
    }
}
