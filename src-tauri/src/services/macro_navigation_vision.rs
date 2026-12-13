//! Bounded, pure image recognition for the navigation controller.
//!
//! This module never captures a screen, checks permissions, sends input, or
//! decides whether a frame is fresh. The caller must validate the exact source
//! window and monotonic timestamp before acting on an observation. Coordinates
//! are local to the supplied, tightly packed, top-down BGRA window image.
//!
//! The bundled GPL-3.0 Natro glyph masks are partial prompt samples. Matches are
//! visual evidence, not proof of world position, claim ownership, or respawn.
//! Prompt search uses the centered upper HUD band (at most 800 by 240 pixels).
//! Empty health is an optional reset-only hint from the upper-right HUD, not
//! a general death detector. Alignment color areas use the bottom/top quarter. See
//! native/macro/navigation-assets/NOTICE.md for provenance and limitations.

use std::{error::Error, fmt, sync::OnceLock};

#[cfg(target_os = "macos")]
mod hive_text;
#[cfg(all(test, target_os = "macos"))]
pub(crate) use hive_text::tests::synthetic_cannon_frame;

pub const MAX_PIXEL_COMPARISONS: u64 = 64_000_000;
const MAX_DIMENSION: u32 = 8192;
const SIGNATURE_COLUMNS: usize = 24;
const SIGNATURE_ROWS: usize = 16;

