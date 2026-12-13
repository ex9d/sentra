use crate::error::{AppError, Result};
use serde_json::Value;
use std::collections::{HashMap, HashSet};

fn index(accounts: &[Value]) -> Result<HashMap<&str, &Value>> {
    if accounts.len() > 5000 {
        return Err(AppError::InvalidInput(
            "At most 5,000 accounts are supported".into(),
        ));
    }
    let mut result = HashMap::new();
    for account in accounts {
        let identifier = account
            .get("id")
            .and_then(Value::as_str)
            .filter(|value| !value.is_empty())
            .ok_or_else(|| AppError::InvalidInput("Each account needs a unique ID".into()))?;
        if !account.is_object() || result.insert(identifier, account).is_some() {
            return Err(AppError::InvalidInput("Account IDs must be unique".into()));
        }
    }
    Ok(result)
}

fn conflict() -> AppError {
    AppError::Conflict("These accounts changed during this operation. Refresh the account list and try again; no changes were overwritten.".into())
}

pub fn merge(current: &[Value], expected: &[Value], proposed: &[Value]) -> Result<Vec<Value>> {
    let current_index = index(current)?;
    let expected_index = index(expected)?;
    let proposed_index = index(proposed)?;
    let mut result = current.to_vec();
    let mut removed = HashSet::new();
    for (identifier, previous) in &expected_index {
        if !proposed_index.contains_key(identifier) {
            if current_index
                .get(identifier)
                .is_some_and(|actual| actual != previous)
            {
                return Err(conflict());
            }
            removed.insert(*identifier);
        }
    }
    result.retain(|account| !removed.contains(account["id"].as_str().unwrap()));
    for account in proposed {
        let identifier = account["id"].as_str().unwrap();
        let Some(previous) = expected_index.get(identifier) else {
            if current_index.contains_key(identifier) {
                return Err(conflict());
            }
            result.push(account.clone());
            continue;
        };
        let fields: HashSet<_> = previous
            .as_object()
            .unwrap()
            .keys()
            .chain(account.as_object().unwrap().keys())
            .collect();
        let changed: Vec<_> = fields
            .into_iter()
            .filter(|field| previous.get(*field) != account.get(*field))
            .collect();
        if changed.is_empty() {
            continue;
        }
        let actual = result
            .iter_mut()
            .find(|entry| entry["id"] == identifier)
            .ok_or_else(conflict)?;
        for field in changed {
            if actual.get(field) != previous.get(field) && actual.get(field) != account.get(field) {
                return Err(conflict());
            }
            if let Some(value) = account.get(field) {
                actual[field] = value.clone();
            } else {
                actual.as_object_mut().unwrap().remove(field);
            }
        }
    }
    // Only reorder if the proposal actually moved surviving accounts.
    // An add or delete based on an older list must keep the current order.
    let previous_order = expected
        .iter()
        .map(|account| account["id"].as_str().unwrap())
        .filter(|id| proposed_index.contains_key(id) && current_index.contains_key(id));
    let proposed_order: Vec<_> = proposed
        .iter()
        .map(|account| account["id"].as_str().unwrap())
        .collect();
    if previous_order.ne(proposed_order
        .iter()
        .copied()
        .filter(|id| expected_index.contains_key(id) && current_index.contains_key(id)))
    {
        let positions: HashMap<_, _> = proposed_order
            .into_iter()
            .enumerate()
            .map(|(position, identifier)| (identifier, position))
            .collect();
        result.sort_by_key(|account| {
            positions
                .get(account["id"].as_str().unwrap())
                .copied()
                .unwrap_or(usize::MAX)
        });
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn independent_changes_and_concurrent_additions_survive() {
        let expected = vec![json!({"id":"one","notes":"old","status":"offline"})];
        let current = vec![
            json!({"id":"one","notes":"old","status":"playing"}),
            json!({"id":"two"}),
        ];
        let proposed = vec![json!({"id":"one","notes":"new","status":"offline"})];
        let merged = merge(&current, &expected, &proposed).unwrap();
        assert_eq!(merged[0]["notes"], "new");
        assert_eq!(merged[0]["status"], "playing");
        assert_eq!(merged[1]["id"], "two");
    }

    #[test]
    fn conflicting_edits_and_deletes_do_not_overwrite() {
        let expected = vec![json!({"id":"one","notes":"old"})];
        let current = vec![json!({"id":"one","notes":"other"})];
        assert!(merge(&current, &expected, &[json!({"id":"one","notes":"new"})]).is_err());
        assert!(merge(&current, &expected, &[]).is_err());
        assert!(merge(&[], &expected, &[json!({"id":"one","notes":"new"})]).is_err());
    }

    #[test]
    fn a_concurrently_removed_optional_field_is_a_real_change() {
        let expected = vec![json!({"id":"one","group":"old"})];
        let current = vec![json!({"id":"one"})];
        assert!(matches!(
            merge(&current, &expected, &[json!({"id":"one","group":"new"})]),
            Err(AppError::Conflict(_))
        ));
        assert!(matches!(
            merge(&current, &expected, &[]),
            Err(AppError::Conflict(_))
        ));
        assert_eq!(merge(&current, &expected, &current).unwrap(), current);
    }

    #[test]
    fn membership_changes_do_not_undo_an_independent_reorder() {
        let first = json!({"id":"one"});
        let second = json!({"id":"two"});
        let third = json!({"id":"three"});
        let added = json!({"id":"four"});
        let expected = [first.clone(), second.clone(), third.clone()];
        let current = [third.clone(), second.clone(), first.clone()];
        assert_eq!(
            merge(&current, &expected, &[first.clone(), second.clone()]).unwrap(),
            [second.clone(), first.clone()],
        );
        assert_eq!(
            merge(
                &current,
                &expected,
                &[first.clone(), second.clone(), third.clone(), added.clone()]
            )
            .unwrap(),
            [third, second, first, added],
        );
    }

    #[test]
    fn an_explicit_reorder_survives_independent_membership_changes() {
        let expected = [
            json!({"id":"one"}),
            json!({"id":"two"}),
            json!({"id":"three"}),
        ];
        let added = json!({"id":"four"});
        let current = [expected[0].clone(), expected[2].clone(), added.clone()];
        let proposed = [
            expected[2].clone(),
            expected[1].clone(),
            expected[0].clone(),
        ];
        assert_eq!(
            merge(&current, &expected, &proposed).unwrap(),
            [expected[2].clone(), expected[0].clone(), added],
        );
    }

    #[test]
    fn duplicate_ids_are_rejected_and_same_edits_are_idempotent() {
        let accounts = vec![json!({"id":"one","notes":"new"})];
        let expected = vec![json!({"id":"one","notes":"old"})];
        assert_eq!(merge(&accounts, &expected, &accounts).unwrap(), accounts);
        assert!(merge(&[], &[], &[json!({"id":"one"}), json!({"id":"one"})]).is_err());
    }
}
