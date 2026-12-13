//! Conservative native-scale temporary movement-buff observations.
//!
//! Source geometry and samples: Natro lib/Walk.ahk and lib/Roblox.ahk at the
//! commit recorded in navigation-assets/manifest.json. This matcher is an
//! independent bounded Rust implementation; no Gdip search code is copied.
//! No capture, input, window manipulation, or permission checks occur here.
//!
//! An unreadable top-pollen HUD anchor, ambiguous digits, or an exhausted budget
//! is unknown. A visible header does not prove that the buff strip is unobscured:
//! persistent partial occlusion can look like absent buffs, even after the six
//! distinct matching observations required by BuffTracker. Only native-scale
//! layouts are supported. These tiny source samples have not been tested in live
//! play.

use super::macro_navigation_vision::{CapturedFrame, VisionError};

const MAX_COMPARISONS: u32 = 2_000_000;
const STABLE_FRAMES: u8 = 6;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct MovementBuffs {
    pub haste_stacks: u8,
    pub haste_plus: bool,
    pub oil: bool,
    pub smoothie: bool,
    pub coconut_haste: bool,
    pub bear: bool,
}

impl MovementBuffs {
    /// `unbuffed` is the user's measured in-game stat, including permanent
    /// equipment/passive bonuses. They must not be multiplied a second time.
    pub fn effective_speed(self, unbuffed: f64) -> Option<f64> {
        if !unbuffed.is_finite() || unbuffed <= 0.0 || self.haste_stacks > 10 {
            return None;
        }
        let speed = (unbuffed
            + if self.coconut_haste { 10.0 } else { 0.0 }
            + if self.bear { 4.0 } else { 0.0 })
            * (1.0 + self.haste_stacks as f64 * 0.1)
            * if self.haste_plus { 2.0 } else { 1.0 }
            * if self.oil { 1.2 } else { 1.0 }
            * if self.smoothie { 1.25 } else { 1.0 };
        (speed.is_finite() && speed > 0.0).then_some(speed)
    }
}

#[derive(Default)]
pub struct BuffTracker {
    pending: Option<MovementBuffs>,
    streak: u8,
    previous: Option<(u64, u64, u32, u32)>,
}

impl BuffTracker {
    pub fn new() -> Self {
        Self::default()
    }

    /// The caller still enforces frame age against its monotonic clock. This
    /// tracker rejects repeated/backward timestamps and gaps over two seconds.
    /// Unknown or changed evidence immediately revokes the prior confirmation.
    pub fn observe(&mut self, frame: &CapturedFrame) -> Result<Option<MovementBuffs>, VisionError> {
        let observation = detect(frame);
        if observation.is_err() {
            *self = Self::default();
            return observation;
        }
        let identity = (
            frame.window_id,
            frame.timestamp_ns,
            frame.width,
            frame.height,
        );
        let continuous = self.previous.is_some_and(|previous| {
            previous.0 == identity.0
                && previous.2 == identity.2
                && previous.3 == identity.3
                && identity.1 > previous.1
                && identity.1 - previous.1 <= 2_000_000_000
        });
        self.previous = Some(identity);
        if !continuous {
            self.pending = None;
            self.streak = 0;
        }
        Ok(self.accept(observation?))
    }

    fn accept(&mut self, observation: Option<MovementBuffs>) -> Option<MovementBuffs> {
        match observation {
            Some(buffs) if self.pending == Some(buffs) => {
                self.streak = self.streak.saturating_add(1)
            }
            Some(buffs) => {
                self.pending = Some(buffs);
                self.streak = 1;
            }
            None => {
                self.pending = None;
                self.streak = 0;
            }
        }
        (self.streak >= STABLE_FRAMES)
            .then_some(self.pending)
            .flatten()
    }
}

#[derive(Clone, Copy)]
struct Image {
    width: u32,
    height: u32,
    rgba: &'static [u8],
}