#[derive(Clone, Debug)]
pub struct CapturedFrame {
    pub width: u32,
    pub height: u32,
    pub window_id: u64,
    pub timestamp_ns: u64,
    /// Four bytes per pixel, in BGRA order; no row padding.
    pub pixels: Vec<u8>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct FrameId {
    pub window_id: u64,
    pub timestamp_ns: u64,
    pub width: u32,
    pub height: u32,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Detection {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
    pub scale: f32,
    /// Template agreement or the text recognizer's reported confidence; not a
    /// statistically calibrated recognition probability.
    pub confidence: f32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ImageRegion {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

/// A repeated color-area heuristic from Natro's camera routines, NOT a pose
/// estimate or a uniquely identifiable landmark. Corroborate across fresh
/// frames and a destination prompt before issuing subsequent movement.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct AlignmentEvidence {
    pub variant: &'static str,
    pub matching_windows: u32,
    pub required_windows: u32,
    pub independent_patches: u32,
    pub region: ImageRegion,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ProgressSignature {
    pub window_id: u64,
    pub width: u32,
    pub height: u32,
    samples: Vec<u8>,
}

impl ProgressSignature {
    /// Mean RGB change in 0..=1. Different windows or dimensions are incomparable.
    /// Small change is only a stuck candidate: camera motion, animations and a
    /// stationary destination can all change the interpretation of this value.
    pub fn difference(&self, previous: &Self) -> Option<f32> {
        if self.window_id != previous.window_id
            || self.width != previous.width
            || self.height != previous.height
            || self.samples.len() != previous.samples.len()
            || self.samples.is_empty()
        {
            return None;
        }
        let total: u64 = self
            .samples
            .iter()
            .zip(&previous.samples)
            .map(|(a, b)| a.abs_diff(*b) as u64)
            .sum();
        Some(total as f32 / (self.samples.len() as f32 * 255.0))
    }

    /// Compact diagnostic identifier; use `difference` for motion decisions.
    pub fn fingerprint(&self) -> u64 {
        self.samples.iter().fold(0xcbf29ce484222325, |hash, byte| {
            (hash ^ *byte as u64).wrapping_mul(0x100000001b3)
        })
    }
}

#[derive(Clone, Debug)]
pub struct SceneObservation {
    pub frame_id: FrameId,
    pub hive_claim: Option<Detection>,
    pub make_honey: Option<Detection>,
    pub collect_pollen: Option<Detection>,
    pub occupied_hive: Option<Detection>,
    /// A partial claim/ownership glyph is useful for diagnostics, not proof
    /// of the action when using the stationary macOS HUD reader.
    pub hive_glyph_hint: bool,
    pub press_e: Option<Detection>,
    pub cannon: Option<Detection>,
    /// Plausible interaction HUD geometry. Only a reason to release movement
    /// or keep waiting at the checkpoint; never a cannon label match.
    pub cannon_brake: bool,
    /// Searched only while waiting after an explicitly dispatched reset.
    pub reset_health: Option<Detection>,
    pub hive_alignment: Option<AlignmentEvidence>,
    pub spawn_alignment: Option<AlignmentEvidence>,
    /// Only Some(true) is produced: an enabled blue icon was found. A missing
    /// icon cannot distinguish disabled shift lock from an unsupported UI.
    /// Callers may disable fresh positive-on evidence, but must describe any
    /// initial off state as a setup assumption rather than a verified absence.
    pub shift_lock: Option<bool>,
    /// Texture in the central world crop; not proof of character position.
    pub world_visible: bool,
    pub progress_signature: ProgressSignature,
    /// Exhaustion means unknown, not absence. All detections are cleared when
    /// exhausted so an incomplete scan cannot authorize a navigation action.
    pub budget_exhausted: bool,
    /// Pixel comparisons used by matching; always <= MAX_PIXEL_COMPARISONS.
    pub comparisons: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum VisionError {
    InvalidDimensions,
    InvalidPixelBuffer,
}

impl fmt::Display for VisionError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::InvalidDimensions => "Navigation image dimensions are invalid",
            Self::InvalidPixelBuffer => "Navigation requires a tightly packed BGRA image",
        })
    }
}
impl Error for VisionError {}

pub fn detect(
    frame: &CapturedFrame,
    inspect_reset_health: bool,
) -> Result<SceneObservation, VisionError> {
    detect_with_budget(frame, inspect_reset_health, MAX_PIXEL_COMPARISONS)
}

/// At stationary hive checkpoints, verify claim/ownership from full HUD labels
/// on macOS. The pixel scan still supplies context and conflicting evidence.
/// Other platforms keep the bounded pixel path.
pub fn detect_hive_hud(frame: &CapturedFrame) -> Result<SceneObservation, VisionError> {
    let scene = detect(frame, false)?;
    #[cfg(target_os = "macos")]
    let scene = hive_text::supplement(frame, prompt_region(frame), scene);
    Ok(scene)
}

/// At the red-cannon checkpoint, use the full action label on macOS instead
/// of authorizing the route with the partial Natro glyph alone.
pub fn detect_cannon_hud(frame: &CapturedFrame) -> Result<SceneObservation, VisionError> {
    #[cfg(target_os = "macos")]
    {
        validate(frame)?;
        let mut scene = base_observation(frame);
        let hud = prompt_region(frame);
        let cue = hive_text::cannon_cue(frame, hud);
        scene.cannon_brake = cue.is_some();
        scene.cannon = hive_text::red_cannon(frame, hud, cue);
        Ok(scene)
    }
    #[cfg(not(target_os = "macos"))]
    detect(frame, false)
}

/// A moving frame can release the walk, never authorize an interaction. Keep
/// the world samples for progress tracking, but leave text recognition until
/// after native input is released.
pub fn detect_cannon_motion(frame: &CapturedFrame) -> Result<SceneObservation, VisionError> {
    #[cfg(target_os = "macos")]
    {
        validate(frame)?;
        let mut scene = base_observation(frame);
        scene.cannon_brake = hive_text::cannon_cue(frame, prompt_region(frame)).is_some();
        Ok(scene)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let mut scene = detect(frame, false)?;
        scene.cannon_brake = scene.cannon.take().is_some();
        Ok(scene)
    }
}

fn prompt_region(frame: &CapturedFrame) -> ImageRegion {
    // The source prompt crop is centered and 400 pixels wide. Allow its 2x
    // supported scale and extra vertical platform chrome without scanning a 4K
    // world's full width for every glyph and scale.
    let width = frame.width.min(800);
    ImageRegion {
        x: (frame.width - width) / 2,
        y: 0,
        width,
        height: frame.height.min((frame.height / 4).clamp(150, 240)),
    }
}

fn base_observation(frame: &CapturedFrame) -> SceneObservation {
    let progress_signature = signature(frame);
    SceneObservation {
        frame_id: FrameId {
            window_id: frame.window_id,
            timestamp_ns: frame.timestamp_ns,
            width: frame.width,
            height: frame.height,
        },
        hive_claim: None,
        make_honey: None,
        collect_pollen: None,
        occupied_hive: None,
        hive_glyph_hint: false,
        press_e: None,
        cannon: None,
        cannon_brake: false,
        reset_health: None,
        hive_alignment: None,
        spawn_alignment: None,
        shift_lock: None,
        world_visible: world_visible(&progress_signature),
        progress_signature,
        budget_exhausted: false,
        comparisons: 0,
    }
}

// A smaller caller budget is useful when sharing a controller time slice.
// Larger requests are clamped to the fixed maximum.
fn detect_with_budget(
    frame: &CapturedFrame,
    inspect_reset_health: bool,
    requested_budget: u64,
) -> Result<SceneObservation, VisionError> {
    validate(frame)?;
    let mut observation = base_observation(frame);
    let mut budget = Budget {
        remaining: requested_budget.min(MAX_PIXEL_COMPARISONS),
        used: 0,
        exhausted: false,
    };
    let templates = templates();
    let prompt_region = prompt_region(frame);
    let press_e_region = ImageRegion {
        height: frame.height.min((frame.height / 5).clamp(110, 180)),
        ..prompt_region
    };
    observation.hive_claim = search_region(frame, &templates[0], prompt_region, &mut budget)
        .or_else(|| search_region(frame, &templates[6], prompt_region, &mut budget));
    observation.make_honey = search_region(frame, &templates[1], prompt_region, &mut budget);
    observation.cannon = search_region(frame, &templates[2], prompt_region, &mut budget);
    if inspect_reset_health {
        // A gray rail is not distinctive in the scene. Stay near the Roblox
        // health HUD, allowing extra width/height for Retina and window chrome.
        let width = frame.width.min(256);
        let health_region = ImageRegion {
            x: frame.width - width,
            y: 0,
            width,
            height: frame.height.min(120),
        };
        observation.reset_health = search_region(frame, &templates[3], health_region, &mut budget);
    }
    observation.collect_pollen = search_region(frame, &templates[4], prompt_region, &mut budget)
        .or_else(|| search_region(frame, &templates[7], prompt_region, &mut budget));
    // Keep conflicting evidence visible. Skipping the trade search after a
    // claim/owned hit made it impossible for the input guard to reject an
    // ambiguous frame, even when the occupied-pad glyph was also present.
    observation.occupied_hive = search_region(frame, &templates[8], prompt_region, &mut budget)
        .or_else(|| search_region(frame, &templates[9], prompt_region, &mut budget))
        .or_else(|| search_region(frame, &templates[10], prompt_region, &mut budget));
    observation.press_e = search_region(frame, &templates[11], press_e_region, &mut budget);
    let shift_region = ImageRegion {
        x: 0,
        y: frame.height.saturating_sub(180),
        width: frame.width.min(180),
        height: frame.height.min(180),
    };
    observation.shift_lock =
        search_region(frame, &templates[5], shift_region, &mut budget).map(|_| true);
    observation.hive_alignment = alignment(frame, false, &mut budget);
    observation.spawn_alignment = alignment(frame, true, &mut budget);
    observation.comparisons = budget.used;
    observation.budget_exhausted = budget.exhausted;
    if budget.exhausted {
        observation.hive_claim = None;
        observation.make_honey = None;
        observation.collect_pollen = None;
        observation.occupied_hive = None;
        observation.press_e = None;
        observation.cannon = None;
        observation.reset_health = None;
        observation.hive_alignment = None;
        observation.spawn_alignment = None;
        observation.shift_lock = None;
        observation.world_visible = false;
    }
    Ok(observation)
}

fn validate(frame: &CapturedFrame) -> Result<(), VisionError> {
    if frame.width == 0
        || frame.height == 0
        || frame.width > MAX_DIMENSION
        || frame.height > MAX_DIMENSION
    {
        return Err(VisionError::InvalidDimensions);
    }
    let expected = frame.width as usize * frame.height as usize * 4;
    if frame.pixels.len() != expected {
        return Err(VisionError::InvalidPixelBuffer);
    }
    Ok(())
}

fn signature(frame: &CapturedFrame) -> ProgressSignature {
    let mut samples = Vec::with_capacity(SIGNATURE_COLUMNS * SIGNATURE_ROWS * 3);
    // Sample the central world area below the prompt band and above the hotbar.
    // Skip the avatar's center strip so idle character animation contributes
    // less than surrounding scenery. Sample 2x2 means to reduce single-pixel
    // noise without retaining another frame-sized image.
    for row in 0..SIGNATURE_ROWS {
        let y = ((38 * frame.height as usize) / 100
            + (row * 44 * frame.height as usize) / (100 * SIGNATURE_ROWS))
            .min(frame.height as usize - 1);
        for column in 0..SIGNATURE_COLUMNS {
            let fraction = if column < SIGNATURE_COLUMNS / 2 {
                15 + column * 25 / (SIGNATURE_COLUMNS / 2)
            } else {
                60 + (column - SIGNATURE_COLUMNS / 2) * 25 / (SIGNATURE_COLUMNS / 2)
            };
            let x = (fraction * frame.width as usize / 100).min(frame.width as usize - 1);
            let mut sum = [0u16; 3];
            for dy in 0..2 {
                for dx in 0..2 {
                    let offset = (((y + dy).min(frame.height as usize - 1) * frame.width as usize)
                        + (x + dx).min(frame.width as usize - 1))
                        * 4;
                    for (channel, value) in sum.iter_mut().enumerate() {
                        *value += frame.pixels[offset + channel] as u16;
                    }
                }
            }
            samples.extend(sum.map(|value| (value / 4) as u8));
        }
    }
    ProgressSignature {
        window_id: frame.window_id,
        width: frame.width,
        height: frame.height,
        samples,
    }
}

fn world_visible(signature: &ProgressSignature) -> bool {
    let values = &signature.samples;
    let mean = values.iter().map(|value| *value as f32).sum::<f32>() / values.len() as f32;
    let variance = values
        .iter()
        .map(|value| (*value as f32 - mean).powi(2))
        .sum::<f32>()
        / values.len() as f32;
    let textured = values
        .as_chunks::<3>()
        .0
        .windows(2)
        .filter(|pair| {
            pair[0]
                .iter()
                .zip(&pair[1])
                .map(|(a, b)| a.abs_diff(*b) as u32)
                .sum::<u32>()
                >= 24
        })
        .count();
    // Broad variance plus many changing world samples reject blank loading or
    // death screens and a single bright speck. UI/scene overlays may still have
    // texture, so the reset handoff also checks fresh spawn or hive evidence.
    (12.0..=243.0).contains(&mean) && variance >= 100.0 && textured >= 48
}

struct AlignmentColor {
    name: &'static str,
    bgr: [u8; 3],
}

fn alignment_colors(spawn: bool) -> &'static [AlignmentColor] {
    static HIVE: OnceLock<Vec<AlignmentColor>> = OnceLock::new();
    static SPAWN: OnceLock<Vec<AlignmentColor>> = OnceLock::new();
    let color = |name, bytes: &'static [u8]| AlignmentColor {
        name,
        bgr: [bytes[2], bytes[1], bytes[0]],
    };
    if spawn {
        SPAWN.get_or_init(|| {
            vec![
                color(
                    "day",
                    include_bytes!("../../../native/macro/navigation-assets/spawn-day.rgba"),
                ),
                color(
                    "night",
                    include_bytes!("../../../native/macro/navigation-assets/spawn-night.rgba"),
                ),
                color(
                    "day-honey",
                    include_bytes!("../../../native/macro/navigation-assets/spawn-day-honey.rgba"),
                ),
                color(
                    "day-meteor",
                    include_bytes!("../../../native/macro/navigation-assets/spawn-day-meteor.rgba"),
                ),
                color(
                    "day-snow",
                    include_bytes!("../../../native/macro/navigation-assets/spawn-day-snow.rgba"),
                ),
                color(
                    "day-snow-storm",
                    include_bytes!(
                        "../../../native/macro/navigation-assets/spawn-day-snow-storm.rgba"
                    ),
                ),
            ]
        })
    } else {
        HIVE.get_or_init(|| {
            vec![
                color(
                    "day",
                    include_bytes!("../../../native/macro/navigation-assets/hive-day.rgba"),
                ),
                color(
                    "night",
                    include_bytes!("../../../native/macro/navigation-assets/hive-night.rgba"),
                ),
                color(
                    "day-altUI",
                    include_bytes!("../../../native/macro/navigation-assets/hive-day-altUI.rgba"),
                ),
                color(
                    "night-altUI",
                    include_bytes!("../../../native/macro/navigation-assets/hive-night-altUI.rgba"),
                ),
                color(
                    "day-gifted",
                    include_bytes!("../../../native/macro/navigation-assets/hive-day-gifted.rgba"),
                ),
                color(
                    "night-gifted",
                    include_bytes!(
                        "../../../native/macro/navigation-assets/hive-night-gifted.rgba"
                    ),
                ),
                color(
                    "noshadow-day",
                    include_bytes!(
                        "../../../native/macro/navigation-assets/hive-noshadow-day.rgba"
                    ),
                ),
                color(
                    "noshadow-night",
                    include_bytes!(
                        "../../../native/macro/navigation-assets/hive-noshadow-night.rgba"
                    ),
                ),
                color(
                    "noshadow-gifted",
                    include_bytes!(
                        "../../../native/macro/navigation-assets/hive-noshadow-gifted.rgba"
                    ),
                ),
                color(
                    "wing",
                    include_bytes!("../../../native/macro/navigation-assets/hive-wing.rgba"),
                ),
            ]
        })
    }
}

