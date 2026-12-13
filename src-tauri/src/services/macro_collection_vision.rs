//! Pure, bounded recognition of the source's generic E interaction glyph.
//!
//! The pinned Natro Clock/Honey/Treat routines use this glyph, then submit E
//! for 100 ms and wait 500 ms. Neither a glyph nor completed playback proves
//! destination identity or receipt of a reward: any recorded cooldown is an
//! interaction-attempt interval. The caller must enforce exact-window frame
//! freshness, two observations, route completion and post-input alive evidence.
//! No capture, input, window access or permission APIs occur in this module.

use super::macro_navigation_vision::{CapturedFrame, Detection, FrameId, VisionError};

pub const MAX_COMPARISONS: u64 = 8_000_000;
const WIDTH: u32 = 11;
const HEIGHT: u32 = 9;
const SOURCE: &[u8] =
    include_bytes!("../../../native/macro/navigation-assets/collection-e-button.rgba");
const REV_E_WIDTH: u32 = 10;
const REV_E_HEIGHT: u32 = 8;
const REV_E_SOURCE: &[u8] =
    include_bytes!("../../../native/macro/navigation-assets/rev-press-e.rgba");
const TOLERANCE: u8 = 24;
const REV_E_TOLERANCE: u8 = 12;

#[derive(Clone, Debug)]
pub struct InteractionObservation {
    pub frame_id: FrameId,
    pub prompt: Option<Detection>,
    /// Unknown rather than absent when the bounded search was incomplete.
    pub budget_exhausted: bool,
    pub comparisons: u64,
}

pub fn detect(frame: &CapturedFrame) -> Result<InteractionObservation, VisionError> {
    detect_with_budget(frame, MAX_COMPARISONS)
}

