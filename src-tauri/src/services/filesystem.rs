use crate::error::{AppError, Result};
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};

pub fn read_bounded(path: &Path, limit: usize) -> Result<Vec<u8>> {
    let mut output = Vec::new();
    File::open(path)?
        .take(limit as u64 + 1)
        .read_to_end(&mut output)?;
    if output.len() > limit {
        return Err(AppError::InvalidInput(format!(
            "File exceeds the {limit} byte limit"
        )));
    }
    Ok(output)
}

pub fn atomic_write(path: &Path, bytes: &[u8]) -> Result<()> {
    atomic_publish(path, bytes, true)
}

pub fn atomic_create(path: &Path, bytes: &[u8]) -> Result<()> {
    atomic_publish(path, bytes, false)
}

fn atomic_publish(path: &Path, bytes: &[u8], replace: bool) -> Result<()> {
    let parent = path
        .parent()
        .ok_or_else(|| AppError::InvalidInput("Missing parent directory".into()))?;
    fs::create_dir_all(parent)?;
    if path.is_symlink() {
        return Err(AppError::PermissionDenied(
            "Refusing to replace a symbolic link".into(),
        ));
    }
    let mut temporary = tempfile::NamedTempFile::new_in(parent)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        temporary
            .as_file()
            .set_permissions(fs::Permissions::from_mode(0o600))?;
    }
    temporary.write_all(bytes)?;
    temporary.as_file().sync_all()?;
    let published = if replace {
        temporary.persist(path)
    } else {
        temporary.persist_noclobber(path)
    };
    published.map_err(|error| {
        if error.error.kind() == std::io::ErrorKind::AlreadyExists {
            AppError::RecoveryRequired(
                "A file appeared outside Sentra; refusing to replace it.".into(),
            )
        } else {
            AppError::Storage(error.error.to_string())
        }
    })?;
    #[cfg(unix)]
    File::open(parent)?.sync_all()?;
    Ok(())
}

pub fn preserve_original(path: &Path) -> Result<PathBuf> {
    let original = read_bounded(path, 32 * 1024 * 1024)?;
    let destination =
        path.with_file_name(format!("config.pre-tauri-{}.json", uuid::Uuid::new_v4()));
    atomic_write(&destination, &original)?;
    Ok(destination)
}

pub fn contained_file(root: &Path, name: &str) -> Result<PathBuf> {
    let relative = Path::new(name);
    if name.is_empty()
        || name.len() > 255
        || name.contains(['\\', '\0', ':'])
        || relative
            .components()
            .any(|part| !matches!(part, Component::Normal(_)))
        || relative.components().count() != 1
    {
        return Err(AppError::InvalidInput(
            "Expected a filename, not a path".into(),
        ));
    }
    let root = root.canonicalize()?;
    let path = root.join(relative);
    if path.is_symlink() || !path.canonicalize()?.starts_with(&root) || !path.is_file() {
        return Err(AppError::PermissionDenied(
            "File is outside the permitted directory".into(),
        ));
    }
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_replace_whole_files_and_keep_originals() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("config.json");
        atomic_write(&path, b"original").unwrap();
        let backup = preserve_original(&path).unwrap();
        atomic_write(&path, b"replacement").unwrap();
        assert_eq!(fs::read(backup).unwrap(), b"original");
        assert_eq!(fs::read(path).unwrap(), b"replacement");
    }

    #[test]
    fn creating_a_file_never_overwrites_an_existing_destination() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("config.json");
        atomic_create(&path, b"original").unwrap();
        assert!(atomic_create(&path, b"replacement").is_err());
        assert_eq!(fs::read(path).unwrap(), b"original");
    }

    #[test]
    fn rejects_traversal_and_overlong_reads() {
        let directory = tempfile::tempdir().unwrap();
        fs::write(directory.path().join("client.log"), b"example").unwrap();
        for name in [
            "../client.log",
            "/client.log",
            "a\\client.log",
            "client.log:stream",
            "",
        ] {
            assert!(contained_file(directory.path(), name).is_err());
        }
        assert!(read_bounded(&directory.path().join("client.log"), 3).is_err());
        assert!(contained_file(directory.path(), "client.log").is_ok());
    }

    #[cfg(unix)]
    #[test]
    fn refuses_symlink_targets() {
        let directory = tempfile::tempdir().unwrap();
        let source = directory.path().join("original");
        fs::write(&source, b"private").unwrap();
        let link = directory.path().join("client.log");
        std::os::unix::fs::symlink(&source, &link).unwrap();
        assert!(contained_file(directory.path(), "client.log").is_err());
        assert!(atomic_write(&link, b"changed").is_err());
        assert_eq!(fs::read(source).unwrap(), b"private");
    }
}
