#pragma once

#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <vector>

namespace sentra::macro::window_match {

// Both WindowServer and Accessibility bounds are in logical screen points.
// Backing pixel scale must not be applied to either side of this comparison.
struct Rect {
    double x;
    double y;
    double width;
    double height;
};

struct Window {
    uint64_t id;
    uint32_t pid;
    Rect frame;
    std::string title;
};

struct Candidate {
    uint32_t pid;
    Rect frame;
    std::string title;
};

struct Selection {
    std::optional<size_t> index;
    bool ambiguous = false;
};

namespace detail {
inline bool valid(Rect frame) {
    return std::isfinite(frame.x) && std::isfinite(frame.y)
        && std::isfinite(frame.width) && std::isfinite(frame.height)
        && frame.width >= 1 && frame.height >= 1
        && std::isfinite(frame.x + frame.width)
        && std::isfinite(frame.y + frame.height);
}

inline bool inset(double amount, double maximum) {
    return amount >= -2 && amount <= maximum;
}

inline bool content_inside(Rect inner, Rect outer) {
    // Some clients expose a content rect rather than the outer frame. Keep
    // side/bottom differences small and bound the titlebar/toolbar inset.
    // This is only a candidate relation; selection still requires uniqueness
    // in both the CG and AX lists for the same verified process.
    return inset(inner.x - outer.x, 4)
        && inset((outer.x + outer.width) - (inner.x + inner.width), 4)
        && inset(inner.y - outer.y, 128)
        && inset((outer.y + outer.height) - (inner.y + inner.height), 4);
}
} // namespace detail

inline bool same_frame(Rect left, Rect right) {
    return detail::valid(left) && detail::valid(right)
        && std::abs(left.x - right.x) < 2
        && std::abs(left.y - right.y) < 2
        && std::abs(left.width - right.width) < 2
        && std::abs(left.height - right.height) < 2;
}

namespace detail {
inline bool matches(const Window& window, const Candidate& candidate, uint32_t pid) {
    if (!window.id || window.pid != pid || candidate.pid != pid
        || !valid(window.frame) || !valid(candidate.frame)) return false;
    if (!window.title.empty() && !candidate.title.empty()
        && window.title != candidate.title) return false;
    return same_frame(window.frame, candidate.frame)
        || content_inside(window.frame, candidate.frame)
        || content_inside(candidate.frame, window.frame);
}
} // namespace detail

inline Selection select(uint32_t pid, uint64_t window_id,
    const std::vector<Window>& cg, const std::vector<Candidate>& ax) {
    if (!pid || !window_id) return {};
    const Window* target = nullptr;
    for (const auto& window : cg) {
        if (window.id != window_id || window.pid != pid || !detail::valid(window.frame)) continue;
        if (target) return {std::nullopt, true};
        target = &window;
    }
    if (!target) return {};

    std::optional<size_t> selected;
    for (size_t index = 0; index < ax.size(); ++index) {
        if (!detail::matches(*target, ax[index], pid)) continue;
        if (selected) return {std::nullopt, true};
        selected = index;
    }
    if (!selected) return {};

    size_t reverse_matches = 0;
    for (const auto& window : cg)
        if (detail::matches(window, ax[*selected], pid)) ++reverse_matches;
    if (reverse_matches != 1) return {std::nullopt, reverse_matches > 1};
    return {selected, false};
}

// The caller supplies the eligible CG set (for application-only activation,
// its onscreen normal windows). Geometry itself never implies visibility.
inline bool unique_target(uint32_t pid, uint64_t window_id, const std::vector<Window>& cg) {
    if (!pid || !window_id) return false;
    size_t count = 0;
    bool found = false;
    for (const auto& window : cg) {
        if (window.pid != pid || !window.id || !detail::valid(window.frame)) continue;
        ++count;
        found = found || window.id == window_id;
    }
    return count == 1 && found;
}

inline bool is_auxiliary_overlay(const Window& window) {
    return window.title.empty() && (window.frame.width < 200 || window.frame.height < 120);
}

inline std::optional<size_t> inspect_target(uint32_t pid, uint64_t requested_window,
    const std::vector<Window>& cg, const std::vector<uint64_t>& onscreen_ids) {
    if (!pid) return std::nullopt;
    if (requested_window) {
        // A pinned window keeps its identity while hidden or minimized. Do
        // not silently replace it with a different visible process window.
        std::optional<size_t> selected;
        for (size_t index = 0; index < cg.size(); ++index) {
            const auto& window = cg[index];
            if (window.pid != pid || window.id != requested_window) continue;
            if (selected) return std::nullopt;
            selected = index;
        }
        if (selected && detail::valid(cg[*selected].frame)) return selected;
        return std::nullopt;
    }
    // CG lists are front-to-back. Auxiliary/offscreen process windows can
    // appear ahead of the actual game, so an initial target must be visible.
    for (size_t index = 0; index < cg.size(); ++index) {
        const auto& window = cg[index];
        if (window.pid == pid && window.id && detail::valid(window.frame)
            && std::find(onscreen_ids.begin(), onscreen_ids.end(), window.id) != onscreen_ids.end())
            return index;
    }
    return std::nullopt;
}

inline bool is_focused_target(uint32_t pid, uint64_t target_window, bool app_frontmost,
    const std::vector<Window>& cg, const std::vector<uint64_t>& onscreen_ids) {
    if (!pid || !target_window || !app_frontmost) return false;
    const auto target = inspect_target(pid, target_window, cg, onscreen_ids);
    if (!target) return false;
    if (std::find(onscreen_ids.begin(), onscreen_ids.end(), target_window) == onscreen_ids.end()) {
        return false;
    }
    // Roblox exposes untitled fullscreen titlebar/toolbar strips (e.g. 1470x33)
    // in layer 0 ahead of the active game window when menus or cursor reveals occur.
    // Any real competing window (titled or >=200x120) ahead of target still loses focus.
    for (size_t index = 0; index < *target; ++index) {
        const auto& window = cg[index];
        if (window.pid != pid || !window.id || !detail::valid(window.frame)) continue;
        if (std::find(onscreen_ids.begin(), onscreen_ids.end(), window.id) == onscreen_ids.end()) continue;
        if (!is_auxiliary_overlay(window)) return false;
    }
    return true;
}

} // namespace sentra::macro::window_match
