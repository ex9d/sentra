//! Run-local cooldowns for individual Gather cards. The clock only advances
//! through authored Gather time that native playback actually reached.
use crate::services::macro_bss::{BssProfile, HotbarConsumable};
use std::collections::HashMap;

pub(in crate::services) const MAX_RULES: usize = 8;
pub(in crate::services) const TAP_MS: u32 = 80;

#[repr(C)]
#[derive(Clone, Copy, Default)]
pub(super) struct GatherProgress {
    pub elapsed_ms: u32,
    // Zero means no submission. Otherwise this is the authored end of the
    // last tap whose key-down the native backend successfully submitted.
    pub after_tap_ms: [u32; MAX_RULES],
}

#[derive(Clone, PartialEq, Eq, Hash)]
struct RuleKey {
    card: Option<String>,
    field: String,
    id: String,
    slot: u32,
    interval_ms: u32,
}

#[derive(Default)]
pub(super) struct Clock {
    remaining_ms: HashMap<RuleKey, u32>,
}

/// Immutable rule-to-report mapping for exactly one native batch.
pub(super) struct Visit {
    keys: Vec<RuleKey>,
    pub(super) remaining_ms: Vec<u32>,
}

fn rule_keys<'a>(
    card: Option<&'a str>,
    field: &'a str,
    rules: &'a [HotbarConsumable],
) -> impl Iterator<Item = RuleKey> + 'a {
    rules
        .iter()
        .filter(|rule| rule.enabled)
        .map(move |rule| RuleKey {
            card: card.map(str::to_owned),
            field: field.to_owned(),
            id: rule.id.clone(),
            slot: rule.slot,
            interval_ms: rule.interval_seconds * 1000,
        })
}

pub(super) fn has_rules(profile: &BssProfile) -> bool {
    let enabled = |rules: &[HotbarConsumable]| rules.iter().any(|rule| rule.enabled);
    if profile.field_rotation.is_empty() {
        enabled(&profile.consumables)
    } else {
        profile
            .field_rotation
            .iter()
            .any(|card| enabled(&card.consumables))
    }
}

impl Clock {
    pub(super) fn visit(&self, card: Option<&str>, profile: &BssProfile) -> Option<Visit> {
        let keys: Vec<_> = rule_keys(card, &profile.field, &profile.consumables).collect();
        let remaining_ms = keys
            .iter()
            .map(|key| {
                self.remaining_ms
                    .get(key)
                    .copied()
                    .unwrap_or(key.interval_ms)
            })
            .collect();
        (!keys.is_empty()).then_some(Visit { keys, remaining_ms })
    }

    pub(super) fn credit(&mut self, visit: Visit, progress: GatherProgress) {
        for (index, (key, remaining_ms)) in
            visit.keys.into_iter().zip(visit.remaining_ms).enumerate()
        {
            let submitted_at = progress.after_tap_ms[index];
            let due_at = if submitted_at == 0 {
                remaining_ms
            } else {
                submitted_at.saturating_add(key.interval_ms)
            };
            self.remaining_ms
                .insert(key, due_at.saturating_sub(progress.elapsed_ms));
        }
    }

    pub(super) fn retain_configured(&mut self, profile: &BssProfile) {
        if self.remaining_ms.is_empty() {
            return;
        }
        let keys: std::collections::HashSet<_> = if profile.field_rotation.is_empty() {
            rule_keys(None, &profile.field, &profile.consumables).collect()
        } else {
            profile
                .field_rotation
                .iter()
                .flat_map(|card| rule_keys(Some(&card.id), &card.field, &card.consumables))
                .collect()
        };
        self.remaining_ms.retain(|key, _| keys.contains(key));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::macro_bss::GatherField;

    fn field_profile() -> BssProfile {
        BssProfile {
            consumables: vec![
                HotbarConsumable {
                    id: "a".into(),
                    slot: 3,
                    interval_seconds: 300,
                    enabled: true,
                },
                HotbarConsumable {
                    id: "b".into(),
                    slot: 5,
                    interval_seconds: 240,
                    enabled: true,
                },
            ],
            ..BssProfile::default()
        }
    }

    #[test]
    fn receipt_mapping_survives_reordering_but_does_not_cross_cards() {
        let mut clock = Clock::default();
        let mut profile = field_profile();
        let visit = clock.visit(Some("first"), &profile).unwrap();
        clock.credit(
            visit,
            GatherProgress {
                elapsed_ms: 120_000,
                after_tap_ms: [100_000, 0, 0, 0, 0, 0, 0, 0],
            },
        );
        let other_card = clock.visit(Some("second"), &profile).unwrap();
        assert_eq!(other_card.remaining_ms, [300_000, 240_000]);
        clock.credit(
            other_card,
            GatherProgress {
                elapsed_ms: 30_000,
                ..GatherProgress::default()
            },
        );
        let mut cards = vec![GatherField::from_profile(&profile, "second".into())];
        profile.consumables.swap(0, 1);
        cards.push(GatherField::from_profile(&profile, "first".into()));
        profile.field_rotation = cards;
        clock.retain_configured(&profile);
        assert_eq!(
            clock.visit(Some("first"), &profile).unwrap().remaining_ms,
            [120_000, 280_000]
        );
        let other = &profile.field_rotation[0];
        assert_eq!(
            clock
                .visit(Some("second"), &other.profile(&profile))
                .unwrap()
                .remaining_ms,
            [270_000, 210_000]
        );
    }

    #[test]
    fn changed_and_reenabled_rules_start_with_a_fresh_interval() {
        for edit in 0..5 {
            let mut clock = Clock::default();
            let original = field_profile();
            let visit = clock.visit(None, &original).unwrap();
            clock.credit(
                visit,
                GatherProgress {
                    elapsed_ms: 180_000,
                    ..GatherProgress::default()
                },
            );
            let mut edited = original.clone();
            match edit {
                0 => edited.consumables[0].enabled = false,
                1 => {
                    edited.consumables.remove(0);
                }
                2 => edited.consumables[0].slot = 7,
                3 => edited.consumables[0].interval_seconds = 600,
                _ => edited.field = "Clover".into(),
            }
            clock.retain_configured(&edited);
            let restored = clock.visit(None, &original).unwrap();
            assert_eq!(
                restored.remaining_ms,
                [300_000, if edit == 4 { 240_000 } else { 60_000 }]
            );
        }
    }
}
