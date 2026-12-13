//! Read actual navigation actions, not the generic E keycap. Only the known
//! English labels in the centered top HUD are used; text never leaves the host.

use super::{CapturedFrame, Detection, ImageRegion, SceneObservation};
use objc2::{AnyThread, rc::autoreleasepool};
use objc2_core_foundation::CFData;
use objc2_core_graphics::{
    CGBitmapInfo, CGColorRenderingIntent, CGColorSpace, CGDataProvider, CGImage, CGImageAlphaInfo,
};
use objc2_foundation::{NSArray, NSDictionary, NSString};
use objc2_vision::{
    VNImageRequestHandler, VNRecognizeTextRequest, VNRequest, VNRequestTextRecognitionLevel,
};

const MAX_LINES: usize = 32;
const COLLECT_LABEL: &str = "to make honey collect pollen from flower fields";
const CANNON_LABEL: &str = "fire the red cannon";

#[derive(Clone, Copy)]
enum TextSize {
    Standard,
    Small,
}

impl TextSize {
    fn minimum_height(self) -> u32 {
        match self {
            Self::Standard => 10,
            Self::Small => 7,
        }
    }
}

struct Line {
    text: String,
    bounds: Detection,
}

pub(super) fn supplement(
    frame: &CapturedFrame,
    hud: ImageRegion,
    mut scene: SceneObservation,
) -> SceneObservation {
    if scene.budget_exhausted {
        return scene;
    }
    // The source masks include fragments like "Cl" and "To". They can
    // match different actions even on a genuine blue interaction button.
    // Only the complete labels below can authorize a claim or confirm ownership.
    scene.hive_glyph_hint = [
        scene.hive_claim.take(),
        scene.make_honey.take(),
        scene.collect_pollen.take(),
    ]
    .iter()
    .any(Option::is_some);
    let occupied_glyph = scene.occupied_hive.take();
    if let Some(lines) = read_lines(frame, hud, TextSize::Standard, normalize) {
        apply_labels(frame, &lines, &mut scene);
    }
    if scene.hive_claim.is_none()
        && scene.make_honey.is_none()
        && scene.collect_pollen.is_none()
        && scene.occupied_hive.is_none()
        && let Some(lines) = read_lines(frame, hud, TextSize::Small, normalize)
    {
        apply_labels(frame, &lines, &mut scene);
    }
    scene.occupied_hive = scene.occupied_hive.or(occupied_glyph);
    scene
}

pub(super) struct CannonCue {
    x: u32,
    y: u32,
    half: u32,
}

pub(super) fn cannon_cue(frame: &CapturedFrame, hud: ImageRegion) -> Option<CannonCue> {
    let center = hud.x + hud.width / 2;
    // The white keycap sits immediately to the left of the centered blue bar.
    // Sample a bounded range of keycap sizes, not one exact font, resolution,
    // or screenshot. Another interaction can match this shape: it only brakes.
    for y in (hud.y..hud.y + hud.height).step_by(2) {
        if !is_blue(frame, center, y) && !is_blue(frame, center + hud.width / 64, y) {
            continue;
        }
        for half in 6..=(hud.width / 14).min(48) {
            if y < hud.y + half || y + half >= hud.y + hud.height {
                continue;
            }
            let pad = half * 2 / 3;
            for distance in [10, 9, 11, 8, 12] {
                let key_x = center - distance * half / 2;
                let white = |x, y| {
                    let [b, g, r, _] = bgra(frame, x, y);
                    let lo = b.min(g).min(r);
                    lo >= 180 && b.max(g).max(r) - lo <= 45
                };
                if ![y - pad, y + pad].into_iter().all(|row| {
                    white(key_x - pad, row)
                        && white(key_x + pad, row)
                        && [key_x + 2 * half, center, center + 3 * half]
                            .into_iter()
                            .all(|x| is_blue(frame, x, row))
                }) {
                    continue;
                }
                if [key_x - half / 4, key_x].into_iter().any(|x| {
                    [y - half / 3, y, y + half / 3].into_iter().any(|row| {
                        let [b, g, r, _] = bgra(frame, x, row);
                        b.max(g).max(r) < 170
                    })
                }) {
                    return Some(CannonCue { x: key_x, y, half });
                }
            }
        }
    }
    None
}

pub(super) fn red_cannon(
    frame: &CapturedFrame,
    hud: ImageRegion,
    cue: Option<CannonCue>,
) -> Option<Detection> {
    // A dense blue action banner always has blue between/around the letters.
    // Don't ask Vision to read unrelated scenery on every blank sweep frame.
    if !(hud.y..hud.y + hud.height).step_by(4).any(|y| {
        (hud.x..hud.x + hud.width)
            .step_by(4)
            .any(|x| is_blue(frame, x, y))
    }) {
        return None;
    }
    [TextSize::Standard, TextSize::Small]
        .into_iter()
        .find_map(|size| red_cannon_banner(frame, &read_lines(frame, hud, size, cannon_text)?))
        .or_else(|| small_cannon_banner(frame, hud, cue?))
}

