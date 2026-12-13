use crate::error::{AppError, Result};
use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use tokio_util::sync::CancellationToken;

pub const MAX_EXPANDED_BYTES: u64 = 3 * 1024 * 1024 * 1024;
const MAX_FILE_BYTES: u64 = 512 * 1024 * 1024;

fn relative_path(name: &str) -> Result<PathBuf> {
    let path = Path::new(name);
    if name.is_empty()
        || name.len() > 4096
        || name.contains(['\\', ':', '\0'])
        || path
            .components()
            .any(|part| !matches!(part, Component::Normal(_)))
    {
        return Err(AppError::InvalidInput(
            "Archive contains an unsafe path".into(),
        ));
    }
    Ok(path.to_path_buf())
}

fn link_target(parent: &Path, target: &str) -> Result<PathBuf> {
    if target.contains(['\\', ':', '\0']) || target.len() > 4096 {
        return Err(AppError::InvalidInput(
            "Archive contains an unsafe link".into(),
        ));
    }
    let mut resolved = parent.to_path_buf();
    for component in Path::new(target).components() {
        match component {
            Component::Normal(part) => resolved.push(part),
            Component::CurDir => {}
            Component::ParentDir if resolved.pop() => {}
            _ => {
                return Err(AppError::InvalidInput(
                    "Archive link leaves the installation".into(),
                ));
            }
        }
    }
    Ok(resolved)
}

pub fn extract(
    archive: &Path,
    destination: &Path,
    expanded: &mut u64,
    cancellation: &CancellationToken,
) -> Result<()> {
    fs::create_dir_all(destination)?;
    let root = destination.canonicalize()?;
    let mut archive = zip::ZipArchive::new(File::open(archive)?)
        .map_err(|_| AppError::InvalidInput("The download is not a valid ZIP archive".into()))?;
    if archive.len() > 50_000 {
        return Err(AppError::InvalidInput(
            "Archive contains too many entries".into(),
        ));
    }
    let mut names = HashSet::new();
    let mut links = Vec::new();
    for index in 0..archive.len() {
        if cancellation.is_cancelled() {
            return Err(AppError::Cancelled);
        }
        let mut entry = archive
            .by_index(index)
            .map_err(|_| AppError::InvalidInput("Archive entry is unreadable".into()))?;
        let relative = relative_path(entry.name().trim_end_matches('/'))?;
        if !names.insert(relative.clone()) {
            return Err(AppError::InvalidInput(
                "Archive has duplicate entries".into(),
            ));
        }
        *expanded = expanded
            .checked_add(entry.size())
            .ok_or_else(|| AppError::InvalidInput("Archive size overflow".into()))?;
        if *expanded > MAX_EXPANDED_BYTES || entry.size() > MAX_FILE_BYTES {
            return Err(AppError::InvalidInput(
                "Archive exceeds installation size limits".into(),
            ));
        }
        let output = root.join(&relative);
        if output.is_symlink() {
            return Err(AppError::PermissionDenied(
                "Archive would overwrite a symbolic link".into(),
            ));
        }
        let parent = output
            .parent()
            .ok_or_else(|| AppError::InvalidInput("Invalid archive path".into()))?;
        fs::create_dir_all(parent)?;
        if !parent.canonicalize()?.starts_with(&root) {
            return Err(AppError::PermissionDenied(
                "Archive leaves the installation".into(),
            ));
        }
        if entry
            .unix_mode()
            .is_some_and(|mode| mode & 0o170000 == 0o120000)
        {
            if entry.size() > 4096 {
                return Err(AppError::InvalidInput("Archive link is too long".into()));
            }
            let mut target = String::new();
            entry.read_to_string(&mut target)?;
            let resolved = link_target(relative.parent().unwrap_or(Path::new("")), &target)?;
            links.push((output, target, root.join(resolved)));
        } else if entry.is_dir() {
            fs::create_dir_all(&output)?;
        } else {
            let expected = entry.size();
            let mode = entry.unix_mode().unwrap_or(0o644) & 0o777;
            let mut file = File::options().write(true).create_new(true).open(&output)?;
            let written = std::io::copy(&mut entry.take(expected + 1), &mut file)?;
            if written != expected {
                return Err(AppError::InvalidInput(
                    "Archive size does not match its directory".into(),
                ));
            }
            file.flush()?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                file.set_permissions(fs::Permissions::from_mode(mode))?;
            }
            #[cfg(not(unix))]
            let _ = mode;
        }
    }
    #[cfg(not(unix))]
    if !links.is_empty() {
        return Err(AppError::Unsupported(
            "Windows packages must not contain symbolic links".into(),
        ));
    }
    #[cfg(unix)]
    for (output, target, resolved) in &links {
        std::os::unix::fs::symlink(target, output)?;
        let _ = resolved;
    }
    for (output, _, resolved) in links {
        if !resolved.canonicalize()?.starts_with(&root)
            || !output.canonicalize()?.starts_with(&root)
        {
            return Err(AppError::PermissionDenied(
                "Archive contains an escaping symbolic link".into(),
            ));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use zip::write::SimpleFileOptions;

    fn fixture(path: &Path, name: &str) {
        let mut archive = zip::ZipWriter::new(File::create(path).unwrap());
        archive
            .start_file(name, SimpleFileOptions::default())
            .unwrap();
        archive.write_all(b"fixture").unwrap();
        archive.finish().unwrap();
    }

    #[test]
    fn extraction_preserves_files_and_rejects_zip_slip() {
        let directory = tempfile::tempdir().unwrap();
        let archive = directory.path().join("package.zip");
        fixture(&archive, "content/file.txt");
        extract(
            &archive,
            &directory.path().join("safe"),
            &mut 0,
            &CancellationToken::new(),
        )
        .unwrap();
        assert_eq!(
            fs::read(directory.path().join("safe/content/file.txt")).unwrap(),
            b"fixture"
        );
        fixture(&archive, "../outside.txt");
        assert!(
            extract(
                &archive,
                &directory.path().join("unsafe"),
                &mut 0,
                &CancellationToken::new()
            )
            .is_err()
        );
        assert!(!directory.path().join("outside.txt").exists());
    }

    #[test]
    fn structural_and_total_size_limits_are_enforced() {
        for path in [
            "/absolute",
            "C:/file",
            "folder\\file",
            "../file",
            "folder/../file",
        ] {
            assert!(relative_path(path).is_err());
        }
        assert!(link_target(Path::new("framework"), "../../outside").is_err());
        assert_eq!(
            link_target(Path::new("framework"), "Versions/Current").unwrap(),
            Path::new("framework/Versions/Current")
        );
        let directory = tempfile::tempdir().unwrap();
        let archive = directory.path().join("package.zip");
        fixture(&archive, "file.txt");
        let mut expanded = MAX_EXPANDED_BYTES;
        assert!(
            extract(
                &archive,
                &directory.path().join("full"),
                &mut expanded,
                &CancellationToken::new()
            )
            .is_err()
        );
        let cancelled = CancellationToken::new();
        cancelled.cancel();
        assert!(
            extract(
                &archive,
                &directory.path().join("cancelled"),
                &mut 0,
                &cancelled
            )
            .is_err()
        );
    }
}
