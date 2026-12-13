#include "macos/window_match.hpp"

#include <cstdlib>
#include <iostream>
#include <limits>

namespace {
namespace match = sentra::macro::window_match;

void require(bool value, const char* message) {
    if (value) return;
    std::cerr << message << '\n';
    std::exit(1);
}

const match::Rect frame{100, 200, 1000, 700};

match::Window cg(uint64_t id = 77, uint32_t pid = 42, match::Rect rect = frame,
    std::string title = "Roblox") {
    return {id, pid, rect, std::move(title)};
}

match::Candidate ax(match::Rect rect = frame, uint32_t pid = 42,
    std::string title = "Roblox") {
    return {pid, rect, std::move(title)};
}

void exact_identity() {
    auto result = match::select(42, 77, {cg()}, {
        ax({1300, 200, 1000, 700}), ax(), ax(frame, 99),
    });
    require(result.index == 1 && !result.ambiguous, "Select the exact same-process candidate index");
    require(!match::select(42, 78, {cg()}, {ax()}).index, "Reject an unknown pinned CG ID");
    require(!match::select(43, 77, {cg()}, {ax()}).index, "Reject a mismatched requested PID");
    require(!match::select(42, 77, {cg()}, {ax(frame, 43)}).index, "Reject another process's AX element");
    require(!match::select(0, 77, {cg()}, {ax()}).index, "Reject zero PID");
    require(!match::select(42, 0, {cg()}, {ax()}).index, "Reject zero window ID");
}

void content_frames() {
    for (const double titlebar : {28.0, 52.0, 128.0}) {
        const match::Rect content{100, 200 + titlebar, 1000, 700 - titlebar};
        require(match::select(42, 77, {cg()}, {ax(content)}).index == 0,
            "Accept a unique content frame with bounded titlebar/toolbar inset");
        require(match::select(42, 77, {cg(77, 42, content)}, {ax()}).index == 0,
            "Accept a unique outer AX frame when CG reports content bounds");
    }
    require(match::select(42, 77, {cg()}, {ax({101, 229, 998, 670})}).index == 0,
        "Accept small frame borders around the content rectangle");
    require(!match::select(42, 77, {cg()}, {ax({100, 329, 1000, 571})}).index,
        "Reject a top inset beyond the bounded toolbar allowance");
    require(!match::select(42, 77, {cg()}, {ax({105, 228, 990, 672})}).index,
        "Reject unrelated inner windows with excessive side insets");
    require(!match::select(42, 77, {cg()}, {ax({100, 228, 1000, 660})}).index,
        "Reject unrelated inner windows with excessive bottom inset");
}

void logical_points() {
    const match::Rect fractional{-1263.5, -237.25, 1000.5, 700.25};
    require(match::same_frame(fractional, {-1263, -237, 1000, 700}),
        "Allow fractional logical points and negative display coordinates");
    require(match::select(42, 77, {cg(77, 42, fractional)}, {ax(fractional)}).index == 0,
        "Select windows on displays with negative logical coordinates");
    require(!match::select(42, 77, {cg()}, {ax({200, 400, 2000, 1400})}).index,
        "Do not interpret Retina backing pixels as matching logical points");
    require(!match::select(42, 77, {cg()}, {ax({50, 100, 500, 350})}).index,
        "Do not scale Accessibility coordinates to manufacture a match");
    require(!match::same_frame(frame, {102, 200, 1000, 700}),
        "Exact frame tolerance is strictly less than two points");
}

void ambiguity() {
    auto result = match::select(42, 77, {cg()}, {ax(), ax()});
    require(!result.index && result.ambiguous, "Reject duplicate same-process AX candidates");
    result = match::select(42, 77, {cg(), cg(78)}, {ax()});
    require(!result.index && result.ambiguous,
        "Reject an AX candidate that can belong to two same-process CG windows");
    result = match::select(42, 77, {cg(), cg()}, {ax()});
    require(!result.index && result.ambiguous, "Reject repeated pinned CG entries");
    result = match::select(42, 77, {cg(), cg(78, 99)}, {ax(), ax(frame, 99)});
    require(result.index == 0 && !result.ambiguous,
        "Other processes with identical window geometry cannot cause a match");
    result = match::select(42, 77, {cg(), cg(78, 42, frame, "Settings")}, {
        ax(frame, 42, "Settings"), ax(),
    });
    require(result.index == 1 && !result.ambiguous,
        "Use agreeing public titles to distinguish overlapping same-process windows");
    require(!match::select(42, 77, {cg()}, {ax(frame, 42, "Other window")}).index,
        "Do not ignore conflicting exposed window titles");
    require(match::select(42, 77, {cg()}, {ax(frame, 42, "")}).index == 0,
        "Missing titles do not prevent a unique geometry match");
    result = match::select(42, 77, {cg(), cg(78, 42, frame, "")}, {ax()});
    require(!result.index && result.ambiguous,
        "A missing title cannot disambiguate overlapping CG windows");
}

void invalid_geometry() {
    const double nan = std::numeric_limits<double>::quiet_NaN();
    const double infinity = std::numeric_limits<double>::infinity();
    const double maximum = std::numeric_limits<double>::max();
    for (const auto invalid : {
        match::Rect{nan, 200, 1000, 700},
        match::Rect{100, infinity, 1000, 700},
        match::Rect{100, 200, 0, 700},
        match::Rect{100, 200, 1000, -1},
        match::Rect{maximum, 200, maximum, 700},
    }) {
        require(!match::same_frame(invalid, invalid), "Invalid rectangles never match themselves");
        require(!match::select(42, 77, {cg()}, {ax(invalid)}).index,
            "Invalid AX bounds do not participate in selection");
        require(!match::select(42, 77, {cg(77, 42, invalid)}, {ax()}).index,
            "Invalid CG bounds do not participate in selection");
    }
}

void activation_gate() {
    require(match::unique_target(42, 77, {cg()}), "Permit activation for the sole pinned process window");
    require(match::unique_target(42, 77, {cg(), cg(78, 99)}),
        "Only windows owned by the verified process affect activation uniqueness");
    require(!match::unique_target(42, 77, {cg(), cg(78, 42, {-1200, 200, 1000, 700})}),
        "A second provided process window prevents application-only activation");
    require(!match::unique_target(42, 78, {cg()}), "Fallback still requires the pinned window ID");
    require(!match::unique_target(43, 77, {cg()}), "Fallback still requires the verified PID");
    require(!match::unique_target(42, 77, {}), "An absent target cannot be activated");
    require(!match::unique_target(0, 77, {cg()}), "Fallback rejects zero PID");
    require(!match::unique_target(42, 0, {cg()}), "Fallback rejects zero window ID");
    require(!match::unique_target(42, 77, {cg(), cg()}), "Fallback rejects duplicate window entries");
}

void visible_initial_target() {
    const std::vector<match::Window> windows{
        cg(12335, 42, {0, 0, 1470, 33}, ""),
        cg(12336, 42, {0, 0, 1470, 33}, ""),
        cg(12337, 42, {0, 0, 500, 500}, ""),
        cg(12338, 42, {0, 0, 1470, 33}, ""),
        cg(12339, 42, {0, 0, 500, 500}, ""),
        cg(12340, 42, {0, 33, 1470, 878}, "Roblox"),
    };
    require(match::inspect_target(42, 0, windows, {12340}) == 5,
        "Skip offscreen Roblox auxiliary windows before the visible game");
    require(match::inspect_target(42, 12335, windows, {12340}) == 0,
        "An explicitly pinned offscreen window retains its exact identity");
    require(match::inspect_target(42, 12340, windows, {}) == 5,
        "A pinned game window remains inspectable while hidden or minimized");
    require(match::inspect_target(42, 0, windows, {12340, 12337}) == 2,
        "Multiple visible windows follow CG ordering rather than onscreen ID ordering");
    require(!match::inspect_target(42, 0, windows, {}),
        "Do not guess an offscreen initial target when no process window is visible");
    require(!match::inspect_target(99, 0, windows, {12340}),
        "Visible initial selection cannot cross the verified process boundary");
    require(!match::inspect_target(99, 12340, windows, {12340}),
        "A pinned CG ID cannot cross the verified process boundary");
    require(!match::inspect_target(42, 99999, windows, {12340}),
        "A missing pinned ID cannot fall back to another visible window");
    require(!match::inspect_target(0, 0, windows, {12340}), "Reject zero PID during initial selection");
    require(!match::inspect_target(0, 12340, windows, {12340}), "Reject zero PID for pinned selection");
    require(!match::inspect_target(42, 77, {cg(), cg()}, {77}),
        "Duplicate same-process pinned CG IDs are ambiguous");
    require(!match::inspect_target(42, 77, {cg(77, 42, {0, 0, 0, 700})}, {77}),
        "A pinned window still requires valid frame geometry");
    require(match::inspect_target(42, 0, {cg(77, 42, {0, 0, 0, 700}), cg(78)}, {77, 78}) == 1,
        "Invalid visible geometry is skipped before choosing a target");

    require(match::is_focused_target(42, 12340, true, windows, {12335, 12338, 12340}),
        "Untitled Roblox titlebar strip overlays ahead of the selected game window keep focus");
    require(!match::is_focused_target(42, 12340, true, windows, {12337, 12340}),
        "A second competing game-sized window ahead of the selected target loses focus");
    require(!match::is_focused_target(42, 12340, false, windows, {12335, 12340}),
        "Another frontmost application loses focus even when overlays are present");
    require(!match::is_focused_target(42, 12340, true, windows, {12335}),
        "An offscreen target window is not focused");
}
} // namespace

int main() {
    exact_identity();
    content_frames();
    logical_points();
    ambiguity();
    invalid_geometry();
    activation_gate();
    visible_initial_target();
    std::cout << "7 window matching regression scenarios passed\n";
}