const fn image(width: u32, height: u32, rgba: &'static [u8]) -> Image {
    Image {
        width,
        height,
        rgba,
    }
}
const POLLEN: Image = image(
    41,
    10,
    include_bytes!("../../../native/macro/navigation-assets/toppollen.rgba"),
);
const HASTE: Image = image(
    10,
    1,
    include_bytes!("../../../native/macro/navigation-assets/buff-pBMHaste.rgba"),
);
const MELODY: Image = image(
    3,
    2,
    include_bytes!("../../../native/macro/navigation-assets/buff-pBMMelody.rgba"),
);
const PLUS: Image = image(
    20,
    1,
    include_bytes!("../../../native/macro/navigation-assets/buff-pBMHastePlus.rgba"),
);
const OIL: Image = image(
    20,
    1,
    include_bytes!("../../../native/macro/navigation-assets/buff-pBMOil.rgba"),
);
const SMOOTHIE: Image = image(
    24,
    1,
    include_bytes!("../../../native/macro/navigation-assets/buff-pBMSmoothie.rgba"),
);
const BEARS: [Image; 7] = [
    image(
        12,
        1,
        include_bytes!("../../../native/macro/navigation-assets/buff-pBMBearBrown.rgba"),
    ),
    image(
        14,
        1,
        include_bytes!("../../../native/macro/navigation-assets/buff-pBMBearBlack.rgba"),
    ),
    image(
        16,
        1,
        include_bytes!("../../../native/macro/navigation-assets/buff-pBMBearPanda.rgba"),
    ),
    image(
        14,
        1,
        include_bytes!("../../../native/macro/navigation-assets/buff-pBMBearPolar.rgba"),
    ),
    image(
        14,
        1,
        include_bytes!("../../../native/macro/navigation-assets/buff-pBMBearGummy.rgba"),
    ),
    image(
        14,
        1,
        include_bytes!("../../../native/macro/navigation-assets/buff-pBMBearScience.rgba"),
    ),
    image(
        16,
        1,
        include_bytes!("../../../native/macro/navigation-assets/buff-pBMBearMother.rgba"),
    ),
];
const DIGITS: [Image; 10] = [
    image(
        8,
        10,
        include_bytes!("../../../native/macro/navigation-assets/buff-digit-0.rgba"),
    ),
    image(
        2,
        12,
        include_bytes!("../../../native/macro/navigation-assets/buff-digit-1.rgba"),
    ),
    image(
        4,
        11,
        include_bytes!("../../../native/macro/navigation-assets/buff-digit-2.rgba"),
    ),
    image(
        4,
        10,
        include_bytes!("../../../native/macro/navigation-assets/buff-digit-3.rgba"),
    ),
    image(
        4,
        6,
        include_bytes!("../../../native/macro/navigation-assets/buff-digit-4.rgba"),
    ),
    image(
        4,
        11,
        include_bytes!("../../../native/macro/navigation-assets/buff-digit-5.rgba"),
    ),
    image(
        4,
        9,
        include_bytes!("../../../native/macro/navigation-assets/buff-digit-6.rgba"),
    ),
    image(
        4,
        12,
        include_bytes!("../../../native/macro/navigation-assets/buff-digit-7.rgba"),
    ),
    image(
        4,
        10,
        include_bytes!("../../../native/macro/navigation-assets/buff-digit-8.rgba"),
    ),
    image(
        4,
        10,
        include_bytes!("../../../native/macro/navigation-assets/buff-digit-9.rgba"),
    ),
];

struct Budget {
    remaining: u32,
    exhausted: bool,
}

impl Budget {
    fn take(&mut self) -> bool {
        if self.remaining == 0 {
            self.exhausted = true;
            false
        } else {
            self.remaining -= 1;
            true
        }
    }
}