fn alignment(frame: &CapturedFrame, spawn: bool, budget: &mut Budget) -> Option<AlignmentEvidence> {
    if budget.exhausted || frame.width < 88 || frame.height < 32 {
        return None;
    }
    let region = ImageRegion {
        x: 0,
        y: if spawn { 0 } else { frame.height * 3 / 4 },
        width: frame.width,
        height: frame.height / 4,
    };
    // Match the source's count of every complete, overlapping 22x4 window.
    // Disjoint patches plus extra span/area requirements rejected legitimate
    // narrow color bands and could hold the reset loop before hive claiming.
    let required = ((frame.width as u64 * frame.width as u64 / 3200) as u32).max(1);
    for template in alignment_colors(spawn) {
        let tolerance = if spawn { 5 } else { 4 };
        // Every possible 22x4 window contains exactly one point of this
        // lattice. One matching point can contribute at most 88 windows, so
        // this upper-bound prefilter cannot discard a valid alignment.
        let mut coarse_matches = 0u64;
        for y in (0..region.height).step_by(4) {
            for x in (0..region.width).step_by(22) {
                coarse_matches += u64::from(alignment_pixel(
                    frame,
                    template.bgr,
                    x,
                    region.y + y,
                    tolerance,
                    budget,
                ));
                if budget.exhausted {
                    return None;
                }
            }
        }
        if coarse_matches.saturating_mul(88) < u64::from(required) {
            continue;
        }
        let mut heights = vec![0u8; region.width as usize];
        let mut matching_windows = 0u32;
        let mut independent_patches = 0u32;
        for y in 0..region.height {
            let mut run = 0;
            for (x, height) in heights.iter_mut().enumerate() {
                let agrees = alignment_pixel(
                    frame,
                    template.bgr,
                    x as u32,
                    region.y + y,
                    tolerance,
                    budget,
                );
                if budget.exhausted {
                    return None;
                }
                *height = if agrees { (*height + 1).min(4) } else { 0 };
                run = if *height == 4 { run + 1 } else { 0 };
                if run < 22 {
                    continue;
                }
                matching_windows += 1;
                if (x + 1) % 22 == 0 && (y + 1) % 4 == 0 {
                    independent_patches += 1;
                }
                if matching_windows >= required {
                    return Some(AlignmentEvidence {
                        variant: template.name,
                        matching_windows,
                        required_windows: required,
                        independent_patches,
                        region,
                    });
                }
            }
        }
    }
    None
}

