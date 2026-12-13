use super::filesystem::{atomic_create, atomic_write, read_bounded};
use crate::error::{AppError, Result};
use quick_xml::{Reader, events::Event};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::path::Path;

const KEYS: [(&str, &str); 3] = [
    ("int", "FramerateCap"),
    ("int", "GraphicsQualityLevel"),
    ("token", "SavedQualityLevel"),
];
const EMPTY: &str = "<roblox version=\"4\"><Item class=\"UserGameSettings\" referent=\"RBX0\"><Properties></Properties></Item></roblox>";

struct Layout {
    insert_at: usize,
    fields: BTreeMap<String, std::ops::Range<usize>>,
}

fn xml_layout(text: &str) -> Result<Layout> {
    let invalid = || {
        AppError::Storage(
            "Roblox's settings file is incomplete or invalid. Close Roblox and retry.".into(),
        )
    };
    let mut reader = Reader::from_str(text);
    let mut stack = Vec::<String>::new();
    let mut settings_depth = None;
    let mut properties_depth = None;
    let mut property = None;
    let mut layout = None;
    let mut fields = BTreeMap::new();
    let mut roots = 0;
    loop {
        let start = reader.buffer_position() as usize;
        match reader.read_event().map_err(|_| invalid())? {
            Event::Start(element) => {
                let name = element.name().as_ref().to_owned();
                if stack.is_empty() {
                    roots += 1;
                    if name != "roblox" || roots != 1 {
                        return Err(invalid());
                    }
                }
                let attributes: BTreeMap<_, _> = element
                    .attributes()
                    .map(|attr| {
                        attr.map(|attr| (attr.key.as_ref().to_owned(), attr.value.into_owned()))
                    })
                    .collect::<std::result::Result<_, _>>()
                    .map_err(|_| invalid())?;
                if name == "Item"
                    && attributes
                        .get("class")
                        .is_some_and(|value| value == "UserGameSettings")
                {
                    if settings_depth.is_some() || layout.is_some() {
                        return Err(invalid());
                    }
                    settings_depth = Some(stack.len() + 1);
                }
                if name == "Properties" && settings_depth == Some(stack.len()) {
                    if layout.is_some() {
                        return Err(invalid());
                    }
                    properties_depth = Some(stack.len() + 1);
                }
                if properties_depth == Some(stack.len()) {
                    for (tag, key) in KEYS {
                        if attributes.get("name").is_some_and(|value| value == key) {
                            if name != tag || fields.contains_key(key) {
                                return Err(invalid());
                            }
                            property = Some((key.to_owned(), start, stack.len() + 1));
                        }
                    }
                }
                stack.push(name);
            }
            Event::End(element) => {
                if stack.last().map(String::as_str) != Some(element.name().as_ref()) {
                    return Err(invalid());
                }
                if property
                    .as_ref()
                    .is_some_and(|(_, _, depth)| *depth == stack.len())
                {
                    let (key, from, _) = property.take().unwrap();
                    fields.insert(key, from..reader.buffer_position() as usize);
                }
                if properties_depth == Some(stack.len()) {
                    layout = Some(Layout {
                        insert_at: start,
                        fields: std::mem::take(&mut fields),
                    });
                    properties_depth = None;
                }
                if settings_depth == Some(stack.len()) {
                    settings_depth = None;
                }
                stack.pop();
            }
            Event::Empty(element) => {
                if stack.is_empty()
                    || (element.name().as_ref() == "Properties"
                        && settings_depth == Some(stack.len()))
                {
                    return Err(invalid());
                }
                if properties_depth == Some(stack.len()) {
                    for attr in element.attributes() {
                        let attr = attr.map_err(|_| invalid())?;
                        if attr.key.as_ref() == "name" {
                            for (tag, key) in KEYS {
                                if attr.value.as_ref() == key {
                                    if element.name().as_ref() != tag || fields.contains_key(key) {
                                        return Err(invalid());
                                    }
                                    fields.insert(
                                        key.to_owned(),
                                        start..reader.buffer_position() as usize,
                                    );
                                }
                            }
                        }
                    }
                }
            }
            Event::Text(value) if stack.is_empty() && !value.as_ref().trim().is_empty() => {
                return Err(invalid());
            }
            Event::CData(_) if stack.is_empty() => return Err(invalid()),
            Event::DocType(_) => return Err(invalid()),
            Event::Eof => break,
            _ => {}
        }
    }
    if !stack.is_empty() || roots != 1 {
        return Err(invalid());
    }
    layout.ok_or_else(invalid)
}