/// Single-frame evidence only. Use BuffTracker before changing walk timing.
pub fn detect(frame: &CapturedFrame) -> Result<Option<MovementBuffs>, VisionError> {
    if frame.width == 0 || frame.height == 0 || frame.width > 8192 || frame.height > 8192 {
        return Err(VisionError::InvalidDimensions);
    }
    if frame.pixels.len() != frame.width as usize * frame.height as usize * 4 {
        return Err(VisionError::InvalidPixelBuffer);
    }
    if frame.window_id == 0 || frame.timestamp_ns == 0 || frame.width < 320 || frame.height < 120 {
        return Ok(None);
    }
    let mut budget = Budget {
        remaining: MAX_COMPARISONS,
        exhausted: false,
    };
    // Natro GetYOffset searches center-right 60x100; anchorY = offsetY+14.
    let Some((_, anchor_y)) = header(frame, &mut budget) else {
        return Ok(None);
    };
    let strip_y = anchor_y + 34;
    if strip_y + 30 > frame.height {
        return Ok(None);
    }
    let mut cursor_x = 0;
    let mut haste_icons = Vec::new();
    for _ in 0..3 {
        let Some((x, y)) = find(
            frame,
            HASTE,
            cursor_x,
            strip_y + 14,
            frame.width,
            strip_y + 30,
            0,
            true,
            &mut budget,
        ) else {
            break;
        };
        let local_y = y - strip_y;
        let melody_end = (x + (2 * local_y).saturating_sub(24).max(16)).min(frame.width);
        if find(
            frame,
            MELODY,
            x + 2,
            strip_y,
            melody_end,
            y,
            12,
            false,
            &mut budget,
        )
        .is_none()
        {
            haste_icons.push((x, local_y));
        }
        cursor_x = x + (2 * local_y).saturating_sub(14).max(10);
    }
    if haste_icons.len() > 2 || budget.exhausted {
        return Ok(None);
    }
    let haste_stacks = if let Some((x, y)) = haste_icons.first().copied() {
        let start_x = (x + 2 * y).saturating_sub(44);
        let end_x = (x + 2 * y).saturating_sub(14).min(frame.width);
        let top = strip_y + y.saturating_sub(18);
        let bottom = strip_y + y.saturating_sub(1);
        let mut candidates = Vec::new();
        for digit in (1..=9).rev() {
            if find(
                frame,
                DIGITS[digit],
                start_x,
                top,
                end_x,
                bottom,
                0,
                false,
                &mut budget,
            )
            .is_some()
            {
                candidates.push(digit as u8);
            }
        }
        match candidates.as_slice() {
            [] => 1,   // source: an icon without a multiplier represents 1x
            [1] => 10, // source: the 1 in the 10x label
            [digit] => *digit,
            _ => return Ok(None), // sparse source masks cannot settle this glyph
        }
    } else {
        0
    };
    let haste_plus = find(
        frame,
        PLUS,
        0,
        strip_y + 25,
        frame.width,
        strip_y + 27,
        0,
        false,
        &mut budget,
    )
    .is_some();
    let oil = find(
        frame,
        OIL,
        0,
        strip_y + 25,
        frame.width,
        strip_y + 27,
        4,
        false,
        &mut budget,
    )
    .is_some();
    let smoothie = find(
        frame,
        SMOOTHIE,
        0,
        strip_y + 25,
        frame.width,
        strip_y + 27,
        4,
        false,
        &mut budget,
    )
    .is_some();
    let bear = BEARS.iter().copied().any(|bear| {
        find(
            frame,
            bear,
            0,
            strip_y + 25,
            frame.width,
            strip_y + 27,
            8,
            false,
            &mut budget,
        )
        .is_some()
    });
    if budget.exhausted {
        return Ok(None);
    }
    Ok(Some(MovementBuffs {
        haste_stacks,
        haste_plus,
        oil,
        smoothie,
        coconut_haste: haste_icons.len() == 2,
        bear,
    }))
}