fn alignment_pixel(
    frame: &CapturedFrame,
    expected: [u8; 3],
    x: u32,
    y: u32,
    tolerance: u8,
    budget: &mut Budget,
) -> bool {
    if !budget.take() {
        return false;
    }
    let offset = (y as usize * frame.width as usize + x as usize) * 4;
    frame.pixels[offset..offset + 3]
        .iter()
        .zip(expected)
        .all(|(actual, target)| actual.abs_diff(target) <= tolerance)
}

struct Budget {
    remaining: u64,
    used: u64,
    exhausted: bool,
}

impl Budget {
    fn take(&mut self) -> bool {
        if self.remaining == 0 {
            self.exhausted = true;
            return false;
        }
        self.remaining -= 1;
        self.used += 1;
        true
    }
}

#[derive(Clone, Copy)]
struct Pixel {
    x: u32,
    y: u32,
    bgr: [u8; 3],
}

struct Variant {
    width: u32,
    height: u32,
    scale: f32,
    foreground: Vec<Pixel>,
    anchors: Vec<Pixel>,
    contrast: Vec<Pixel>,
    tolerance: u8,
    min_contrast: u32,
}

struct Template {
    variants: Vec<Variant>,
}

fn templates() -> &'static [Template; 12] {
    static TEMPLATES: OnceLock<[Template; 12]> = OnceLock::new();
    TEMPLATES.get_or_init(|| {
        [
            make_template(
                51,
                20,
                include_bytes!("../../../native/macro/navigation-assets/claimhive.rgba"),
                true,
            ),
            make_template(
                25,
                14,
                include_bytes!("../../../native/macro/navigation-assets/makehoney.rgba"),
                true,
            ),
            make_template(
                27,
                12,
                include_bytes!("../../../native/macro/navigation-assets/redcannon.rgba"),
                true,
            ),
            make_template_with_scales(
                40,
                6,
                include_bytes!("../../../native/macro/navigation-assets/emptyhealth.rgba"),
                false,
                10,
                &[8, 7, 6, 10, 12, 16],
            ),
            make_template(
                42,
                17,
                include_bytes!("../../../native/macro/navigation-assets/collectpollen.rgba"),
                true,
            ),
            make_template_with_scales(
                25,
                25,
                include_bytes!("../../../native/macro/navigation-assets/shiftlock.rgba"),
                true,
                16,
                &[8, 6, 10, 12, 16],
            ),
            make_template_with_scales(
                35,
                35,
                include_bytes!("../../../native/macro/navigation-assets/rev-claimhive.rgba"),
                true,
                28,
                &[4, 5, 6, 7, 8, 10, 12, 16],
            ),
            make_template_with_scales(
                26,
                18,
                include_bytes!("../../../native/macro/navigation-assets/rev-tomake.rgba"),
                true,
                28,
                &[8, 7, 6, 10, 12, 16],
            ),
            make_template_with_scales(
                23,
                18,
                include_bytes!("../../../native/macro/navigation-assets/rev-sendtrade.rgba"),
                true,
                28,
                &[8, 7, 6, 10, 12, 16],
            ),
            make_template_with_scales(
                24,
                18,
                include_bytes!("../../../native/macro/navigation-assets/rev-tradelocked.rgba"),
                true,
                28,
                &[8, 7, 6, 10, 12, 16],
            ),
            make_template_with_scales(
                17,
                18,
                include_bytes!("../../../native/macro/navigation-assets/rev-tradedisabled.rgba"),
                true,
                28,
                &[8, 7, 6, 10, 12, 16],
            ),
            make_template_with_scales(
                10,
                8,
                include_bytes!("../../../native/macro/navigation-assets/rev-press-e.rgba"),
                false,
                12,
                &[8, 10, 12, 16],
            ),
        ]
    })
}

fn make_template(width: u32, height: u32, rgba: &[u8], check_contrast: bool) -> Template {
    let tolerance = if check_contrast { 28 } else { 16 };
    // Include 0.875 (7/8) for macOS Retina logical window sizes alongside
    // [1.0, 0.75, 1.25, 1.5, 2.0].
    make_template_with_scales(
        width,
        height,
        rgba,
        check_contrast,
        tolerance,
        &[8, 7, 6, 10, 12, 16],
    )
}

