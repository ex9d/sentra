#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include "receiver.hpp"
#include "sentra_macro.h"
#include <atomic>
#include <chrono>
#include <thread>
namespace {
std::atomic<uint32_t> key_down{0}, key_up{0}, mouse_down{0}, mouse_up{0}, scroll_count{0};
LRESULT CALLBACK receive(HWND window, UINT message, WPARAM word, LPARAM parameter) {
    if (message == WM_KEYDOWN && word == 'A') ++key_down;
    if (message == WM_KEYUP && word == 'A') ++key_up;
    if (message == WM_LBUTTONDOWN) ++mouse_down;
    if (message == WM_LBUTTONUP) ++mouse_up;
    if (message == WM_MOUSEWHEEL) ++scroll_count;
    return DefWindowProcW(window,message,word,parameter);
}
}
std::string exercise_focused_receiver() {
    SMCapabilities capability = {};
    sm_capabilities(&capability);
    if (!capability.focused_input || !capability.emergency_hook)
        return "{\"physicalInputSubmitted\":false,\"status\":\"permissionRequired\"}";
    const auto instance = GetModuleHandleW(nullptr);
    WNDCLASSW window_class = {};
    window_class.hInstance = instance;
    window_class.lpfnWndProc = receive;
    window_class.lpszClassName = L"SentraMacroControlledReceiver";
    if (!RegisterClassW(&window_class)) return "{\"physicalInputSubmitted\":false,\"status\":\"failed\",\"reason\":\"Could not register receiver window.\"}";
    HWND window = CreateWindowExW(0,window_class.lpszClassName,L"Sentra macro compatibility receiver",
        WS_OVERLAPPEDWINDOW,CW_USEDEFAULT,CW_USEDEFAULT,420,300,nullptr,nullptr,instance,nullptr);
    if (!window) { UnregisterClassW(window_class.lpszClassName,instance); return "{\"physicalInputSubmitted\":false,\"status\":\"failed\"}"; }
    ShowWindow(window,SW_SHOW);
    SetForegroundWindow(window);
    SetFocus(window);
    char error[512] = {};
    const auto context = sm_context_create({static_cast<int32_t>(GetCurrentProcessId()),0,static_cast<uint64_t>(reinterpret_cast<uintptr_t>(window))},error,sizeof(error));
    SMAction actions[6] = {};
    actions[0].kind = SM_KEY_DOWN; actions[0].code = 4;
    actions[1].kind = SM_KEY_UP; actions[1].code = 4; actions[1].delay_ms = 40;
    actions[2].kind = SM_MOUSE_MOVE; actions[2].x = 50; actions[2].y = 60;
    actions[3].kind = SM_MOUSE_DOWN; actions[3].code = 1; actions[3].x = 50; actions[3].y = 60;
    actions[4].kind = SM_MOUSE_UP; actions[4].code = 1; actions[4].x = 50; actions[4].y = 60; actions[4].delay_ms = 40;
    actions[5].kind = SM_SCROLL; actions[5].y = -1;
    const bool focused = context && sm_focus(context,error,sizeof(error)) == 0;
    const bool started = focused && sm_start(context,actions,6,1,1,error,sizeof(error)) == 0;
    const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(3);
    SMStatus status = {};
    while (started && std::chrono::steady_clock::now() < deadline) {
        MSG message;
        while (PeekMessageW(&message,nullptr,0,0,PM_REMOVE)) { TranslateMessage(&message); DispatchMessageW(&message); }
        sm_status(context,&status,error,sizeof(error));
        if (status.state == SM_ERROR || status.state == SM_STOPPED || (status.state == SM_COMPLETED && key_up && mouse_up && scroll_count)) break;
        std::this_thread::sleep_for(std::chrono::milliseconds(5));
    }
    if (context) { sm_control(context,SM_STOP,error,sizeof(error)); sm_context_destroy(context,error,sizeof(error)); }
    DestroyWindow(window);
    UnregisterClassW(window_class.lpszClassName,instance);
    const bool keyboard = started && key_down > 0 && key_up > 0;
    const bool mouse = started && mouse_down > 0 && mouse_up > 0 && scroll_count > 0;
    return std::string("{\"physicalInputSubmitted\":") + (started ? "true" : "false") +
        ",\"receiver\":\"Win32 window owned by this probe\",\"focusedWindow\":\"" + (focused ? "supported" : "failed") +
        "\",\"focusedKeyboard\":\"" + (keyboard ? "supported" : "failed") +
        "\",\"focusedMouse\":\"" + (mouse ? "supported" : "failed") + "\",\"robloxCompatibility\":\"notTested\"}";
}

std::string exercise_capture_receiver() {
    return "{\"physicalInputSubmitted\":false,\"capturePerformed\":false,\"status\":\"unsupported\",\"reason\":\"The current capture backend cannot verify unfocused frames.\"}";
}
