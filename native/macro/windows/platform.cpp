#include "../platform.hpp"

#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>

#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <cmath>
#include <future>
#include <mutex>
#include <optional>
#include <thread>

namespace sentra::macro {
namespace {
constexpr ULONG_PTR synthetic_marker = 0x53454E54;
struct Key { uint32_t usage; WORD scan; bool extended = false; };
constexpr Key keycodes[] = {
    {0x04,0x1E},{0x05,0x30},{0x06,0x2E},{0x07,0x20},{0x08,0x12},{0x09,0x21},
    {0x0A,0x22},{0x0B,0x23},{0x0C,0x17},{0x0D,0x24},{0x0E,0x25},{0x0F,0x26},
    {0x10,0x32},{0x11,0x31},{0x12,0x18},{0x13,0x19},{0x14,0x10},{0x15,0x13},
    {0x16,0x1F},{0x17,0x14},{0x18,0x16},{0x19,0x2F},{0x1A,0x11},{0x1B,0x2D},{0x1C,0x15},{0x1D,0x2C},
    {0x1E,0x02},{0x1F,0x03},{0x20,0x04},{0x21,0x05},{0x22,0x06},{0x23,0x07},
    {0x24,0x08},{0x25,0x09},{0x26,0x0A},{0x27,0x0B},{0x28,0x1C},{0x29,0x01},
    {0x2A,0x0E},{0x2B,0x0F},{0x2C,0x39},{0x2D,0x0C},{0x2E,0x0D},{0x2F,0x1A},
    {0x30,0x1B},{0x31,0x2B},{0x33,0x27},{0x34,0x28},{0x35,0x29},{0x36,0x33},{0x37,0x34},{0x38,0x35},
    {0x39,0x3A},{0x3A,0x3B},{0x3B,0x3C},{0x3C,0x3D},{0x3D,0x3E},{0x3E,0x3F},
    {0x3F,0x40},{0x40,0x41},{0x41,0x42},{0x42,0x43},{0x43,0x44},{0x44,0x57},{0x45,0x58},
    {0x46,0x37,true},{0x47,0x46},{0x48,0x45},{0x49,0x52,true},{0x4A,0x47,true},{0x4B,0x49,true},
    {0x4C,0x53,true},{0x4D,0x4F,true},{0x4E,0x51,true},{0x4F,0x4D,true},{0x50,0x4B,true},{0x51,0x50,true},{0x52,0x48,true},
    {0x53,0x45},{0x54,0x35,true},{0x55,0x37},{0x56,0x4A},{0x57,0x4E},{0x58,0x1C,true},
    {0x59,0x4F},{0x5A,0x50},{0x5B,0x51},{0x5C,0x4B},{0x5D,0x4C},{0x5E,0x4D},
    {0x5F,0x47},{0x60,0x48},{0x61,0x49},{0x62,0x52},{0x63,0x53},{0x64,0x56},{0x65,0x5D,true},
    {0xE0,0x1D},{0xE1,0x2A},{0xE2,0x38},{0xE3,0x5B,true},
    {0xE4,0x1D,true},{0xE5,0x36},{0xE6,0x38,true},{0xE7,0x5C,true}
};
std::mutex recording_mutex;
std::thread recording_thread;
std::atomic<DWORD> recording_thread_id{0};
std::atomic<bool> recording_active{false};
Target recording_target;
RecordCallback recording_callback;
std::array<bool, 256> recorded_keys{};

Result failure(std::string message) { return {false, std::move(message)}; }
HWND handle(const Target& target) {
    if (!target.pid) return nullptr;
    if (!target.window_id) {
        HWND front = GetForegroundWindow();
        DWORD front_pid = 0;
        GetWindowThreadProcessId(front, &front_pid);
        if (front_pid == target.pid) return front;
        struct Search { DWORD pid; HWND found; } search{target.pid, nullptr};
        EnumWindows([](HWND window, LPARAM parameter) -> BOOL {
            auto& current = *reinterpret_cast<Search*>(parameter);
            DWORD pid = 0;
            GetWindowThreadProcessId(window, &pid);
            if (pid == current.pid && IsWindowVisible(window) && !GetWindow(window, GW_OWNER)) {
                current.found = window;
                return FALSE;
            }
            return TRUE;
        }, reinterpret_cast<LPARAM>(&search));
        return search.found;
    }
    HWND window = reinterpret_cast<HWND>(static_cast<uintptr_t>(target.window_id));
    DWORD pid = 0;
    if (window && IsWindow(window)) GetWindowThreadProcessId(window, &pid);
    return pid == target.pid ? window : nullptr;
}
std::optional<Key> keycode(uint32_t usage) {
    for (const auto& key : keycodes) if (key.usage == usage) return key;
    return std::nullopt;
}
uint32_t usage_for(DWORD scan, bool extended) {
    for (const auto& key : keycodes) if (key.scan == scan && key.extended == extended) return key.usage;
    return 0;
}
void emit_recording(InputEvent event) {
    if (!recording_active || GetForegroundWindow() != handle(recording_target)) return;
    event.timestamp_us = monotonic_us();
    try { recording_callback(event); } catch (...) { recording_active = false; }
}
LRESULT CALLBACK keyboard_hook(int code, WPARAM message, LPARAM data) {
    if (code == HC_ACTION && recording_active) {
        const auto& event = *reinterpret_cast<KBDLLHOOKSTRUCT*>(data);
        if (!(event.flags & LLKHF_INJECTED) && event.dwExtraInfo != synthetic_marker) {
            const uint32_t usage = usage_for(event.scanCode, (event.flags & LLKHF_EXTENDED) != 0);
            const bool down = message == WM_KEYDOWN || message == WM_SYSKEYDOWN;
            if (usage && usage < recorded_keys.size() && recorded_keys[usage] != down && GetForegroundWindow() == handle(recording_target)) {
                recorded_keys[usage] = down;
                InputEvent input;
                input.kind = down ? EventKind::key_down : EventKind::key_up;
                input.key = usage;
                emit_recording(input);
            }
        }
    }
    return CallNextHookEx(nullptr, code, message, data);
}
LRESULT CALLBACK mouse_hook(int code, WPARAM message, LPARAM data) {
    if (code == HC_ACTION && recording_active) {
        const auto& event = *reinterpret_cast<MSLLHOOKSTRUCT*>(data);
        if (!(event.flags & LLMHF_INJECTED) && event.dwExtraInfo != synthetic_marker) {
            InputEvent input;
            bool recognized = true;
            switch (message) {
                case WM_MOUSEMOVE: input.kind = EventKind::mouse_move; break;
                case WM_LBUTTONDOWN: input.kind = EventKind::button_down; input.button=0; break;
                case WM_RBUTTONDOWN: input.kind = EventKind::button_down; input.button=1; break;
                case WM_MBUTTONDOWN: input.kind = EventKind::button_down; input.button=2; break;
                case WM_LBUTTONUP: input.kind = EventKind::button_up; input.button=0; break;
                case WM_RBUTTONUP: input.kind = EventKind::button_up; input.button=1; break;
                case WM_MBUTTONUP: input.kind = EventKind::button_up; input.button=2; break;
                case WM_MOUSEWHEEL: input.kind = EventKind::scroll; input.scroll_y = static_cast<SHORT>(HIWORD(event.mouseData))/WHEEL_DELTA; break;
                case WM_MOUSEHWHEEL: input.kind = EventKind::scroll; input.scroll_x = static_cast<SHORT>(HIWORD(event.mouseData))/WHEEL_DELTA; break;
                default: recognized = false;
            }
            POINT point = event.pt;
            HWND window = handle(recording_target);
            RECT bounds{};
            if (recognized && window && ScreenToClient(window, &point) && GetClientRect(window, &bounds)
                && point.x >= 0 && point.y >= 0 && point.x < bounds.right && point.y < bounds.bottom) {
                input.x = point.x;
                input.y = point.y;
                emit_recording(input);
            }
        }
    }
    return CallNextHookEx(nullptr, code, message, data);
}
Result deliver(const Target& target, const InputEvent& event, bool cleanup) {
    if (cleanup && event.kind != EventKind::key_up && event.kind != EventKind::button_up) return failure("Cleanup can only release held inputs.");
    // Scan-code releases need no geometry and must promptly end this context's
    // accepted hold even if foreground changed. New presses still inspect.
    const auto window = cleanup && event.kind == EventKind::key_up ? WindowInfo{} : inspect(target);
    if (!cleanup && (!window.exists || !window.focused || window.minimized)) return failure("The selected Roblox window must be focused and visible.");
    INPUT input{};
    switch (event.kind) {
        case EventKind::key_down:
        case EventKind::key_up: {
            const auto key = keycode(event.key);
            if (!key) return failure("This keyboard key is unsupported on Windows.");
            input.type = INPUT_KEYBOARD;
            input.ki.wScan = key->scan;
            input.ki.dwFlags = KEYEVENTF_SCANCODE | (key->extended ? KEYEVENTF_EXTENDEDKEY : 0)
                | (event.kind == EventKind::key_up ? KEYEVENTF_KEYUP : 0);
            input.ki.dwExtraInfo = synthetic_marker;
            break;
        }
        case EventKind::mouse_move:
        case EventKind::button_down:
        case EventKind::button_up: {
            if (event.button > 2 || !std::isfinite(event.x) || !std::isfinite(event.y)) return failure("Invalid mouse input.");
            if (!cleanup && (event.x < 0 || event.y < 0 || event.x >= window.width || event.y >= window.height)) return failure("Mouse coordinates are outside the selected window.");
            input.type = INPUT_MOUSE;
            input.mi.dwExtraInfo = synthetic_marker;
            if (!cleanup) {
                const int left = GetSystemMetrics(SM_XVIRTUALSCREEN);
                const int top = GetSystemMetrics(SM_YVIRTUALSCREEN);
                const int width = GetSystemMetrics(SM_CXVIRTUALSCREEN);
                const int height = GetSystemMetrics(SM_CYVIRTUALSCREEN);
                if (width < 2 || height < 2) return failure("Windows could not determine desktop geometry.");
                input.mi.dx = static_cast<LONG>(std::lround((window.x + event.x - left)*65535.0/(width-1)));
                input.mi.dy = static_cast<LONG>(std::lround((window.y + event.y - top)*65535.0/(height-1)));
                input.mi.dwFlags = MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK | MOUSEEVENTF_MOVE;
            }
            if (event.kind != EventKind::mouse_move) {
                const bool down = event.kind == EventKind::button_down;
                constexpr DWORD downs[] = {MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_MIDDLEDOWN};
                constexpr DWORD ups[] = {MOUSEEVENTF_LEFTUP, MOUSEEVENTF_RIGHTUP, MOUSEEVENTF_MIDDLEUP};
                input.mi.dwFlags |= down ? downs[event.button] : ups[event.button];
            }
            break;
        }
        case EventKind::scroll: {
            if (event.scroll_x < -10000 || event.scroll_x > 10000 || event.scroll_y < -10000 || event.scroll_y > 10000) return failure("Scroll amount is outside supported limits.");
            INPUT wheel[2]{};
            UINT count = 0;
            if (event.scroll_y) {
                wheel[count].type = INPUT_MOUSE;
                wheel[count].mi.dwFlags = MOUSEEVENTF_WHEEL;
                wheel[count].mi.mouseData = static_cast<DWORD>(event.scroll_y*WHEEL_DELTA);
                wheel[count++].mi.dwExtraInfo = synthetic_marker;
            }
            if (event.scroll_x) {
                wheel[count].type = INPUT_MOUSE;
                wheel[count].mi.dwFlags = MOUSEEVENTF_HWHEEL;
                wheel[count].mi.mouseData = static_cast<DWORD>(event.scroll_x*WHEEL_DELTA);
                wheel[count++].mi.dwExtraInfo = synthetic_marker;
            }
            if (!count || SendInput(count, wheel, sizeof(INPUT)) == count) return {true,{}};
            return failure("Windows rejected the scroll input. Check process integrity levels.");
        }
        case EventKind::delay: return {true,{}};
        default: return failure("Unknown native input event kind.");
    }
    if (SendInput(1,&input,sizeof(INPUT)) != 1) return failure("Windows rejected the input. Check process integrity levels and focus.");
    return {true,{}};
}
}

uint64_t monotonic_us() {
    return std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now().time_since_epoch()).count();
}
Capabilities capabilities(bool) {
    Capabilities result;
    result.keyboard = result.mouse = result.recording = result.capture = true;
    result.accessibility = result.screen_recording = result.input_monitoring = true;
    result.input_backend = "Win32 focused SendInput";
    result.capture_backend = "GDI visible client capture";
    result.limitation = "Focused input shares the physical keyboard and cursor. Background, minimized, and isolated input are unsupported. Windows integrity levels can reject input. GDI capture requires the selected window to be foreground and visible. OS API submission does not verify game acceptance.";
    return result;
}
WindowInfo inspect(const Target& target) {
    WindowInfo result;
    HWND window = handle(target);
    if (!window) return result;
    RECT client{};
    POINT origin{};
    if (!GetClientRect(window,&client) || !ClientToScreen(window,&origin)) return result;
    result.exists = true;
    result.window_id = static_cast<uint64_t>(reinterpret_cast<uintptr_t>(window));
    result.focused = GetForegroundWindow() == window;
    result.minimized = IsIconic(window) != FALSE;
    result.x = origin.x;
    result.y = origin.y;
    result.width = static_cast<uint32_t>(std::max(0L,client.right-client.left));
    result.height = static_cast<uint32_t>(std::max(0L,client.bottom-client.top));
    return result;
}
Result focus(const Target& target) {
    if (!target.pid || !target.window_id) return failure("Select an exact target window before focusing.");
    HWND window = handle(target);
    if (!window || GetAncestor(window, GA_ROOT) != window)
        return failure("The selected window closed or no longer belongs to the verified process.");
    if (IsIconic(window)) ShowWindow(window, SW_RESTORE);
    else ShowWindow(window, SW_SHOW);
    // Recheck ownership immediately before activation. Do not attach input
    // threads, synthesize keys, or cycle through other foreground windows.
    if (handle(target) != window)
        return failure("The selected window changed before it could be focused.");
    if (GetForegroundWindow() != window && !SetForegroundWindow(window))
        return failure("Windows denied foreground activation. Select the target window and try Start again.");
    const auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(750);
    do {
        const auto info = inspect(target);
        if (!info.exists) return failure("The selected window closed while focusing.");
        if (info.window_id == target.window_id && info.focused && !info.minimized && IsWindowVisible(window))
            return {true, {}};
        std::this_thread::sleep_for(std::chrono::milliseconds(10));
    } while (std::chrono::steady_clock::now() < deadline);
    return failure("The selected window did not become focused and visible. Select it and try Start again.");
}
Result send(const Target& target,const InputEvent& event) { return deliver(target,event,false); }
Result release(const Target& target,const InputEvent& event) { return deliver(target,event,true); }
Result capture(const Target& target,Frame& frame) {
    frame = {};
    const auto window = inspect(target);
    if (!window.exists || !window.focused || window.minimized || !window.width || !window.height) return failure("Fresh GDI capture requires the selected window to be focused and visible.");
    if (window.width>8192 || window.height>8192) return failure("The capture dimensions are unsupported.");
    HWND hwnd = handle(target);
    HDC source = GetDC(hwnd);
    if (!source) return failure("Windows could not access the selected client surface.");
    HDC memory = CreateCompatibleDC(source);
    HBITMAP bitmap = CreateCompatibleBitmap(source,window.width,window.height);
    if (!memory || !bitmap) {
        if (bitmap) DeleteObject(bitmap);
        if (memory) DeleteDC(memory);
        ReleaseDC(hwnd,source);
        return failure("Windows could not allocate a capture surface.");
    }
    const auto previous = SelectObject(memory,bitmap);
    const uint64_t began = monotonic_us();
    const bool copied = BitBlt(memory,0,0,window.width,window.height,source,0,0,SRCCOPY|CAPTUREBLT) != FALSE;
    SelectObject(memory,previous);
    BITMAPINFO info{};
    info.bmiHeader.biSize=sizeof(BITMAPINFOHEADER);
    info.bmiHeader.biWidth=static_cast<LONG>(window.width);
    info.bmiHeader.biHeight=-static_cast<LONG>(window.height);
    info.bmiHeader.biPlanes=1;
    info.bmiHeader.biBitCount=32;
    info.bmiHeader.biCompression=BI_RGB;
    frame.width=window.width;
    frame.height=window.height;
    frame.stride=window.width*4;
    frame.bgra.resize(static_cast<size_t>(frame.stride)*frame.height);
    const bool read = copied && GetDIBits(memory,bitmap,0,frame.height,frame.bgra.data(),&info,DIB_RGB_COLORS)==frame.height;
    DeleteObject(bitmap);
    DeleteDC(memory);
    ReleaseDC(hwnd,source);
    if (!read) { frame={}; return failure("Windows did not return a fresh client frame."); }
    // GDI's BI_RGB alpha byte is unspecified. Normalize it for image consumers.
    for (size_t i=3;i<frame.bgra.size();i+=4) frame.bgra[i]=255;
    frame.timestamp_us=began;
    frame.source_id=target.window_id;
    return {true,{}};
}
Result recording_start(const Target& target,RecordCallback callback) {
    std::lock_guard lock(recording_mutex);
    if (recording_thread.joinable()) return failure("Another recording is already active.");
    if (!handle(target)) return failure("The selected window is unavailable.");
    recording_target={target.pid, inspect(target).window_id};
    recording_callback=std::move(callback);
    recorded_keys.fill(false);
    recording_active=true;
    std::promise<bool> promise;
    auto ready=promise.get_future();
    recording_thread=std::thread([promise=std::move(promise)]() mutable {
        MSG message{};
        PeekMessageW(&message,nullptr,WM_USER,WM_USER,PM_NOREMOVE);
        recording_thread_id=GetCurrentThreadId();
        const HINSTANCE module=GetModuleHandleW(nullptr);
        HHOOK keyboard=SetWindowsHookExW(WH_KEYBOARD_LL,keyboard_hook,module,0);
        HHOOK mouse=SetWindowsHookExW(WH_MOUSE_LL,mouse_hook,module,0);
        promise.set_value(keyboard && mouse);
        if (keyboard && mouse) {
            while (recording_active && GetMessageW(&message,nullptr,0,0)>0) {
                TranslateMessage(&message);
                DispatchMessageW(&message);
            }
        }
        if (keyboard) UnhookWindowsHookEx(keyboard);
        if (mouse) UnhookWindowsHookEx(mouse);
        recording_thread_id=0;
        recording_active=false;
    });
    if (ready.get()) return {true,{}};
    recording_thread.join();
    recording_callback={};
    return failure("Windows could not install the recording observers.");
}
void recording_stop() {
    std::thread thread;
    {
        std::lock_guard lock(recording_mutex);
        recording_active=false;
        const DWORD id=recording_thread_id.load();
        if (id) PostThreadMessageW(id,WM_QUIT,0,0);
        thread=std::move(recording_thread);
    }
    if (thread.joinable()) {
        if (thread.get_id() == std::this_thread::get_id()) thread.detach();
        else thread.join();
    }
    std::lock_guard lock(recording_mutex);
    recording_callback={};
}
bool emergency_requested() {
    return (GetAsyncKeyState(VK_F12)&0x8000) && (GetAsyncKeyState(VK_CONTROL)&0x8000) && (GetAsyncKeyState(VK_SHIFT)&0x8000);
}
void shutdown() { recording_stop(); }
}