fn make_template_with_scales(
    width: u32,
    height: u32,
    rgba: &[u8],
    check_contrast: bool,
    tolerance: u8,
    eighths_list: &[u32],
) -> Template {
    debug_assert_eq!(rgba.len(), width as usize * height as usize * 4);
    let mut variants = Vec::new();
    // Prefer native scale. All variants have finite integer dimensions and use
    // nearest-neighbor masks; no capture-sized rescaling allocation is needed.
    for &eighths in eighths_list {
        let scaled_width = (width * eighths + 4) / 8;
        let scaled_height = (height * eighths + 4) / 8;
        let source = |x: u32, y: u32| -> &[u8] {
            let offset =
                ((y * height / scaled_height * width + x * width / scaled_width) * 4) as usize;
            &rgba[offset..offset + 4]
        };
        let mut foreground = Vec::new();
        let mut contrast = Vec::new();
        for y in 0..scaled_height {
            for x in 0..scaled_width {
                let color = source(x, y);
                if color[3] >= 128 {
                    foreground.push(Pixel {
                        x,
                        y,
                        bgr: [color[2], color[1], color[0]],
                    });
                } else if check_contrast {
                    // Transparent pixels remain wildcards. Sample only pixels
                    // adjacent to the glyph for a separate contrast check, so
                    // a solid white rectangle cannot pass a white text mask.
                    let neighbors = [
                        (x.checked_sub(1), Some(y)),
                        (x.checked_add(1).filter(|x| *x < scaled_width), Some(y)),
                        (Some(x), y.checked_sub(1)),
                        (Some(x), y.checked_add(1).filter(|y| *y < scaled_height)),
                    ];
                    for (nx, ny) in neighbors {
                        if let (Some(nx), Some(ny)) = (nx, ny) {
                            let adjacent = source(nx, ny);
                            if adjacent[3] >= 128 {
                                contrast.push(Pixel {
                                    x,
                                    y,
                                    bgr: [adjacent[2], adjacent[1], adjacent[0]],
                                });
                                break;
                            }
                        }
                    }
                }
            }
        }
        // Every supported asset needs dozens of spatially distributed points;
        // no single-pixel, empty, or fully transparent match is meaningful.
        if foreground.len() < 32 || (check_contrast && contrast.len() < 16) {
            continue;
        }
        let mean_foreground = foreground
            .iter()
            .map(|p| (u32::from(p.bgr[0]) + u32::from(p.bgr[1]) + u32::from(p.bgr[2])) / 3)
            .sum::<u32>()
            / foreground.len() as u32;
        let min_contrast = if mean_foreground >= 200 { 72 } else { 32 };
        let anchors = distributed(&foreground, 12);
        variants.push(Variant {
            width: scaled_width,
            height: scaled_height,
            scale: eighths as f32 / 8.0,
            foreground,
            anchors,
            contrast: distributed(&contrast, 16),
            tolerance,
            min_contrast,
        });
    }
    Template { variants }
}

fn distributed(points: &[Pixel], maximum: usize) -> Vec<Pixel> {
    let count = points.len().min(maximum);
    (0..count)
        .map(|index| points[index * points.len() / count])
        .collect()
}

fn search_region(
    frame: &CapturedFrame,
    template: &Template,
    region: ImageRegion,
    budget: &mut Budget,
) -> Option<Detection> {
    if budget.exhausted {
        return None;
    }
    for variant in &template.variants {
        if variant.width > region.width || variant.height > region.height {
            continue;
        }
        for y in region.y..=region.y + region.height - variant.height {
            for x in region.x..=region.x + region.width - variant.width {
                if let Some(confidence) = candidate(frame, variant, x, y, budget) {
                    return Some(Detection {
                        x,
                        y,
                        width: variant.width,
                        height: variant.height,
                        scale: variant.scale,
                        confidence,
                    });
                }
                if budget.exhausted {
                    return None;
                }
            }
        }
    }
    None
}

fn color(frame: &CapturedFrame, pixel: &Pixel, x: u32, y: u32) -> [u8; 3] {
    let offset = ((y + pixel.y) as usize * frame.width as usize + (x + pixel.x) as usize) * 4;
    [
        frame.pixels[offset],
        frame.pixels[offset + 1],
        frame.pixels[offset + 2],
    ]
}

