#include "sentra_macro.h"
#include "receiver.hpp"
#include <iostream>
#include <string>
#include <vector>

namespace {
std::string quoted(const std::string& value) {
    std::string output = "\"";
    for (const auto character : value) {
        if (character == '\\' || character == '"') output += '\\';
        if (static_cast<unsigned char>(character) >= 32) output += character;
    }
    return output + "\"";
}
struct Scenario { const char* name; const char* state; const char* reason; };
}
int main(int argc, char** argv) {
    if (argc == 2 && std::string(argv[1]) == "--exercise-capture") {
        std::cout << exercise_capture_receiver() << '\n';
        sm_shutdown();
        return 0;
    }
    if (argc == 2 && std::string(argv[1]) == "--exercise-focused") {
        std::cout << exercise_focused_receiver() << '\n';
        sm_shutdown();
        return 0;
    }
    if (argc != 2 || std::string(argv[1]) != "--capabilities") {
        std::cerr << "Usage: sentra_macro_probe --capabilities | --exercise-focused | --exercise-capture\n"
                  << "Queries actual native permission/backend state. Sends no keyboard or mouse input.\n"
                  << "Scenario success requires an observable controlled-application exercise.\n";
        return 2;
    }
    SMCapabilities capability = {};
    if (sm_capabilities(&capability) != 0) {
        std::cerr << "The native capability query failed.\n";
        return 1;
    }
    const auto input_state = capability.focused_input && capability.emergency_hook ? "notTested" : "permissionRequired";
    const auto capture_state = capability.capture ? "notTested" :
        capability.screen_recording_permission ? "unsupported" : "permissionRequired";
    const std::vector<Scenario> scenarios = {
        {"focusedKeyboard", input_state, "Needs observable key events in a controlled foreground receiver."},
        {"focusedMouse", input_state, "Needs observable pointer/button events in a controlled foreground receiver."},
        {"unfocusedKeyboard", "unsupported", "No verified background-input backend is enabled."},
        {"unfocusedMouse", "unsupported", "No verified background-input backend is enabled."},
        {"minimizedInput", "unsupported", "The focused backend refuses minimized windows."},
        {"twoSimultaneousClients", "unsupported", "Global physical input permits only one active foreground owner."},
        {"threeIndependentCombinations", "unsupported", "Per-context logical state does not provide independent OS input delivery."},
        {"independentVirtualCursors", "unsupported", "Logical cursor positions do not isolate the physical cursor."},
        {"physicalKeyboardIsolation", "unsupported", "Focused playback shares the OS keyboard."},
        {"physicalMouseIsolation", "unsupported", "Focused playback shares the OS pointer."},
        {"focusChanges", input_state, "Needs an observable release-and-stop exercise during a real focus transition."},
        {"freshUnfocusedFrames", capture_state, "Requires two newly acquired controlled-window frames and source timestamps."},
        {"freshMinimizedFrames", "unsupported", "The current capture backends reject minimized windows."},
        {"minimizedGameProcessing", "notTested", "Rendering and gameplay continuity require application-specific evidence."},
        {"inputTimingUnderLoad", input_state, "Native scheduler unit timing is separate from observed OS input latency under load."},
        {"clientCrashRecovery", "notTested", "Requires observing a controlled receiver terminate during operation."},
        {"emergencyHeldKeyCleanup", capability.emergency_hook ? "notTested" : "permissionRequired", "Requires observed releases in a controlled receiver after physical Ctrl+Shift+F12."},
    };
    std::cout << "{\"schemaVersion\":1,\"abiVersion\":" << capability.abi_version
              << ",\"physicalInputSubmitted\":false,\"capturePerformed\":false,\"backend\":" << quoted(capability.backend)
              << ",\"capabilities\":{\"focusedInput\":" << capability.focused_input
              << ",\"recording\":" << capability.recording << ",\"capture\":" << capability.capture
              << ",\"accessibilityPermission\":" << capability.accessibility_permission
              << ",\"screenRecordingPermission\":" << capability.screen_recording_permission
              << ",\"inputMonitoringPermission\":" << capability.input_monitoring_permission
              << ",\"emergencyHotkey\":" << capability.emergency_hook
              << ",\"backgroundInput\":" << capability.background_input
              << ",\"minimizedInput\":" << capability.minimized_input
              << ",\"physicalInputIsolation\":" << capability.physical_input_isolation << "},\"scenarios\":[";
    for (size_t index = 0; index < scenarios.size(); ++index) {
        if (index) std::cout << ',';
        const auto& scenario = scenarios[index];
        std::cout << "{\"name\":" << quoted(scenario.name) << ",\"status\":" << quoted(scenario.state)
                  << ",\"reason\":" << quoted(scenario.reason) << '}';
    }
    std::cout << "]}\n";
    sm_shutdown();
    return 0;
}
