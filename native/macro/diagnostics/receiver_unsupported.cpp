#include "receiver.hpp"
std::string exercise_focused_receiver() {
    return "{\"physicalInputSubmitted\":false,\"status\":\"unsupported\"}";
}

std::string exercise_capture_receiver() {
    return "{\"physicalInputSubmitted\":false,\"capturePerformed\":false,\"status\":\"unsupported\",\"reason\":\"The current capture backend cannot verify unfocused frames.\"}";
}