pub fn sync(path: &Path, metadata: &Path, settings: &Value) -> Result<()> {
    let mut desired = serde_json::Map::new();
    if settings["framerateCapEnabled"].as_bool().unwrap_or(false) {
        let fps = settings["framerateCapValue"]
            .as_u64()
            .filter(|fps| (15..=1000).contains(fps))
            .ok_or_else(|| {
                AppError::InvalidInput("Frame cap must be between 15 and 360.".into())
            })?;
        // Older vaults accepted higher caps; don't block those accounts launching.
        desired.insert("FramerateCap".into(), json!(fps.min(360)));
    }
    if settings["lowEndGraphics"].as_bool().unwrap_or(false) {
        desired.insert("GraphicsQualityLevel".into(), json!(1));
        desired.insert("SavedQualityLevel".into(), json!(1));
    }
    if desired.is_empty() && !metadata.exists() {
        return Ok(());
    }
    let previous: Value = if metadata.exists() {
        serde_json::from_slice(&read_bounded(metadata, 64 * 1024)?)?
    } else {
        json!({})
    };
    if !previous.as_object().is_some_and(|records| {
        records.iter().all(|(name, record)| {
            KEYS.iter().any(|(_, key)| name == key)
                && record.is_object()
                && record["applied"].is_string()
                && (record["original"].is_null() || record["original"].is_string())
                && (record["pending"].is_null() || record["pending"].is_string())
        })
    }) {
        return Err(AppError::Storage(
            "Sentra's saved client-setting metadata is invalid.".into(),
        ));
    }
    let existed = path.exists();
    let original = if existed {
        String::from_utf8(read_bounded(path, 1024 * 1024)?)
            .map_err(|_| AppError::Storage("Roblox's settings are not valid UTF-8.".into()))?
    } else {
        EMPTY.into()
    };
    let layout = xml_layout(&original)?;
    let mut text = original.clone();
    let mut managed = serde_json::Map::new();
    let mut journal = previous.as_object().unwrap().clone();
    let mut edits = Vec::new();
    for (tag, name) in KEYS {
        let range = layout.fields.get(name).cloned();
        let current = range
            .as_ref()
            .map(|range| original[range.clone()].to_owned());
        let old = &previous[name];
        let baseline = if old.is_object()
            && (current.as_deref() == old["applied"].as_str()
                || (old.get("pending").is_some() && current.as_deref() == old["pending"].as_str()))
        {
            old["original"].as_str().map(str::to_owned)
        } else {
            current.clone()
        };
        let applied = desired
            .get(name)
            .map(|value| format!("<{tag} name=\"{name}\">{value}</{tag}>"));
        let replacement = applied.as_ref().or(baseline.as_ref());
        if range.is_some() || replacement.is_some() {
            edits.push((
                range.unwrap_or(layout.insert_at..layout.insert_at),
                replacement.cloned().unwrap_or_default(),
            ));
        }
        if let Some(applied) = applied {
            let record = json!({"original":baseline,"applied":applied});
            let mut pending = record.clone();
            // Recognize both sides if interrupted between journal and preference writes.
            pending["pending"] = json!(current);
            journal.insert(name.into(), pending);
            managed.insert(name.into(), record);
        }
    }
    edits.sort_by_key(|(range, _)| std::cmp::Reverse(range.start));
    for (range, replacement) in edits {
        text.replace_range(range, &replacement);
    }
    if text != original {
        xml_layout(&text)?;
        let backup = path.with_extension("xml.sentra-backup");
        if existed && !backup.exists() {
            atomic_create(&backup, original.as_bytes())?;
        }
        // Persist recovery information before changing Roblox's shared file.
        // Retain previous records until restoration succeeds.
        atomic_write(metadata, &serde_json::to_vec(&journal)?)?;
        if path.exists() != existed
            || (existed && read_bounded(path, 1024 * 1024)? != original.as_bytes())
        {
            return Err(AppError::Storage(
                "Roblox changed its settings during this launch. Retry after closing Roblox."
                    .into(),
            ));
        }
        if existed {
            atomic_write(path, text.as_bytes())?;
        } else {
            atomic_create(path, text.as_bytes())?;
        }
    }
    atomic_write(metadata, &serde_json::to_vec(&managed)?)
}

