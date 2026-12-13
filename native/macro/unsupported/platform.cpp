#include "../platform.hpp"
#include <chrono>
namespace sentra::macro {
uint64_t monotonic_us() {
    return std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now().time_since_epoch()).count();
}
Capabilities capabilities(bool) {
    Capabilities result;
    result.input_backend="Unsupported operating system";
    result.capture_backend="Unavailable";
    result.limitation="Native macros require Windows or macOS. No input or capture backend is installed for this operating system.";
    return result;
}
WindowInfo inspect(const Target&) { return {}; }
Result focus(const Target&) { return {false,"Native window focus is unsupported on this operating system."}; }
Result send(const Target&,const InputEvent&) { return {false,"Native macro input is unsupported on this operating system."}; }
Result release(const Target&,const InputEvent&) { return {false,"Native macro input is unsupported on this operating system."}; }
Result capture(const Target&,Frame& frame) { frame={}; return {false,"Native window capture is unsupported on this operating system."}; }
Result recording_start(const Target&,RecordCallback) { return {false,"Native macro recording is unsupported on this operating system."}; }
void recording_stop() {}
bool emergency_requested() { return false; }
void shutdown() {}
}