pub fn detect_with_budget(
    frame: &CapturedFrame,
    requested_budget: u64,
) -> Result<InteractionObservation, VisionError> {
    if frame.width == 0 || frame.height == 0 || frame.width > 8192 || frame.height > 8192 {
        return Err(VisionError::InvalidDimensions);
    }
    if frame.pixels.len() != frame.width as usize * frame.height as usize * 4 {
        return Err(VisionError::InvalidPixelBuffer);
    }
    let mut observation = InteractionObservation {
        frame_id: FrameId {
            window_id: frame.window_id,
            timestamp_ns: frame.timestamp_ns,
            width: frame.width,
            height: frame.height,
        },
        prompt: None,
        budget_exhausted: false,
        comparisons: 0,
    };
    // Keep the search finite on high-resolution windows. This independent
    // portability adaptation is narrower than source ImageSearch's top half.
    let roi_width = frame.width.min(800);
    let roi_height = frame.height.min((frame.height / 3).clamp(160, 300));
    let left = (frame.width - roi_width) / 2;
    let limit = requested_budget.min(MAX_COMPARISONS);
    for (src_w, src_h, src_bytes, tolerance, max_roi_h) in [
        (WIDTH, HEIGHT, SOURCE, TOLERANCE, roi_height),
        (
            REV_E_WIDTH,
            REV_E_HEIGHT,
            REV_E_SOURCE,
            REV_E_TOLERANCE,
            frame.height.min(140),
        ),
    ] {
        let mut quarters_list: Vec<u32> = vec![8, 6, 10, 12, 16];
        if src_w == WIDTH {
            quarters_list.insert(1, 7);
        }
        for eighths in quarters_list {
            let width = (src_w * eighths + 4) / 8;
            let height = (src_h * eighths + 4) / 8;
            if width > roi_width || height > max_roi_h {
                continue;
            }
            let mut points = Vec::with_capacity((width * height) as usize);
            for y in 0..height {
                for x in 0..width {
                    let offset = ((y * src_h / height * src_w + x * src_w / width) * 4) as usize;
                    points.push((
                        x,
                        y,
                        [
                            src_bytes[offset + 2],
                            src_bytes[offset + 1],
                            src_bytes[offset],
                        ],
                    ));
                }
            }
            // Verify both source colors before the full shape. A uniform bright
            // or dark rectangle cannot exhaust the budget by passing one color.
            let first = points[0];
            let second = points
                .iter()
                .find(|point| point.2 != first.2)
                .copied()
                .expect("the bundled E glyph has two colors at every supported scale");
            points.retain(|point| *point != first && *point != second);
            points.insert(0, second);
            points.insert(0, first);
            for y in 0..=max_roi_h - height {
                for x in left..=left + roi_width - width {
                    let mut matched = true;
                    let mut error = 0u64;
                    for (dx, dy, expected) in &points {
                        if observation.comparisons >= limit {
                            observation.budget_exhausted = true;
                            return Ok(observation);
                        }
                        observation.comparisons += 1;
                        let offset = (((y + dy) * frame.width + x + dx) * 4) as usize;
                        let actual = &frame.pixels[offset..offset + 3];
                        if actual
                            .iter()
                            .zip(expected)
                            .any(|(actual, expected)| actual.abs_diff(*expected) > tolerance)
                        {
                            matched = false;
                            break;
                        }
                        error += actual
                            .iter()
                            .zip(expected)
                            .map(|(actual, expected)| u64::from(actual.abs_diff(*expected)))
                            .sum::<u64>();
                    }
                    if matched {
                        observation.prompt = Some(Detection {
                            x,
                            y,
                            width,
                            height,
                            scale: eighths as f32 / 8.0,
                            confidence: 1.0 - error as f32 / (points.len() as f32 * 3.0 * 255.0),
                        });
                        return Ok(observation);
                    }
                }
            }
        }
    }
    Ok(observation)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn blank(width: u32, height: u32, shade: u8) -> CapturedFrame {
        let mut pixels = vec![shade; (width * height * 4) as usize];
        for pixel in pixels.as_chunks_mut::<4>().0 {
            pixel[3] = 255;
        }
        CapturedFrame {
            width,
            height,
            window_id: 17,
            timestamp_ns: 19,
            pixels,
        }
    }
    fn stamp(frame: &mut CapturedFrame, x: u32, y: u32, quarters: u32) {
        let width = (WIDTH * quarters + 2) / 4;
        let height = (HEIGHT * quarters + 2) / 4;
        for dy in 0..height {
            for dx in 0..width {
                let source = ((dy * HEIGHT / height * WIDTH + dx * WIDTH / width) * 4) as usize;
                let offset = (((y + dy) * frame.width + x + dx) * 4) as usize;
                frame.pixels[offset..offset + 4].copy_from_slice(&[
                    SOURCE[source + 2],
                    SOURCE[source + 1],
                    SOURCE[source],
                    SOURCE[source + 3],
                ]);
            }
        }
    }

    #[test]
    fn complete_two_color_glyph_matches_each_scale_with_frame_identity() {
        for quarters in [3, 4, 5, 6, 8] {
            let mut frame = blank(1000, 700, 20);
            stamp(&mut frame, 480, 40, quarters);
            let observed = detect(&frame).unwrap();
            let detection = observed.prompt.unwrap();
            // These deliberately tiny source glyphs can contain a smaller
            // supported glyph at a shifted origin. The matching shape must
            // remain wholly inside the stamped interaction, not assert a
            // uniquely measured UI scale from this partial sample.
            assert!(detection.x >= 480 && detection.y >= 40);
            assert!(detection.x + detection.width <= 480 + (WIDTH * quarters + 2) / 4);
            assert!(detection.y + detection.height <= 40 + (HEIGHT * quarters + 2) / 4);
            assert_eq!(observed.frame_id.window_id, 17);
            assert_eq!(observed.frame_id.timestamp_ns, 19);
            assert!(!observed.budget_exhausted);
        }
    }
    #[test]
    fn four_k_uniform_areas_do_not_match_or_exhaust_and_edges_are_ignored() {
        for shade in [0, 144, 238, 255] {
            let frame = blank(3840, 2160, shade);
            let observed = detect(&frame).unwrap();
            assert!(observed.prompt.is_none());
            assert!(!observed.budget_exhausted);
            assert!(observed.comparisons <= MAX_COMPARISONS);
        }
        let mut frame = blank(1000, 700, 0);
        stamp(&mut frame, 5, 30, 4);
        assert!(detect(&frame).unwrap().prompt.is_none());
    }
    #[test]
    fn partial_shape_and_exhaustion_cannot_authorize_an_interaction() {
        let mut frame = blank(400, 300, 0);
        stamp(&mut frame, 190, 40, 4);
        let offset = ((40 + 4) * frame.width + 190 + 5) as usize * 4;
        frame.pixels[offset..offset + 3].fill(0);
        assert!(detect(&frame).unwrap().prompt.is_none());
        let observed = detect_with_budget(&frame, 1).unwrap();
        assert!(observed.budget_exhausted);
        assert!(observed.prompt.is_none());
        assert_eq!(observed.comparisons, 1);
    }
    #[test]
    fn malformed_buffers_fail_instead_of_accessing_pixels() {
        let mut frame = blank(30, 30, 0);
        frame.pixels.pop();
        assert_eq!(detect(&frame).unwrap_err(), VisionError::InvalidPixelBuffer);
        frame.width = 0;
        assert_eq!(detect(&frame).unwrap_err(), VisionError::InvalidDimensions);
    }
}