fn cannon_text(text: &str) -> String {
    let text = text.trim().to_ascii_lowercase();
    text.strip_prefix("[e]")
        .unwrap_or(&text)
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn red_cannon_banner(frame: &CapturedFrame, lines: &[Line]) -> Option<Detection> {
    // The label can be read separately from the [E] keycap, or together.
    // A locked, different or generic interaction is not a launch prompt.
    lines.iter().enumerate().find_map(|(index, line)| {
        let hit = line.bounds;
        (line.text == CANNON_LABEL
            && blue_banner(frame, hit)
            && continuous_banner(frame, hit)
            && !lines.iter().enumerate().any(|(i, extra)| {
                i != index
                    && blue_banner(frame, extra.bounds)
                    && (same_banner(frame, hit, extra.bounds)
                        || same_banner(frame, extra.bounds, hit)
                        || (hit.y.abs_diff(extra.bounds.y) < hit.height / 2
                            && hit.x <= extra.bounds.x + extra.bounds.width + hit.height
                            && extra.bounds.x <= hit.x + hit.width + hit.height))
            }))
        .then_some(hit)
    })
}

fn small_cannon_banner(
    frame: &CapturedFrame,
    hud: ImageRegion,
    cue: CannonCue,
) -> Option<Detection> {
    // Isolate the whole blue strip to the right of the keycap. Sky or other
    // blue behind the HUD may broaden this crop; don't cut it short to fit.
    let center = hud.x + hud.width / 2;
    let pad = cue.half * 2 / 3;
    let rows = [cue.y - pad, cue.y + pad];
    let blue_column = |x| rows.into_iter().any(|y| is_blue(frame, x, y));
    let left = (cue.x + pad + 1..center).find(|&x| blue_column(x))?;
    let right = (center..hud.x + hud.width).rfind(|&x| blue_column(x))?;
    let width = right + 1 - left;
    if !(56..=240).contains(&width) || right + 1 == hud.x + hud.width {
        return None;
    }
    let on_panel = |y| {
        [left + width / 8, center, right - width / 8]
            .into_iter()
            .filter(|&x| is_blue(frame, x, y))
            .count()
            >= 2
    };
    let top = (hud.y..rows[0]).rfind(|&y| !on_panel(y))? + 1;
    let bottom = (rows[1] + 1..hud.y + hud.height).find(|&y| !on_panel(y))?;
    if !(12..=48).contains(&(bottom - top)) {
        return None;
    }
    let region = ImageRegion {
        x: left.saturating_sub(2).max(hud.x),
        y: top.saturating_sub(2).max(hud.y),
        width: 0,
        height: 0,
    };
    let region = ImageRegion {
        width: (right + 3).min(hud.x + hud.width) - region.x,
        height: (bottom + 2).min(hud.y + hud.height) - region.y,
        ..region
    };
    // Red has the most separation between the blue fill and the white ink.
    // Preserve intermediate edges, invert to dark text, and magnify once.
    let bg = [left + width / 8, center, right - width / 8]
        .into_iter()
        .flat_map(|x| rows.map(|y| (x, y)))
        .filter(|&(x, y)| is_blue(frame, x, y))
        .map(|(x, y)| bgra(frame, x, y)[2])
        .min()?;
    let mut ink = Vec::with_capacity((region.width * region.height) as usize);
    for y in region.y..region.y + region.height {
        for x in region.x..region.x + region.width {
            ink.push(
                if (top..bottom).contains(&y) && (left..=right).contains(&x) {
                    bgra(frame, x, y)[2].saturating_sub(bg)
                } else {
                    0
                },
            );
        }
    }
    if ink.iter().copied().max()? < 60 {
        return None;
    }
    let (mut w, mut h) = (region.width as usize, region.height as usize);
    if bottom - top >= 32 && w % 2 == 0 && h % 2 == 0 {
        // A scaled capture can contain the same tiny text in doubled pixels.
        // Average the pairs before magnifying so those blocks don't dominate.
        ink = ink
            .chunks_exact(w * 2)
            .flat_map(|rows| {
                let (upper, lower) = rows.split_at(w);
                upper
                    .as_chunks::<2>()
                    .0
                    .iter()
                    .zip(lower.as_chunks::<2>().0.iter())
                    .map(|(a, b)| {
                        ((u16::from(a[0]) + u16::from(a[1]) + u16::from(b[0]) + u16::from(b[1]))
                            / 4) as u8
                    })
            })
            .collect();
        w /= 2;
        h /= 2;
    }
    let pixels = enlarge_tiny_text(&ink, w, h);
    let lines = read_gray(region, &pixels, w * 5, h * 5, 6, cannon_text)?;
    (lines.len() == 1).then_some(())?;
    red_cannon_banner(frame, &lines)
}

fn enlarge_tiny_text(ink: &[u8], width: usize, height: usize) -> Vec<u8> {
    // Separable 5x bicubic interpolation (a = -0.75), fixed weights for
    // the five subpixels. The final pass inverts the ink to black on white.
    const WEIGHTS: [[i32; 4]; 5] = [
        [-72, 460, 720, -108],
        [-24, 200, 920, -96],
        [0, 1000, 0, 0],
        [-96, 920, 200, -24],
        [-108, 720, 460, -72],
    ];
    let taps = |index: usize, limit: usize| {
        let weights = WEIGHTS[index % 5];
        let start = (index as isize - 2).div_euclid(5) - 1;
        weights.into_iter().enumerate().map(move |(i, weight)| {
            (
                (start + i as isize).clamp(0, limit as isize - 1) as usize,
                weight,
            )
        })
    };
    let mut horizontal = Vec::with_capacity(5 * width * height);
    for row in ink.chunks_exact(width) {
        for x in 0..5 * width {
            horizontal.push(
                taps(x, width)
                    .map(|(at, k)| k * i32::from(row[at]))
                    .sum::<i32>(),
            );
        }
    }
    let mut pixels = Vec::with_capacity(25 * width * height);
    for y in 0..5 * height {
        let rows = taps(y, height);
        for x in 0..5 * width {
            let value = rows
                .clone()
                .map(|(at, k)| k * horizontal[at * 5 * width + x])
                .sum::<i32>();
            pixels.push(255 - ((value + 500_000) / 1_000_000).clamp(0, 255) as u8);
        }
    }
    pixels
}

fn white_text_crop(frame: &CapturedFrame, hud: ImageRegion, size: TextSize) -> Vec<u8> {
    // Small antialiased glyphs blend into the background. Keep their edges
    // rather than discarding everything except the nearly white cores.
    let (threshold, saturation, gain) = match size {
        TextSize::Standard => (162, 58, 4),
        TextSize::Small => (80, 160, 2),
    };
    let row_bytes = hud.width as usize * 4;
    let mut pixels = Vec::with_capacity(hud.width as usize * hud.height as usize);
    for y in hud.y..hud.y + hud.height {
        let start = (y as usize * frame.width as usize + hud.x as usize) * 4;
        let row = &frame.pixels[start..start + row_bytes];
        pixels.extend(row.as_chunks::<4>().0.iter().map(|&[b, g, r, _]| {
            let low = b.min(g).min(r);
            let high = b.max(g).max(r);
            if high - low < saturation {
                low.saturating_sub(threshold).saturating_mul(gain)
            } else {
                0
            }
        }));
    }
    pixels
}

fn enlarge_text(pixels: &[u8], width: usize, height: usize) -> Vec<u8> {
    // One 2x bilinear pass at most: the source crop is capped at 800x240.
    let mut enlarged = Vec::with_capacity(pixels.len() * 4);
    for y in 0..height {
        let upper = &pixels[y * width..][..width];
        let lower = &pixels[(y + 1).min(height - 1) * width..][..width];
        for (row, blend) in [(upper, upper), (upper, lower)] {
            for x in 0..width {
                let right = (x + 1).min(width - 1);
                let left_sum = u16::from(row[x]) + u16::from(blend[x]);
                let right_sum = u16::from(row[right]) + u16::from(blend[right]);
                enlarged.push((left_sum / 2) as u8);
                enlarged.push(((left_sum + right_sum) / 4) as u8);
            }
        }
    }
    enlarged
}

fn read_lines(
    frame: &CapturedFrame,
    hud: ImageRegion,
    size: TextSize,
    normalize_text: fn(&str) -> String,
) -> Option<Vec<Line>> {
    let minimum_height = size.minimum_height();
    if hud.width < 64 || hud.height < 2 * minimum_height {
        return None;
    }
    // Separate bright, near-neutral letters from the colored scene. Keep the
    // original capture for the independent blue-banner check below.
    let width = hud.width as usize;
    let height = hud.height as usize;
    let pixels = white_text_crop(frame, hud, size);
    let (pixels, width, height) = match size {
        TextSize::Standard => (pixels, width, height),
        TextSize::Small => (enlarge_text(&pixels, width, height), width * 2, height * 2),
    };
    read_gray(hud, &pixels, width, height, minimum_height, normalize_text)
}

fn read_gray(
    hud: ImageRegion,
    pixels: &[u8],
    width: usize,
    height: usize,
    minimum_height: u32,
    normalize_text: fn(&str) -> String,
) -> Option<Vec<Line>> {
    autoreleasepool(|_| {
        let provider = CGDataProvider::with_cf_data(Some(&CFData::from_bytes(pixels)))?;
        let color = CGColorSpace::new_device_gray()?;
        // SAFETY: The provider owns a copy of the complete top-down grayscale
        // crop with one byte per pixel. No decode table is supplied.
        let image = unsafe {
            CGImage::new(
                width,
                height,
                8,
                8,
                width,
                Some(&color),
                CGBitmapInfo::from_bits_retain(CGImageAlphaInfo::None.0),
                Some(&provider),
                std::ptr::null(),
                false,
                CGColorRenderingIntent::RenderingIntentDefault,
            )?
        };
        let request = VNRecognizeTextRequest::new();
        request.setRecognitionLevel(VNRequestTextRecognitionLevel::Fast);
        request.setRecognitionLanguages(&NSArray::<NSString>::from_slice(&[&NSString::from_str(
            "en-US",
        )]));
        request.setUsesLanguageCorrection(true);
        request.setMinimumTextHeight(minimum_height as f32 / hud.height as f32);
        // SAFETY: The options dictionary is empty and the CGImage stays alive
        // and immutable throughout this synchronous request.
        let handler = unsafe {
            VNImageRequestHandler::initWithCGImage_options(
                VNImageRequestHandler::alloc(),
                &image,
                &NSDictionary::new(),
            )
        };
        handler
            .performRequests_error(&NSArray::<VNRequest>::from_slice(&[&request]))
            .ok()?;
        let results = request.results()?;
        if results.count() > MAX_LINES {
            return None;
        }
        let mut lines = Vec::new();
        for index in 0..results.count() {
            let item = results.objectAtIndex(index);
            let Some(candidate) = item.topCandidates(1).firstObject() else {
                continue;
            };
            let confidence = candidate.confidence();
            // Fast returns 0.5 even on clean lines on some macOS versions.
            // The exact label, geometry and banner are the real checks.
            if !(0.50..=1.0).contains(&confidence) {
                continue;
            }
            // SAFETY: A Vision-owned observation returned by the completed request.
            let rect = unsafe { item.boundingBox() };
            // Normalized coordinates map to the original top-down crop even
            // if the image supplied to Vision was enlarged.
            let left = (rect.origin.x * f64::from(hud.width)).floor() as u32;
            let right = ((rect.origin.x + rect.size.width) * f64::from(hud.width)).ceil() as u32;
            let top =
                ((1.0 - rect.origin.y - rect.size.height) * f64::from(hud.height)).floor() as u32;
            let bottom = ((1.0 - rect.origin.y) * f64::from(hud.height)).ceil() as u32;
            if right > hud.width
                || bottom > hud.height
                || bottom.saturating_sub(top) < minimum_height
                || right <= left
                || (left + (right - left) / 2).abs_diff(hud.width / 2) > hud.width / 4
            {
                continue;
            }
            let text = candidate.string().to_string();
            if text.len() <= 96 {
                lines.push(Line {
                    text: normalize_text(&text),
                    bounds: Detection {
                        x: hud.x + left,
                        y: hud.y + top,
                        width: right - left,
                        height: bottom - top,
                        scale: 1.0,
                        confidence,
                    },
                });
            }
        }
        Some(lines)
    })
}

fn normalize(text: &str) -> String {
    // Vision sometimes adds an accent to small e's in the English labels.
    let mut text = text.trim().replace(['é', 'è', 'É', 'È'], "e");
    text.make_ascii_lowercase();
    let label = text
        .strip_prefix("[e]")
        .or_else(|| text.strip_prefix("e]"))
        .or_else(|| text.strip_prefix("e "))
        .unwrap_or(&text);
    label
        .trim_end_matches([' ', '•'])
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn bgra(frame: &CapturedFrame, x: u32, y: u32) -> [u8; 4] {
    frame.pixels.as_chunks::<4>().0[(y * frame.width + x) as usize]
}

fn is_blue(frame: &CapturedFrame, x: u32, y: u32) -> bool {
    let [b, g, r, _] = bgra(frame, x, y);
    b >= 110 && b.saturating_sub(r) >= 30 && b.saturating_sub(g) >= 12 && g.saturating_sub(r) >= 8
}

fn blue_banner(frame: &CapturedFrame, hit: Detection) -> bool {
    // White lettering covers part of the box. Look for the blue button behind
    // both halves, allowing sRGB variation and the semi-transparent backdrop.
    // This keeps a chat/tutorial line with the same words from becoming a hit.
    let mid = hit.x + hit.width / 2;
    [hit.x..mid, mid..hit.x + hit.width]
        .into_iter()
        .all(|cols| {
            let mut blue = 0;
            let mut samples = 0;
            for y in (hit.y..hit.y + hit.height).step_by(2) {
                for x in cols.clone().step_by(2) {
                    blue += u32::from(is_blue(frame, x, y));
                    samples += 1;
                }
            }
            samples > 0 && blue * 3 >= samples
        })
}

fn continuous_banner(frame: &CapturedFrame, hit: Detection) -> bool {
    // Vision can join two rendered lines into one observation. The mean
    // blue coverage alone would miss a non-blue stripe separating panels.
    let samples = hit.width.div_ceil(2) as usize;
    let mut gap = 0;
    for y in hit.y..hit.y + hit.height {
        let blue = (hit.x..hit.x + hit.width)
            .step_by(2)
            .filter(|&x| is_blue(frame, x, y))
            .count();
        if blue * 8 < samples {
            gap += 1;
            if gap > 2 {
                return false;
            }
        } else {
            gap = 0;
        }
    }
    true
}

fn collect_words(line: &str) -> String {
    // OCR can render the comma as a period, or leave it on its own when the
    // label wraps. Do not change the normalization of Claim Hive or Make Honey.
    line.split_whitespace()
        .map(|word| word.trim_matches([',', '.']))
        .filter(|word| !word.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

fn take_collect_words<'a>(remaining: &'a str, words: &str) -> Option<&'a str> {
    if words.is_empty() {
        return None;
    }
    let tail = remaining.strip_prefix(words)?;
    if tail.is_empty() {
        Some(tail)
    } else {
        tail.strip_prefix(' ')
    }
}

fn same_banner(frame: &CapturedFrame, upper: Detection, lower: Detection) -> bool {
    let upper_end = upper.y + upper.height;
    let left = upper.x.max(lower.x);
    let right = (upper.x + upper.width).min(lower.x + lower.width);
    let tolerance = upper.height.max(lower.height);
    if lower.y <= upper.y
        || lower.y + lower.height / 3 < upper_end
        || lower.y > upper_end + tolerance
        || (upper.x + upper.width / 2).abs_diff(lower.x + lower.width / 2) > tolerance
        || left >= right
    {
        return false;
    }
    // Also require blue in the space between lines; matching parts in two
    // separate panels or over the world must not corroborate each other.
    lower.y <= upper_end
        || blue_banner(
            frame,
            Detection {
                x: left,
                y: upper_end,
                width: right - left,
                height: lower.y - upper_end,
                ..upper
            },
        )
}

fn collect_banner_tail(
    frame: &CapturedFrame,
    fragments: &[(String, Detection)],
    previous: Detection,
    remaining: &str,
    lines_left: u8,
) -> Option<Detection> {
    if remaining.is_empty() {
        return Some(previous);
    }
    if lines_left == 0 {
        return None;
    }
    fragments.iter().find_map(|(words, hit)| {
        let rest = take_collect_words(remaining, words)?;
        if !same_banner(frame, previous, *hit) || !blue_banner(frame, *hit) {
            return None;
        }
        let tail = collect_banner_tail(frame, fragments, *hit, rest, lines_left - 1)?;
        let x = previous.x.min(tail.x);
        Some(Detection {
            x,
            width: (previous.x + previous.width).max(tail.x + tail.width) - x,
            height: tail.y + tail.height - previous.y,
            confidence: previous.confidence.min(tail.confidence),
            ..previous
        })
    })
}

fn collect_banner(frame: &CapturedFrame, lines: &[Line]) -> Option<Detection> {
    let fragments: Vec<_> = lines
        .iter()
        .map(|line| (collect_words(&line.text), line.bounds))
        .collect();
    fragments.iter().find_map(|(words, hit)| {
        let rest = take_collect_words(COLLECT_LABEL, words)?;
        blue_banner(frame, *hit).then_some(())?;
        // Vision may return one line or wrap at different word boundaries.
        // Every word must still be present on one contiguous blue banner.
        collect_banner_tail(frame, &fragments, *hit, rest, 2)
            .filter(|&panel| continuous_banner(frame, panel))
    })
}

fn apply_labels(frame: &CapturedFrame, lines: &[Line], scene: &mut SceneObservation) {
    let collect = collect_banner(frame, lines);
    scene.collect_pollen = scene.collect_pollen.or(collect);
    for line in lines {
        // Occupied banners can use a different color (or no E keycap). They
        // never allow interaction, and still veto an independently found claim.
        let hit = line.bounds;
        match line.text.as_str() {
            "claim hive" if blue_banner(frame, hit) => {
                scene.hive_claim.get_or_insert(hit);
            }
            "make honey"
                if blue_banner(frame, hit)
                    && collect.is_none_or(|panel| {
                        hit.x < panel.x
                            || hit.y < panel.y
                            || hit.x + hit.width > panel.x + panel.width
                            || hit.y + hit.height > panel.y + panel.height
                    }) =>
            {
                scene.make_honey.get_or_insert(hit);
            }
            "send trade"
            | "send trade request"
            | "trade locked"
            | "trading locked"
            | "trade disabled"
            | "trading disabled"
            | "trade requests disabled"
            | "trading is locked"
            | "trading is disabled" => {
                scene.occupied_hive.get_or_insert(hit);
            }
            _ => {}
        }
    }
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;

    const BLUE: [u8; 4] = [207, 121, 44, 255];
    const GRAY: [u8; 4] = [90, 90, 90, 255];

    fn frame(pixel: [u8; 4]) -> CapturedFrame {
        CapturedFrame {
            width: 320,
            height: 180,
            window_id: 1,
            timestamp_ns: 2,
            pixels: pixel.repeat(320 * 180),
        }
    }

    fn label(text: &str, x: u32, y: u32) -> Line {
        Line {
            text: normalize(text),
            bounds: Detection {
                x,
                y,
                width: 130,
                height: 17,
                scale: 1.0,
                confidence: 0.5,
            },
        }
    }

    fn classify(frame: &CapturedFrame, lines: &[Line]) -> SceneObservation {
        let mut scene = super::super::detect(frame, false).unwrap();
        apply_labels(frame, lines, &mut scene);
        scene
    }

    #[test]
    fn crop_keeps_bright_text_not_the_banner() {
        let mut frame = frame(BLUE);
        let hud = ImageRegion {
            x: 9,
            y: 7,
            width: 2,
            height: 2,
        };
        let set = |frame: &mut CapturedFrame, x, y, color: [u8; 4]| {
            let start = ((y * frame.width + x) * 4) as usize;
            frame.pixels[start..start + 4].copy_from_slice(&color);
        };
        set(&mut frame, 10, 7, [249, 255, 247, 0]);
        set(&mut frame, 9, 8, [180, 180, 180, 255]);
        set(&mut frame, 10, 8, [250, 205, 175, 255]);
        assert_eq!(
            white_text_crop(&frame, hud, TextSize::Standard),
            [0, 255, 72, 0]
        );
        assert_eq!(
            white_text_crop(&frame, hud, TextSize::Small),
            [0, 255, 200, 190]
        );
    }

    #[test]
    fn small_text_enlargement_blends_edges() {
        assert_eq!(
            enlarge_text(&[0, 100, 150, 250], 2, 2),
            [
                0, 50, 100, 100, 75, 125, 175, 175, 150, 200, 250, 250, 150, 200, 250, 250
            ]
        );
    }

    #[test]
    fn a_tiny_antialiased_claim_banner_is_read_from_pixels() {
        // Four-bit white coverage for a synthetic, downsampled Claim Hive
        // button. This exercises Vision, not just classification of strings.
        let glyph = [
            "0000022001510000000014000000000000000021000110140000000000000000",
            "0005eeec02f3000000005f1000000000000000d7000bb03f3000000000000000",
            "004f712502f200000000020000000000000000e8010bb0020000000000000000",
            "00ea000002f2018cb403c90386ca38c8000000e7000ab0ca088002b205cc7000",
            "02f4000002f305d59f20af03fb6ef97f800000dc787ea08f05f108e07f76f900",
            "03f3000002f200045f605e03f105e009c00000debbbfa02f10e60e50f7117f00",
            "02f4000002f303eecf606f03f206e009c00000e7000bb04f208b3e03fbbbba10",
            "00db000002f20da00e605e03f206e009c00000e8010bb03f101cc701f4000000",
            "004fb46d30fa0cc37f706f03f206e009c00000e8000bc04f1009f0009f64b300",
            "0003ced7105d31ce97a04c03c105b007a00000b60009903c1003700008dda100",
        ];
        let mut frame = CapturedFrame {
            width: 384,
            height: 240,
            window_id: 1,
            timestamp_ns: 2,
            pixels: GRAY.repeat(384 * 240),
        };
        for y in 16..32 {
            for x in 165..237 {
                frame.pixels[(y * 384 + x) * 4..][..4].copy_from_slice(&BLUE);
            }
        }
        for (y, row) in glyph.iter().enumerate() {
            for (x, coverage) in row.chars().enumerate() {
                let alpha = coverage.to_digit(16).unwrap() as u16;
                let offset = ((y + 19) * 384 + x + 169) * 4;
                frame.pixels[offset..][..4].copy_from_slice(&BLUE.map(|bg| {
                    let bg = u16::from(bg);
                    (bg + (235u16.saturating_sub(bg) * alpha / 15)) as u8
                }));
            }
        }
        let scene = super::super::detect_hive_hud(&frame).unwrap();
        assert!(scene.hive_claim.is_some());
        assert!(scene.occupied_hive.is_none());
    }

    pub(crate) fn synthetic_cannon_frame(timestamp_ns: u64, scale: u32) -> CapturedFrame {
        // Four-bit coverage from independently rendered Source Sans Pro text,
        // reduced to eight pixels high. This is not a gameplay capture.
        let glyph = [
            "333318e100000000000000007b0000000000002332000000000009900000351000000000000000000000000000000",
            "efff64910000000000002d10af000000000000bfefa1000000000cd0000affe300000000000000000000000000000",
            "fa221370565903a91001afa39e694005a70000cd26f504a810189cd0007f626127a70074792074793006a60074793",
            "fb3309f09fea2eacc002dfc48fcef05f9e8000cd05f43f9da0bfbfc000dc00006c9f80efcfb0efcfc09fbf80dfcfd",
            "efff08f08f308f79f2006f20af06f2ce6ce000bfefb0ae6bf3f80cd000eb0100048eb0eb0cd0dc0be1f90af0dc0af",
            "fa2208f08f109f9981007f20af06f2ce987000cd6f60be9973f70cd000ce00008f7db0ea0bd0db0ad2f809f1db0af",
            "fa0008f08f105f7450005f829f06f18f553000cd0bf16f6540ed7fd0005fb7d3cd5fc0fb0ce0ec0be0ce6fb0ec0af",
            "c80007c07c1007ef90001bf57c05c209fe6000ab03d608fe804edaa00006dfb24ecaa0c90ab0ba09c02bfb20ba08c",
        ];
        let (width, height) = (852 * scale, 480 * scale);
        let mut pixels = GRAY.repeat((width * height) as usize);
        let mut paint = |x, y, pixel: [u8; 4]| {
            for row in y * scale..(y + 1) * scale {
                for col in x * scale..(x + 1) * scale {
                    let dst = ((row * width + col) * 4) as usize;
                    pixels[dst..][..4].copy_from_slice(&pixel);
                }
            }
        };
        for y in 35..=55 {
            for x in 353..=373 {
                let ink = (359..366).contains(&x)
                    && (39..50).contains(&y)
                    && (x <= 360 || matches!(y, 39 | 44 | 49));
                paint(x, y, if ink { GRAY } else { [238, 238, 238, 255] });
            }
            for x in 374..=477 {
                paint(x, y, BLUE);
            }
        }
        for (y, row) in glyph.iter().enumerate() {
            for (x, coverage) in row.chars().enumerate() {
                let alpha = coverage.to_digit(16).unwrap() as u16;
                paint(
                    x as u32 + 378,
                    y as u32 + 40,
                    BLUE.map(|bg| bg + (248u16.saturating_sub(u16::from(bg)) * alpha / 15) as u8),
                );
            }
        }
        CapturedFrame {
            width,
            height,
            window_id: 7,
            timestamp_ns,
            pixels,
        }
    }

    #[test]
    fn the_small_full_label_is_read_with_a_separate_e_keycap() {
        let frame = synthetic_cannon_frame(1, 1);
        let hud = super::super::prompt_region(&frame);
        let cue = cannon_cue(&frame, hud).expect("separate E keycap and blue banner");
        assert!(small_cannon_banner(&frame, hud, cue).is_some());
        for scale in [1, 2] {
            let frame = synthetic_cannon_frame(1, scale);
            let motion = super::super::detect_cannon_motion(&frame).unwrap();
            assert!(motion.cannon_brake);
            assert!(motion.cannon.is_none());
            assert!(
                super::super::detect_cannon_hud(&frame)
                    .unwrap()
                    .cannon
                    .is_some(),
                "scale {scale}"
            );
        }
    }

    #[test]
    fn a_generic_cap_and_blue_bar_can_only_brake() {
        let mut frame = synthetic_cannon_frame(1, 1);
        let stride = frame.width as usize * 4;
        for fill in [BLUE, GRAY] {
            for y in 35..=55 {
                for pixel in frame.pixels[y * stride + 374 * 4..y * stride + 478 * 4]
                    .as_chunks_mut::<4>()
                    .0
                {
                    *pixel = fill;
                }
            }
            let scene = super::super::detect_cannon_hud(&frame).unwrap();
            assert_eq!(scene.cannon_brake, fill == BLUE);
            assert!(scene.cannon.is_none());
        }
    }

    #[test]
    fn only_the_full_red_cannon_label_on_one_blue_banner_matches() {
        let action = |text| Line {
            text: cannon_text(text),
            ..label(text, 90, 40)
        };
        let red = action("Fire the Red Cannon");
        let mut blue = frame(BLUE);
        assert_eq!(
            red_cannon_banner(&blue, std::slice::from_ref(&red)),
            Some(red.bounds)
        );
        assert!(red_cannon_banner(&frame(GRAY), std::slice::from_ref(&red)).is_none());
        for other in [
            "[E]",
            "Claim Hive",
            "Fire the Yellow Cannon",
            "Fire the Blue Cannon",
            "Red Cannon",
            "Red Cannon Requires 25 Bee Types",
            "Fire the Red Cannon (locked)",
            "Fire the Red Cannons",
            "Cannon",
        ] {
            assert!(
                red_cannon_banner(&blue, &[action(other)]).is_none(),
                "{other}"
            );
        }
        assert!(
            red_cannon_banner(
                &blue,
                &[action("[E] Fire the Red Cannon"), label("Locked", 90, 60)]
            )
            .is_none()
        );
        assert!(
            red_cannon_banner(&blue, &[action("Fire the"), label("Red Cannon", 150, 40)]).is_none()
        );
        for pixel in blue.pixels[45 * 320 * 4..49 * 320 * 4]
            .as_chunks_mut::<4>()
            .0
        {
            *pixel = GRAY;
        }
        assert!(red_cannon_banner(&blue, &[red]).is_none());
    }

    #[test]
    fn a_partial_hive_mask_cannot_authorize_input() {
        let blue = frame(BLUE);
        let mut scene = super::super::detect(&blue, false).unwrap();
        let partial = Some(label("Cl", 90, 40).bounds);
        scene.hive_claim = partial;
        scene.make_honey = partial;
        let checked = supplement(&blue, super::super::prompt_region(&blue), scene);
        assert!(checked.hive_glyph_hint);
        assert!(checked.hive_claim.is_none() && checked.make_honey.is_none());
    }

    #[test]
    fn exact_claim_needs_a_blue_banner_but_not_a_generic_e_match() {
        let mut blue = frame(BLUE);
        let claim = label("[E]  Claim Hive", 90, 40);
        let scene = classify(&blue, std::slice::from_ref(&claim));
        assert_eq!(scene.hive_claim, Some(claim.bounds));
        assert!(scene.press_e.is_none());
        for other in ["E", "Open Shop", "To Claim Hive", "Claim Hive Now"] {
            let scene = classify(&blue, &[label(other, 90, 40)]);
            assert!(scene.hive_claim.is_none(), "{other}");
        }
        // Blue on only one side of the words is not a banner match.
        for row in blue.pixels.as_chunks_mut::<{ 320 * 4 }>().0 {
            for pixel in row[155 * 4..].as_chunks_mut::<4>().0 {
                *pixel = GRAY;
            }
        }
        assert!(classify(&blue, &[claim]).hive_claim.is_none());
    }

    #[test]
    fn collect_banner_requires_both_lines_at_the_same_location() {
        let blue = frame(BLUE);
        for (x, y, expected) in [(92, 65, true), (92, 95, false), (125, 65, false)] {
            let scene = classify(
                &blue,
                &[
                    label("To Make Honey Collèct", 90, 40),
                    label("Pollèn From Flower Fields", x, y),
                ],
            );
            assert_eq!(scene.collect_pollen.is_some(), expected, "{x}, {y}");
            assert!(scene.hive_claim.is_none() && scene.make_honey.is_none());
        }
    }

    #[test]
    fn collect_banner_accepts_other_wraps_without_creating_a_make_honey_prompt() {
        let blue = frame(BLUE);
        for text in [
            vec!["To Make Honey, Collect Pollen", "From Flower Fields."],
            vec!["To Make Honey.", "Collect Pollen From", "Flower Fields"],
            vec!["To", "Make Honey", "Collect Pollen From Flower Fields"],
        ] {
            // Vision need not return the lines in reading order.
            let lines: Vec<_> = text
                .into_iter()
                .enumerate()
                .rev()
                .map(|(i, text)| label(text, 90, 40 + 22 * i as u32))
                .collect();
            let scene = classify(&blue, &lines);
            assert!(scene.collect_pollen.is_some());
            assert!(scene.make_honey.is_none());
            assert!(scene.hive_claim.is_none());
        }
    }

    #[test]
    fn collect_words_on_separate_banners_or_incomplete_do_not_confirm_ownership() {
        let lines = [
            label("To Make Honey, Collect Pollen", 90, 40),
            label("From Flower Fields", 90, 65),
        ];
        let mut blue = frame(BLUE);
        assert!(classify(&blue, &lines[..1]).collect_pollen.is_none());
        for pixel in blue.pixels[57 * 320 * 4..65 * 320 * 4]
            .as_chunks_mut::<4>()
            .0
        {
            *pixel = GRAY;
        }
        assert!(classify(&blue, &lines).collect_pollen.is_none());
        let mut joined = label(COLLECT_LABEL, 90, 40);
        joined.bounds.height = 42;
        assert!(classify(&blue, &[joined]).collect_pollen.is_none());
    }

    #[test]
    fn recognized_trade_preserves_conflicting_pixel_evidence() {
        let gray = frame(GRAY);
        let mut scene = super::super::detect(&gray, false).unwrap();
        let pixel_claim = label("Claim Hive", 90, 40).bounds;
        scene.hive_claim = Some(pixel_claim);
        let occupied = label("Send Trade Request •", 90, 40);
        let trade_hit = occupied.bounds;
        apply_labels(&gray, &[occupied], &mut scene);
        assert_eq!(scene.hive_claim, Some(pixel_claim));
        assert_eq!(scene.occupied_hive, Some(trade_hit));
        assert!(scene.make_honey.is_none() && scene.collect_pollen.is_none());
    }
}