fn candidate(
    frame: &CapturedFrame,
    variant: &Variant,
    x: u32,
    y: u32,
    budget: &mut Budget,
) -> Option<f32> {
    // A single cheap foreground anchor rejects ordinary scenery. Check local
    // contrast before the remaining anchors so broad bright HUD/loading areas
    // cannot spend twelve foreground comparisons at every candidate position.
    let anchor_tolerance = if variant.tolerance >= 32 { 56 } else { 48 };
    for anchor in variant.anchors.iter().take(1) {
        if !budget.take() {
            return None;
        }
        let actual = color(frame, anchor, x, y);
        if actual
            .iter()
            .zip(anchor.bgr)
            .any(|(a, b)| a.abs_diff(b) > anchor_tolerance)
        {
            return None;
        }
    }
    let min_contrast = variant.min_contrast;
    let mut contrasting = 0usize;
    for (index, pixel) in variant.contrast.iter().enumerate() {
        if !budget.take() {
            return None;
        }
        let actual = color(frame, pixel, x, y);
        let mean_difference: u32 = actual
            .iter()
            .zip(pixel.bgr)
            .map(|(a, b)| a.abs_diff(b) as u32)
            .sum::<u32>()
            / 3;
        contrasting += usize::from(mean_difference >= min_contrast);
        if index + 1 - contrasting > variant.contrast.len() / 4 {
            return None;
        }
    }
    let contrast_agreement = if variant.contrast.is_empty() {
        1.0
    } else {
        contrasting as f32 / variant.contrast.len() as f32
    };
    for anchor in variant.anchors.iter().skip(1) {
        if !budget.take() {
            return None;
        }
        let actual = color(frame, anchor, x, y);
        if actual
            .iter()
            .zip(anchor.bgr)
            .any(|(a, b)| a.abs_diff(b) > anchor_tolerance)
        {
            return None;
        }
    }
    let mut error = 0u64;
    let mut misses = 0usize;
    let allowed_misses = if variant.tolerance >= 32 {
        variant.foreground.len() / 10
    } else {
        variant.foreground.len() / 25
    };
    for pixel in &variant.foreground {
        if !budget.take() {
            return None;
        }
        let actual = color(frame, pixel, x, y);
        let differences = [
            actual[0].abs_diff(pixel.bgr[0]),
            actual[1].abs_diff(pixel.bgr[1]),
            actual[2].abs_diff(pixel.bgr[2]),
        ];
        error += differences.iter().map(|value| *value as u64).sum::<u64>();
        if differences
            .iter()
            .any(|difference| *difference > variant.tolerance)
        {
            misses += 1;
            if misses > allowed_misses {
                return None;
            }
        }
    }
    let mean_error = error as f32 / (variant.foreground.len() * 3) as f32;
    let max_mean_error = if variant.tolerance >= 32 { 24.0 } else { 14.0 };
    if mean_error > max_mean_error {
        return None;
    }
    let confidence = 0.8 * (1.0 - mean_error / 255.0) + 0.2 * contrast_agreement;
    let min_confidence = if variant.tolerance >= 32 { 0.86 } else { 0.93 };
    (confidence >= min_confidence).then_some(confidence)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn detect(frame: &CapturedFrame) -> Result<SceneObservation, VisionError> {
        super::detect(frame, false)
    }

    fn blank(width: u32, height: u32) -> CapturedFrame {
        let mut pixels = vec![0; width as usize * height as usize * 4];
        for pixel in pixels.as_chunks_mut::<4>().0 {
            pixel.copy_from_slice(&[62, 71, 83, 255]);
        }
        CapturedFrame {
            width,
            height,
            window_id: 23,
            timestamp_ns: 7_000_000,
            pixels,
        }
    }

    fn paint(
        frame: &mut CapturedFrame,
        asset: &[u8],
        width: u32,
        height: u32,
        x: u32,
        y: u32,
        multiple: u32,
    ) {
        for sy in 0..height {
            for sx in 0..width {
                let pixel = &asset[((sy * width + sx) * 4) as usize..][..4];
                if pixel[3] == 0 {
                    continue;
                }
                for dy in 0..multiple {
                    for dx in 0..multiple {
                        let offset =
                            (((y + sy * multiple + dy) * frame.width + x + sx * multiple + dx) * 4)
                                as usize;
                        frame.pixels[offset..offset + 4]
                            .copy_from_slice(&[pixel[2], pixel[1], pixel[0], 255]);
                    }
                }
            }
        }
    }

    #[test]
    fn finds_prompt_assets_and_retains_frame_identity() {
        let mut frame = blank(640, 480);
        paint(
            &mut frame,
            include_bytes!("../../../native/macro/navigation-assets/claimhive.rgba"),
            51,
            20,
            7,
            23,
            1,
        );
        paint(
            &mut frame,
            include_bytes!("../../../native/macro/navigation-assets/makehoney.rgba"),
            25,
            14,
            500,
            48,
            1,
        );
        paint(
            &mut frame,
            include_bytes!("../../../native/macro/navigation-assets/redcannon.rgba"),
            27,
            12,
            380,
            95,
            1,
        );
        let result = detect(&frame).unwrap();
        assert!(!result.budget_exhausted);
        assert_eq!(result.hive_claim.map(|hit| (hit.x, hit.y)), Some((7, 23)));
        assert_eq!(result.make_honey.map(|hit| (hit.x, hit.y)), Some((500, 48)));
        assert_eq!(result.cannon.map(|hit| (hit.x, hit.y)), Some((380, 95)));
        assert_eq!(result.frame_id.window_id, 23);
        assert_eq!(result.frame_id.timestamp_ns, 7_000_000);
    }

    #[test]
    fn empty_health_pattern_is_ignored_during_travel_and_outside_the_hud_during_reset() {
        let mut frame = blank(800, 480);
        let asset = include_bytes!("../../../native/macro/navigation-assets/emptyhealth.rgba");
        paint(&mut frame, asset, 40, 6, 250, 20, 1);
        assert!(super::detect(&frame, true).unwrap().reset_health.is_none());
        paint(&mut frame, asset, 40, 6, 730, 20, 1);
        assert!(detect(&frame).unwrap().reset_health.is_none());
        assert_eq!(
            super::detect(&frame, true)
                .unwrap()
                .reset_health
                .map(|hit| (hit.x, hit.y)),
            Some((730, 20))
        );
    }

    #[test]
    fn transparent_background_is_a_mask_and_two_times_scale_is_found() {
        let mut frame = blank(640, 480);
        paint(
            &mut frame,
            include_bytes!("../../../native/macro/navigation-assets/makehoney.rgba"),
            25,
            14,
            540,
            80,
            2,
        );
        let result = detect(&frame).unwrap();
        let detection = result
            .make_honey
            .expect("scaled text is visible near right edge");
        assert_eq!((detection.x, detection.y, detection.scale), (540, 80, 2.0));
        assert!(detection.confidence > 0.98);
    }

    #[test]
    fn blank_single_pixel_and_solid_bright_regions_do_not_match() {
        let mut frame = blank(160, 120);
        let result = detect(&frame).unwrap();
        assert!(
            result.hive_claim.is_none()
                && result.make_honey.is_none()
                && result.cannon.is_none()
                && result.reset_health.is_none()
        );
        frame.pixels[4 * (10 * 160 + 10)..][..4].copy_from_slice(&[249, 255, 247, 255]);
        let result = detect(&frame).unwrap();
        assert!(
            result.hive_claim.is_none() && result.make_honey.is_none() && result.cannon.is_none()
        );
        for pixel in frame.pixels.as_chunks_mut::<4>().0 {
            pixel.copy_from_slice(&[249, 255, 247, 255]);
        }
        let result = detect(&frame).unwrap();
        assert!(!result.budget_exhausted);
        assert!(
            result.hive_claim.is_none() && result.make_honey.is_none() && result.cannon.is_none()
        );
    }

    #[test]
    fn invalid_buffers_are_rejected_before_sampling() {
        let mut frame = blank(64, 64);
        frame.width = u32::MAX;
        assert_eq!(detect(&frame).unwrap_err(), VisionError::InvalidDimensions);
        frame.width = 64;
        frame.pixels.pop();
        assert_eq!(detect(&frame).unwrap_err(), VisionError::InvalidPixelBuffer);
    }

    #[test]
    fn exhausted_budget_clears_earlier_results_and_never_overspends() {
        let mut frame = blank(160, 120);
        paint(
            &mut frame,
            include_bytes!("../../../native/macro/navigation-assets/claimhive.rgba"),
            51,
            20,
            0,
            0,
            1,
        );
        let result = detect_with_budget(&frame, true, 400).unwrap();
        assert!(result.budget_exhausted);
        assert_eq!(result.comparisons, 400);
        assert!(
            result.hive_claim.is_none()
                && result.make_honey.is_none()
                && result.cannon.is_none()
                && result.reset_health.is_none()
        );
        assert!(
            detect_with_budget(&frame, true, 0)
                .unwrap()
                .budget_exhausted
        );
    }

    #[test]
    fn ordinary_four_k_misses_fit_the_fixed_budget_including_bright_fill() {
        let mut frame = blank(3840, 2160);
        for fill in [[62, 71, 83, 255], [249, 255, 247, 255]] {
            for pixel in frame.pixels.as_chunks_mut::<4>().0 {
                pixel.copy_from_slice(&fill);
            }
            let observation = detect(&frame).unwrap();
            assert!(!observation.budget_exhausted);
            assert!(observation.comparisons <= MAX_PIXEL_COMPARISONS);
            assert!(observation.hive_claim.is_none());
            assert!(observation.make_honey.is_none());
            assert!(observation.collect_pollen.is_none());
            assert!(observation.cannon.is_none());
            assert!(observation.reset_health.is_none());
            assert!(observation.hive_alignment.is_none());
            assert!(observation.spawn_alignment.is_none());
        }
    }

    #[test]
    fn four_k_prompt_search_keeps_centered_two_times_hud_and_ignores_world_edges() {
        let mut frame = blank(3840, 2160);
        let honey = include_bytes!("../../../native/macro/navigation-assets/makehoney.rgba");
        paint(&mut frame, honey, 25, 14, 20, 40, 1);
        paint(&mut frame, honey, 25, 14, 1900, 100, 2);
        let observation = detect(&frame).unwrap();
        assert!(!observation.budget_exhausted);
        let detection = observation.make_honey.expect("centered scaled prompt");
        assert_eq!(
            (detection.x, detection.y, detection.scale),
            (1900, 100, 2.0)
        );
    }

    #[test]
    fn world_signature_excludes_top_hud_and_reports_scene_change() {
        let first = blank(320, 240);
        let previous = signature(&first);
        let mut changed = first.clone();
        changed.pixels[..320 * 40 * 4].fill(200);
        assert_eq!(signature(&changed).difference(&previous), Some(0.0));
        for pixel in changed.pixels[320 * 100 * 4..320 * 190 * 4]
            .as_chunks_mut::<4>()
            .0
        {
            pixel.copy_from_slice(&[200, 190, 180, 255]);
        }
        assert!(signature(&changed).difference(&previous).unwrap() > 0.2);
        changed.window_id += 1;
        assert_eq!(signature(&changed).difference(&previous), None);
    }

    #[test]
    fn alignment_requires_complete_overlapping_patches_in_the_correct_region() {
        let mut frame = blank(320, 240);
        let hive = include_bytes!("../../../native/macro/navigation-assets/hive-day.rgba");
        paint(&mut frame, hive, 22, 4, 0, 0, 1);
        paint(&mut frame, hive, 22, 4, 0, 190, 1);
        let mut budget = Budget {
            remaining: MAX_PIXEL_COMPARISONS,
            used: 0,
            exhausted: false,
        };
        assert!(alignment(&frame, false, &mut budget).is_none());
        for y in 192..208 {
            for x in 44..220 {
                let offset = ((y * frame.width + x) * 4) as usize;
                frame.pixels[offset..offset + 4].copy_from_slice(&[12, 143, 210, 255]);
            }
        }
        let evidence = alignment(&frame, false, &mut budget).unwrap();
        assert!(evidence.matching_windows >= evidence.required_windows);
        assert!(evidence.independent_patches > 0);
        assert_eq!(evidence.region.y, 180);
        assert!(alignment(&frame, true, &mut budget).is_none());
        for y in 16..32 {
            for x in 44..220 {
                let offset = ((y * frame.width + x) * 4) as usize;
                frame.pixels[offset..offset + 4].copy_from_slice(&[31, 123, 147, 255]);
            }
        }
        assert_eq!(alignment(&frame, true, &mut budget).unwrap().variant, "day");
    }

    #[test]
    fn narrow_off_grid_alignment_band_keeps_the_source_overlap_count() {
        let mut frame = blank(320, 240);
        // A single four-pixel band contains 39 overlapping windows, enough
        // for the source threshold of 32. It contains no disjoint grid patch.
        for y in 193..197 {
            for x in 37..97 {
                let offset = ((y * frame.width + x) * 4) as usize;
                frame.pixels[offset..offset + 4].copy_from_slice(&[12, 143, 210, 255]);
            }
        }
        let mut budget = Budget {
            remaining: MAX_PIXEL_COMPARISONS,
            used: 0,
            exhausted: false,
        };
        let evidence = alignment(&frame, false, &mut budget).unwrap();
        assert_eq!(evidence.required_windows, 32);
        assert_eq!(evidence.matching_windows, 32);
        assert_eq!(evidence.independent_patches, 0);
        assert!(!budget.exhausted);
    }

    #[test]
    fn coarse_alignment_corners_never_stand_in_for_complete_color_patches() {
        let mut frame = blank(320, 240);
        for row in 0..15 {
            for column in 0..14 {
                for (dx, dy) in [(0, 0), (21, 0), (0, 3), (21, 3)] {
                    let x = column * 22 + dx;
                    let y = 180 + row * 4 + dy;
                    let offset = ((y * frame.width + x) * 4) as usize;
                    frame.pixels[offset..offset + 4].copy_from_slice(&[12, 143, 210, 255]);
                }
            }
        }
        let mut budget = Budget {
            remaining: MAX_PIXEL_COMPARISONS,
            used: 0,
            exhausted: false,
        };
        assert!(alignment(&frame, false, &mut budget).is_none());
        assert!(!budget.exhausted);
    }

    #[test]
    fn world_visibility_needs_broad_world_texture_and_is_not_a_liveness_claim() {
        let mut frame = blank(320, 240);
        assert!(!detect(&frame).unwrap().world_visible);
        // A busy HUD does not establish that the world is visible.
        for y in 0..50 {
            for x in 0..320 {
                let offset = ((y * 320 + x) * 4) as usize;
                frame.pixels[offset] = if x % 2 == 0 { 0 } else { 255 };
            }
        }
        assert!(!detect(&frame).unwrap().world_visible);
        for y in 90..200 {
            for x in 0..320 {
                let value = if ((x / 8) + (y / 8)) % 2 == 0 {
                    30
                } else {
                    150
                };
                let offset = ((y * 320 + x) * 4) as usize;
                frame.pixels[offset..offset + 4].copy_from_slice(&[value, value, value, 255]);
            }
        }
        assert!(detect(&frame).unwrap().world_visible);
    }

    #[test]
    fn every_documented_scale_has_substantial_mask_support() {
        let templates = templates();
        for template in &templates[..5] {
            let mut scales = template
                .variants
                .iter()
                .map(|variant| (variant.scale * 100.0) as u32)
                .collect::<Vec<_>>();
            scales.sort_unstable();
            assert_eq!(scales, vec![75, 87, 100, 125, 150, 200]);
            for variant in &template.variants {
                assert!(variant.foreground.len() >= 32);
            }
        }
        for template in &templates[5..] {
            assert!(!template.variants.is_empty());
            for variant in &template.variants {
                assert!(variant.foreground.len() >= 32);
            }
        }
    }

    #[test]
    fn revolution_prompts_and_antialiased_macos_scaling_are_detected() {
        let mut frame = blank(800, 600);
        paint(
            &mut frame,
            include_bytes!("../../../native/macro/navigation-assets/rev-tomake.rgba"),
            26,
            18,
            340,
            24,
            1,
        );
        paint(
            &mut frame,
            include_bytes!("../../../native/macro/navigation-assets/rev-press-e.rgba"),
            10,
            8,
            310,
            28,
            1,
        );
        let observation = detect(&frame).unwrap();
        assert_eq!(
            observation.collect_pollen.map(|hit| (hit.x, hit.y)),
            Some((340, 24))
        );
        assert_eq!(
            observation.press_e.map(|hit| (hit.x, hit.y)),
            Some((310, 28))
        );

        let mut occupied = blank(800, 600);
        paint(
            &mut occupied,
            include_bytes!("../../../native/macro/navigation-assets/rev-sendtrade.rgba"),
            23,
            18,
            350,
            26,
            1,
        );
        assert!(detect(&occupied).unwrap().occupied_hive.is_some());
    }

    #[test]
    fn claim_and_occupied_evidence_stay_visible_for_ambiguity_guards() {
        let mut frame = blank(800, 600);
        paint(
            &mut frame,
            include_bytes!("../../../native/macro/navigation-assets/claimhive.rgba"),
            51,
            20,
            240,
            26,
            1,
        );
        paint(
            &mut frame,
            include_bytes!("../../../native/macro/navigation-assets/rev-sendtrade.rgba"),
            23,
            18,
            430,
            26,
            1,
        );
        let scene = detect(&frame).unwrap();
        assert!(scene.hive_claim.is_some());
        assert!(scene.occupied_hive.is_some());
        assert!(!scene.budget_exhausted);
    }

    #[test]
    fn enlarged_retina_claim_and_interaction_glyphs_remain_recognizable() {
        let mut frame = blank(800, 600);
        paint(
            &mut frame,
            include_bytes!("../../../native/macro/navigation-assets/rev-claimhive.rgba"),
            35,
            35,
            330,
            26,
            2,
        );
        paint(
            &mut frame,
            include_bytes!("../../../native/macro/navigation-assets/rev-press-e.rgba"),
            10,
            8,
            290,
            40,
            2,
        );
        let scene = detect(&frame).unwrap();
        assert!(scene.hive_claim.is_some());
        assert!(scene.press_e.is_some());
        assert!(!scene.budget_exhausted);
    }

    #[test]
    fn empty_bag_prompt_and_enabled_shift_lock_are_detected() {
        let mut frame = blank(640, 480);
        paint(
            &mut frame,
            include_bytes!("../../../native/macro/navigation-assets/collectpollen.rgba"),
            42,
            17,
            300,
            30,
            1,
        );
        paint(
            &mut frame,
            include_bytes!("../../../native/macro/navigation-assets/shiftlock.rgba"),
            25,
            25,
            12,
            432,
            1,
        );
        let observation = detect(&frame).unwrap();
        assert_eq!(
            observation.collect_pollen.map(|hit| (hit.x, hit.y)),
            Some((300, 30))
        );
        assert_eq!(observation.shift_lock, Some(true));
        let observation = detect(&blank(320, 240)).unwrap();
        assert!(observation.collect_pollen.is_none());
        assert_eq!(observation.shift_lock, None);
    }

    #[test]
    fn sky_background_single_letter_m_and_lower_press_e_do_not_false_trigger() {
        let mut frame = blank(800, 600);
        // Bright sky background behind white prompt letters must fail dark-pill contrast.
        for pixel in frame.pixels.as_chunks_mut::<4>().0 {
            pixel.copy_from_slice(&[230, 210, 185, 255]);
        }
        paint(
            &mut frame,
            include_bytes!("../../../native/macro/navigation-assets/makehoney.rgba"),
            25,
            14,
            360,
            24,
            1,
        );
        assert!(detect(&frame).unwrap().make_honey.is_none());

        // A stray single-letter M (rev-makehoney) on dark HUD must never claim make_honey.
        let mut hud = blank(800, 600);
        paint(
            &mut hud,
            include_bytes!("../../../native/macro/navigation-assets/rev-makehoney.rgba"),
            27,
            36,
            360,
            20,
            1,
        );
        // rev-makehoney should not match as make_honey at half scale either.
        for y in 0..18 {
            for x in 0..14 {
                let raw =
                    include_bytes!("../../../native/macro/navigation-assets/rev-makehoney.rgba");
                let offset = (((y * 2) * 27 + (x * 2)) * 4) as usize;
                if raw[offset + 3] >= 128 {
                    let dst = (((20 + y) * 800 + 360 + x) * 4) as usize;
                    hud.pixels[dst..dst + 4].copy_from_slice(&[
                        raw[offset + 2],
                        raw[offset + 1],
                        raw[offset],
                        255,
                    ]);
                }
            }
        }
        assert!(detect(&hud).unwrap().make_honey.is_none());

        // rev-press-e placed below the top banner region must not trigger press_e.
        let mut lower = blank(800, 600);
        paint(
            &mut lower,
            include_bytes!("../../../native/macro/navigation-assets/rev-press-e.rgba"),
            10,
            8,
            360,
            155,
            1,
        );
        assert!(detect(&lower).unwrap().press_e.is_none());
    }
}
