//! Read-only discovery of the user's installed plaintext gather scripts.
//! Packed routes are reported as unavailable; no executable is launched.
use super::macro_patterns::{MAX_SOURCE_BYTES, comment_metadata};
use crate::error::Result;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::path::Path;

pub fn installed() -> Result<Value> {
    let mut catalog = match dirs::config_dir() {
        Some(dir) => discover(&dir.join("RevolutionMacro/Patterns"))?,
        None => json!({"patterns":[],"issues":[],"packedRoutesAvailable":false}),
    };
    merge_builtins(&mut catalog);
    Ok(catalog)
}

fn merge_builtins(catalog: &mut Value) {
    let Some(list) = catalog["patterns"].as_array_mut() else {
        return;
    };
    let existing: std::collections::HashSet<String> = list
        .iter()
        .filter_map(|item| item["name"].as_str())
        .map(|name| name.to_ascii_lowercase())
        .collect();
    for (id, name, source, defaults) in builtin_presets() {
        if existing.contains(&name.to_ascii_lowercase()) {
            continue;
        }
        list.push(json!({
            "id": id,
            "name": name,
            "sha256": hex::encode(Sha256::digest(source.as_bytes())),
            "source": source,
            "builtin": true,
            "defaults": defaults,
        }));
    }
}

fn builtin_presets() -> Vec<(&'static str, &'static str, &'static str, Value)> {
    vec![
        (
            "builtin-cornerxsnake.lua",
            "CornerXSnake",
            r#"SetName("CornerXSnake")
SetLength(6)
SetWidth(6)
SetRepetitions(4)
SetAlignment(15)

if Pattern.Iteration == 1 then
    Walk(Forward, Pattern.Alignment * 2)
    Walk(Left, Pattern.Alignment * 2)
end

Walk(Right, Pattern.Alignment)
Walk(Backward, Pattern.Alignment)

for i = 1, Pattern.Repetitions do
    Walk(Right, 10 * Pattern.Width * 0.5)
    Walk(Backward, 2.5 * Pattern.Length * 0.5)
    Walk(Left, 10 * Pattern.Width * 0.5)
    Walk(Backward, 2.5 * Pattern.Length * 0.5)
    Walk(Right, 10 * Pattern.Width * 0.5)
    Walk(Backward, 2.5 * Pattern.Length * 0.5)
    Walk(Left, 10 * Pattern.Width * 0.5)
    Walk(Backward, 2.5 * Pattern.Length * 0.5)
    if Pattern.Interrupt then
        break
    end
end
"#,
            json!({"position":"center","length":6,"width":6,"repetitions":4,"alignment":15}),
        ),
        (
            "builtin-elol.lua",
            "e_lol",
            r#"SetName("e_lol")
SetWidth(2)
SetLength(8)

Walk(Direction.Left, 5 * Pattern.Width)

for i = 1, Pattern.Width do
    Walk(Direction.Backward, 5 * Pattern.Length * 0.5)
    Walk(Direction.Right, 2.5 * Pattern.Width)
    Walk(Direction.Forward, 5 * Pattern.Length * 0.5)
    Walk(Direction.Right, 2.5 * Pattern.Width)
    if Pattern.Interrupt then break end
end

for i = 1, Pattern.Width do
    Walk(Direction.Backward, 5 * Pattern.Length * 0.5)
    Walk(Direction.Left, 2.5 * Pattern.Width)
    Walk(Direction.Forward, 5 * Pattern.Length * 0.5)
    Walk(Direction.Left, 2.5 * Pattern.Width)
    if Pattern.Interrupt then break end
end

Walk(Direction.Right, 5 * Pattern.Width)
"#,
            json!({"position":"center","length":8,"width":2}),
        ),
        (
            "builtin-squares.lua",
            "Squares",
            r#"SetName("Squares")
SetWidth(4)
SetLength(4)
SetRepetitions(2)

for r = 1, Pattern.Repetitions do
    local w = 5 * Pattern.Width
    local l = 5 * Pattern.Length
    Walk(Forward, l / 2)
    Walk(Right, w / 2)
    Walk(Backward, l)
    Walk(Left, w)
    Walk(Forward, l)
    Walk(Right, w / 2)
    Walk(Backward, l / 2)
    if Pattern.Interrupt then
        break
    end
end
"#,
            json!({"position":"center","length":4,"width":4,"repetitions":2}),
        ),
        (
            "builtin-lines.lua",
            "Lines",
            r#"SetName("Lines")
SetWidth(5)
SetLength(5)
SetRepetitions(2)

for r = 1, Pattern.Repetitions do
    local w = 4 * Pattern.Width
    local l = 4 * Pattern.Length
    Walk(Right, w / 2)
    Walk(Forward, l)
    Walk(Left, w)
    Walk(Backward, l)
    Walk(Right, w / 2)
    if Pattern.Interrupt then
        break
    end
end
"#,
            json!({"position":"center","length":5,"width":5,"repetitions":2}),
        ),
    ]
}