fn header(frame: &CapturedFrame, budget: &mut Budget) -> Option<(u32, u32)> {
    let left = frame.width / 2;
    let right = (left + 60).min(frame.width);
    for y in 14..=90 {
        for x in left..=right - POLLEN.width {
            if !matches(frame, POLLEN, x, y, 12, budget) {
                if budget.exhausted {
                    return None;
                }
                continue;
            }
            // Natro explicitly excludes a uniformly dark fill. Requiring many
            // contrasting masked pixels strengthens that check against specks.
            let mut contrast = 0;
            for sy in 0..POLLEN.height {
                for sx in 0..POLLEN.width {
                    let offset = ((sy * POLLEN.width + sx) * 4) as usize;
                    if POLLEN.rgba[offset + 3] != 0 {
                        continue;
                    }
                    if !budget.take() {
                        return None;
                    }
                    let actual = (((y + sy) * frame.width + x + sx) * 4) as usize;
                    if frame.pixels[actual..actual + 3]
                        .iter()
                        .zip([23u8, 21, 18])
                        .any(|(a, b)| a.abs_diff(b) > 32)
                    {
                        contrast += 1;
                    }
                }
            }
            if contrast >= 32 {
                return Some((x, y));
            }
        }
    }
    None
}

#[allow(
    clippy::too_many_arguments,
    reason = "Explicit rectangle, tolerance, and traversal parameters preserve the source search geometry"
)]
fn find(
    frame: &CapturedFrame,
    image: Image,
    left: u32,
    top: u32,
    right: u32,
    bottom: u32,
    tolerance: u8,
    horizontal_reverse_y: bool,
    budget: &mut Budget,
) -> Option<(u32, u32)> {
    if budget.exhausted
        || left >= right
        || top >= bottom
        || right > frame.width
        || bottom > frame.height
        || image.width > right - left
        || image.height > bottom - top
    {
        return None;
    }
    if horizontal_reverse_y {
        for x in left..=right - image.width {
            for y in (top..=bottom - image.height).rev() {
                if matches(frame, image, x, y, tolerance, budget) {
                    return Some((x, y));
                }
                if budget.exhausted {
                    return None;
                }
            }
        }
    } else {
        for y in (top..=bottom - image.height).rev() {
            for x in left..=right - image.width {
                if matches(frame, image, x, y, tolerance, budget) {
                    return Some((x, y));
                }
                if budget.exhausted {
                    return None;
                }
            }
        }
    }
    None
}