pub fn apply(data: &Path, settings: &Value) -> Result<()> {
    #[cfg(windows)]
    {
        let local = dirs::data_local_dir()
            .ok_or_else(|| AppError::Storage("LocalAppData is unavailable.".into()))?;
        sync(
            &local.join("Roblox/GlobalBasicSettings_13.xml"),
            &data.join("client-settings.json"),
            settings,
        )
    }
    #[cfg(not(windows))]
    {
        let _ = (data, settings);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn applies_supported_preferences_and_restores_only_unchanged_values() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.xml");
        let meta = dir.path().join("managed.json");
        let original = EMPTY.replace(
            "</Properties>",
            "<int name=\"FramerateCap\">144</int><bool name=\"Unrelated\">true</bool></Properties>",
        );
        std::fs::write(&path, &original).unwrap();
        sync(
            &path,
            &meta,
            &json!({"framerateCapEnabled":true,"framerateCapValue":30,"lowEndGraphics":true}),
        )
        .unwrap();
        let text = std::fs::read_to_string(&path).unwrap();
        assert!(text.contains("<int name=\"FramerateCap\">30</int>"));
        assert!(text.contains("<token name=\"SavedQualityLevel\">1</token>"));
        sync(&path, &meta, &json!({})).unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), original);
        sync(
            &path,
            &meta,
            &json!({"framerateCapEnabled":true,"framerateCapValue":60}),
        )
        .unwrap();
        let edited = std::fs::read_to_string(&path)
            .unwrap()
            .replace(">60<", ">120<");
        std::fs::write(&path, &edited).unwrap();
        sync(&path, &meta, &json!({})).unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), edited);
    }
    #[test]
    fn refuses_incomplete_files_and_bad_caps_without_writing() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.xml");
        let meta = dir.path().join("managed.json");
        std::fs::write(&path, "<roblox>").unwrap();
        assert!(sync(&path, &meta, &json!({"lowEndGraphics":true})).is_err());
        assert!(
            sync(
                &path,
                &meta,
                &json!({"framerateCapEnabled":true,"framerateCapValue":1001})
            )
            .is_err()
        );
        assert_eq!(std::fs::read_to_string(path).unwrap(), "<roblox>");
        assert!(!meta.exists());
    }

    #[test]
    fn unexpected_property_types_are_not_replaced_or_duplicated() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.xml");
        let meta = dir.path().join("managed.json");
        for field in [
            "<string name='FramerateCap'>144</string>",
            "<string name='FramerateCap'/>",
            "<int name='FramerateCap'>60</int><int name='FramerateCap'>144</int>",
        ] {
            let original = EMPTY.replace("</Properties>", &format!("{field}</Properties>"));
            std::fs::write(&path, &original).unwrap();
            assert!(
                sync(
                    &path,
                    &meta,
                    &json!({"framerateCapEnabled":true,"framerateCapValue":30})
                )
                .is_err()
            );
            assert_eq!(std::fs::read_to_string(&path).unwrap(), original);
            assert!(!meta.exists());
            assert!(!path.with_extension("xml.sentra-backup").exists());
        }
    }
    #[test]
    fn accepts_attribute_spacing_and_only_changes_user_game_settings() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.xml");
        let meta = dir.path().join("managed.json");
        let original = "<roblox><Item class='Other'><Properties><int name='FramerateCap'>240</int></Properties></Item><Item referent='RBX0' class = 'UserGameSettings'><Properties><int name = 'FramerateCap' >144</int></Properties></Item></roblox>";
        std::fs::write(&path, original).unwrap();
        sync(
            &path,
            &meta,
            &json!({"framerateCapEnabled":true,"framerateCapValue":60}),
        )
        .unwrap();
        assert!(
            std::fs::read_to_string(&path)
                .unwrap()
                .contains("<int name='FramerateCap'>240</int>")
        );
        sync(&path, &meta, &json!({})).unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), original);
    }
    #[test]
    fn metadata_failure_never_changes_roblox_preferences() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.xml");
        let meta = dir.path().join("bad");
        std::fs::write(&path, EMPTY).unwrap();
        std::fs::create_dir(&meta).unwrap();
        assert!(sync(&path, &meta, &json!({"lowEndGraphics":true})).is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), EMPTY);
    }

    #[test]
    fn interrupted_preference_changes_keep_the_original_for_restoration() {
        for changed in [false, true] {
            let dir = tempfile::tempdir().unwrap();
            let path = dir.path().join("settings.xml");
            let meta = dir.path().join("managed.json");
            let field = |fps| format!("<int name=\"FramerateCap\">{fps}</int>");
            let original = EMPTY.replace("</Properties>", &format!("{}</Properties>", field(144)));
            let current = original.replace(&field(144), &field(if changed { 30 } else { 60 }));
            std::fs::write(&path, current).unwrap();
            std::fs::write(&meta, serde_json::to_vec(&json!({"FramerateCap":{"original":field(144),"applied":field(30),"pending":field(60)}})).unwrap()).unwrap();
            sync(&path, &meta, &json!({})).unwrap();
            assert_eq!(std::fs::read_to_string(&path).unwrap(), original);
        }
    }

    #[test]
    fn clamps_readable_legacy_caps_and_preserves_empty_xml_fields() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.xml");
        let meta = dir.path().join("managed.json");
        let original = EMPTY.replace("</Properties>", "<int name='FramerateCap'/></Properties>");
        std::fs::write(&path, &original).unwrap();
        sync(
            &path,
            &meta,
            &json!({"framerateCapEnabled":true,"framerateCapValue":1000}),
        )
        .unwrap();
        assert!(
            std::fs::read_to_string(&path)
                .unwrap()
                .contains(">360</int>")
        );
        sync(&path, &meta, &json!({})).unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), original);
    }
}