fn discover(root: &Path) -> Result<Value> {
    let directory = root.join("gather");
    if !directory.exists() {
        return Ok(json!({"patterns":[],"issues":[],"packedRoutesAvailable":false}));
    }
    let mut entries = std::fs::read_dir(&directory)?.collect::<std::io::Result<Vec<_>>>()?;
    entries.sort_by_key(|entry| entry.file_name());
    let mut patterns = Vec::new();
    let mut issues = Vec::new();
    let mut total = 0;
    for entry in entries {
        let path = entry.path();
        if path
            .extension()
            .and_then(|ext| ext.to_str())
            .is_none_or(|ext| !ext.eq_ignore_ascii_case("lua"))
        {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        let metadata = std::fs::symlink_metadata(&path)?;
        if !metadata.is_file()
            || metadata.len() > MAX_SOURCE_BYTES as u64
            || patterns.len() >= 64
            || total + metadata.len() > 4 * 1024 * 1024
        {
            issues.push(json!({"name":name,"message":"This pattern is not a regular file or exceeds the import limit."}));
            continue;
        }
        let bytes = std::fs::read(&path)?;
        if bytes.len() > MAX_SOURCE_BYTES {
            issues.push(json!({"name":name,"message":"This pattern exceeds the import limit."}));
            continue;
        }
        total += bytes.len() as u64;
        match String::from_utf8(bytes) {
            Ok(source) => {
                // Listing a script reads only its comment hints; compilation
                // remains an explicit preview of the unchanged source.
                let defaults = comment_metadata(&source).comment_settings;
                let mut pattern = json!({
                    "id": name,
                    "name": path.file_stem().and_then(|name| name.to_str()).unwrap_or("Pattern"),
                    "sha256": hex::encode(Sha256::digest(source.as_bytes())),
                    "source": source,
                });
                if let Some(defaults) = defaults {
                    pattern["defaults"] = defaults;
                }
                patterns.push(pattern);
            }
            Err(_) => {
                issues.push(json!({"name":name,"message":"This file is not a UTF-8 Lua pattern."}))
            }
        }
    }
    Ok(json!({"patterns":patterns,"issues":issues,"packedRoutesAvailable":false}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn catalog_reads_only_bounded_plaintext_gather_files() {
        let root = tempfile::tempdir().unwrap();
        let gather = root.path().join("gather");
        std::fs::create_dir(&gather).unwrap();
        std::fs::write(gather.join("valid.lua"), "SetName('Valid')\nSleep(10)").unwrap();
        std::fs::write(
            gather.join("oversize.lua"),
            vec![b'x'; MAX_SOURCE_BYTES + 1],
        )
        .unwrap();
        std::fs::write(root.path().join("patterns.bin"), "opaque").unwrap();
        let catalog = discover(root.path()).unwrap();
        assert_eq!(catalog["patterns"].as_array().unwrap().len(), 1);
        assert_eq!(catalog["patterns"][0]["name"], "valid");
        assert_eq!(catalog["patterns"][0]["sha256"].as_str().unwrap().len(), 64);
        assert_eq!(catalog["issues"].as_array().unwrap().len(), 1);
        assert_eq!(catalog["packedRoutesAvailable"], false);
    }

    #[test]
    fn catalog_exposes_comment_defaults_without_running_or_altering_the_script() {
        let root = tempfile::tempdir().unwrap();
        let gather = root.path().join("gather");
        std::fs::create_dir(&gather).unwrap();
        let hinted =
            "--[[ @Settings {\"shiftLock\":true,\"field\":\"pinetree\"} ]]\nNeverExecute()";
        let unhinted = "local text = [=[--[[ @Settings {\"shiftLock\":true} ]]]=]\nSleep(50)";
        std::fs::write(gather.join("hinted.lua"), hinted).unwrap();
        std::fs::write(gather.join("unhinted.lua"), unhinted).unwrap();
        let catalog = discover(root.path()).unwrap();
        let patterns = catalog["patterns"].as_array().unwrap();
        assert_eq!(patterns[0]["source"], hinted);
        assert_eq!(patterns[0]["sha256"], hex::encode(Sha256::digest(hinted)));
        assert_eq!(patterns[0]["defaults"]["shiftLock"], true);
        assert_eq!(patterns[0]["defaults"]["field"], "pinetree");
        assert!(patterns[1].get("defaults").is_none());
        assert_eq!(catalog["issues"], json!([]));
    }
}