fn matches(
    frame: &CapturedFrame,
    image: Image,
    x: u32,
    y: u32,
    tolerance: u8,
    budget: &mut Budget,
) -> bool {
    for sy in 0..image.height {
        for sx in 0..image.width {
            let source = ((sy * image.width + sx) * 4) as usize;
            if image.rgba[source + 3] == 0 {
                continue;
            }
            if !budget.take() {
                return false;
            }
            let actual = (((y + sy) * frame.width + x + sx) * 4) as usize;
            for channel in 0..3 {
                if frame.pixels[actual + channel].abs_diff(image.rgba[source + 2 - channel])
                    > tolerance
                {
                    return false;
                }
            }
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frame() -> CapturedFrame {
        let mut frame = CapturedFrame {
            width: 640,
            height: 480,
            window_id: 7,
            timestamp_ns: 1,
            pixels: vec![0; 640 * 480 * 4],
        };
        for pixel in frame.pixels.as_chunks_mut::<4>().0 {
            pixel.copy_from_slice(&[80, 70, 60, 255]);
        }
        frame
    }
    fn paint(frame: &mut CapturedFrame, image: Image, x: u32, y: u32) {
        for sy in 0..image.height {
            for sx in 0..image.width {
                let source = ((sy * image.width + sx) * 4) as usize;
                if image.rgba[source + 3] == 0 {
                    continue;
                }
                let actual = (((y + sy) * frame.width + x + sx) * 4) as usize;
                frame.pixels[actual..actual + 4].copy_from_slice(&[
                    image.rgba[source + 2],
                    image.rgba[source + 1],
                    image.rgba[source],
                    255,
                ]);
            }
        }
    }

    #[test]
    fn missing_ui_is_unknown_and_visible_ui_can_establish_absence() {
        let mut frame = frame();
        assert_eq!(detect(&frame).unwrap(), None);
        paint(&mut frame, POLLEN, 322, 14);
        assert_eq!(detect(&frame).unwrap(), Some(MovementBuffs::default()));
        paint(&mut frame, OIL, 150, 73);
        let buffs = detect(&frame).unwrap().unwrap();
        assert!(buffs.oil && !buffs.smoothie && !buffs.bear);
    }

    #[test]
    fn six_distinct_frames_are_required_and_unknown_revokes_confirmation() {
        let mut frame = frame();
        paint(&mut frame, POLLEN, 322, 14);
        let mut tracker = BuffTracker::new();
        for index in 1..=5 {
            frame.timestamp_ns = index * 100_000_000;
            assert_eq!(tracker.observe(&frame).unwrap(), None);
        }
        frame.timestamp_ns = 600_000_000;
        assert_eq!(
            tracker.observe(&frame).unwrap(),
            Some(MovementBuffs::default())
        );
        assert_eq!(tracker.observe(&frame).unwrap(), None); // duplicate timestamp
        let mut blank = self::frame();
        blank.timestamp_ns = 700_000_000;
        assert_eq!(tracker.observe(&blank).unwrap(), None);
        frame.timestamp_ns = 800_000_000;
        assert_eq!(tracker.observe(&frame).unwrap(), None);
    }

    #[test]
    fn speed_formula_applies_only_temporary_observed_modifiers() {
        let buffs = MovementBuffs {
            haste_stacks: 10,
            haste_plus: true,
            oil: true,
            smoothie: true,
            coconut_haste: true,
            bear: true,
        };
        assert!((buffs.effective_speed(24.0).unwrap() - 228.0).abs() < 1e-10);
        assert_eq!(MovementBuffs::default().effective_speed(24.0), Some(24.0));
        assert_eq!(buffs.effective_speed(f64::NAN), None);
        assert_eq!(
            MovementBuffs {
                haste_stacks: 11,
                ..buffs
            }
            .effective_speed(24.0),
            None
        );
    }

    #[test]
    fn source_change_and_gaps_reset_the_stable_count() {
        let mut frame = frame();
        paint(&mut frame, POLLEN, 322, 14);
        let mut tracker = BuffTracker::new();
        for index in 1..=6 {
            frame.timestamp_ns = index * 100_000_000;
            tracker.observe(&frame).unwrap();
        }
        frame.window_id = 9;
        frame.timestamp_ns += 100_000_000;
        assert_eq!(tracker.observe(&frame).unwrap(), None);
        frame.timestamp_ns += 3_000_000_000;
        assert_eq!(tracker.observe(&frame).unwrap(), None);
    }

    #[test]
    fn observed_temporary_icons_and_melody_exclusion_follow_source_geometry() {
        let mut frame = frame();
        paint(&mut frame, POLLEN, 322, 14);
        // Header y14 places the native buff strip at y48, icon line at y73.
        paint(&mut frame, HASTE, 10, 73);
        paint(&mut frame, HASTE, 80, 73);
        paint(&mut frame, PLUS, 200, 73);
        paint(&mut frame, OIL, 250, 73);
        paint(&mut frame, SMOOTHIE, 300, 73);
        paint(&mut frame, BEARS[0], 350, 73);
        let buffs = detect(&frame).unwrap().unwrap();
        assert_eq!(buffs.haste_stacks, 1);
        assert!(
            buffs.coconut_haste && buffs.haste_plus && buffs.oil && buffs.smoothie && buffs.bear
        );
        paint(&mut frame, MELODY, 12, 60);
        let buffs = detect(&frame).unwrap().unwrap();
        assert_eq!(buffs.haste_stacks, 1);
        assert!(!buffs.coconut_haste);
    }

    #[test]
    fn conflicting_sparse_stack_samples_are_unknown() {
        let mut frame = frame();
        paint(&mut frame, POLLEN, 322, 14);
        paint(&mut frame, HASTE, 10, 73);
        paint(&mut frame, DIGITS[3], 18, 56);
        paint(&mut frame, DIGITS[8], 28, 56);
        assert_eq!(detect(&frame).unwrap(), None);
    }
}
