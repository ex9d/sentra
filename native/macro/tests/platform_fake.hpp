#pragma once
#include "platform.hpp"
namespace fake {
void reset();
void focus(bool focused);
void stale(bool stale);
void fail_sends(bool fail);
void fail_releases(bool fail);
void emergency(bool requested);
void exists(bool value);
void minimized(bool value);
void window_id(uint64_t value);
void permissions(bool value);
void monitoring(bool value);
void focus_effective(bool value);
void focus_failure(std::string message);
void on_focus(std::function<void()> callback);
void on_capture(std::function<void()> callback);
void on_record_begin(std::function<void()> callback);
void on_record_stop(std::function<void()> callback);
void capture_values(std::vector<uint8_t> values);
size_t focus_requests();
size_t permission_requests();
size_t capture_requests();
std::vector<sentra::macro::InputEvent> events();
void record(sentra::macro::InputEvent event);
}
