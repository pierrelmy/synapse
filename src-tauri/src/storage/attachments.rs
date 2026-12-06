use std::{
    fs::{self, File, OpenOptions},
    io::{self, Read, Seek, SeekFrom},
    path::{Path, PathBuf},
};
use uuid::Uuid;

use super::{Store, documents};
use crate::domain::{
    AppError,
    documents::{AttachmentKey, Document},
};

const MAX_FILE_BYTES: u64 = 100 * 1024 * 1024;
pub const PREVIEW_CHUNK_BYTES: u64 = 4 * 1024 * 1024;

pub(super) fn lock_imports(root: &Path) -> Result<File, AppError> {
    fs::create_dir_all(root).map_err(|_| AppError::FileCopy)?;
    if !fs::symlink_metadata(root).is_ok_and(|metadata| metadata.is_dir()) {
        return Err(AppError::FileCopy);
    }
    let lock = OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(root.join(".import.lock"))
        .map_err(|_| AppError::FileCopy)?;
    lock.lock().map_err(|_| AppError::FileCopy)?;
    Ok(lock)
}

fn remove_if_present(path: PathBuf) -> io::Result<()> {
    match fs::remove_file(path) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        result => result,
    }
}

fn discard(store: &Store, root: &Path, key: &AttachmentKey) -> Result<(), AppError> {
    remove_if_present(root.join(key.staging_name())).map_err(|_| AppError::FileCopy)?;
    remove_if_present(root.join(key.filename())).map_err(|_| AppError::FileCopy)?;
    store.access(|connection| documents::discard_pending(connection, key.id))
}

fn recover_locked(store: &Store, root: &Path) -> Result<(), AppError> {
    for key in store.access(documents::pending_imports)? {
        discard(store, root, &key)?;
    }
    Ok(())
}

pub fn recover(store: &Store) -> Result<(), AppError> {
    let root = store.attachments_dir()?;
    let _lock = lock_imports(&root)?;
    recover_locked(store, &root)
}

pub fn import(store: &Store, project: Uuid, source: &Path) -> Result<Document, AppError> {
    let original = source
        .file_name()
        .ok_or(AppError::UnsupportedFile)?
        .to_string_lossy();
    let extension = source
        .extension()
        .and_then(|value| value.to_str())
        .ok_or(AppError::UnsupportedFile)?
        .to_ascii_lowercase();
    if !source.metadata().map_err(|_| AppError::FileCopy)?.is_file() {
        return Err(AppError::UnsupportedFile);
    }
    let source = File::open(source).map_err(|_| AppError::FileCopy)?;
    let metadata = source.metadata().map_err(|_| AppError::FileCopy)?;
    if !metadata.is_file() || metadata.len() > MAX_FILE_BYTES {
        return Err(AppError::FileCopy);
    }
    persist(store, project, &original, extension, |output| {
        if io::copy(&mut source.take(MAX_FILE_BYTES + 1), output).map_err(|_| AppError::FileCopy)?
            > MAX_FILE_BYTES
        {
            return Err(AppError::FileCopy);
        }
        Ok(())
    })
}

pub fn import_model_bundle(
    store: &Store,
    project: Uuid,
    paths: &[PathBuf],
) -> Result<Document, AppError> {
    let mut models = paths.iter().filter(|path| {
        path.extension()
            .and_then(|value| value.to_str())
            .is_some_and(|extension| {
                ["gltf", "glb", "obj", "stl"]
                    .iter()
                    .any(|kind| extension.eq_ignore_ascii_case(kind))
            })
    });
    let model = models.next().ok_or(AppError::UnsupportedFile)?;
    if models.next().is_some() || paths.len() > 256 {
        return Err(AppError::Validation {
            field: "file",
            message: "Sélectionne un seul modèle et jusqu’à 255 ressources associées.",
        });
    }
    let base = model
        .ancestors()
        .skip(1)
        .find(|base| paths.iter().all(|path| path.starts_with(base)))
        .ok_or(AppError::UnsupportedFile)?;
    let name = model.with_extension("zip");
    let name = name
        .file_name()
        .ok_or(AppError::UnsupportedFile)?
        .to_string_lossy();
    persist(store, project, &name, "zip".into(), |output| {
        let mut archive = zip::ZipWriter::new(output);
        let mut remaining = MAX_FILE_BYTES;
        for path in paths {
            let entry = path
                .strip_prefix(base)
                .ok()
                .and_then(Path::to_str)
                .filter(|entry| !entry.is_empty() && !entry.contains('\\'))
                .ok_or(AppError::UnsupportedFile)?;
            if !path.metadata().map_err(|_| AppError::FileCopy)?.is_file() {
                return Err(AppError::UnsupportedFile);
            }
            let source = File::open(path).map_err(|_| AppError::FileCopy)?;
            let metadata = source.metadata().map_err(|_| AppError::FileCopy)?;
            if !metadata.is_file() || metadata.len() > remaining {
                return Err(AppError::FileCopy);
            }
            archive
                .start_file(entry, zip::write::SimpleFileOptions::default())
                .map_err(|_| AppError::FileCopy)?;
            let copied = io::copy(&mut source.take(remaining + 1), &mut archive)
                .map_err(|_| AppError::FileCopy)?;
            remaining = remaining.checked_sub(copied).ok_or(AppError::FileCopy)?;
        }
        archive.finish().map_err(|_| AppError::FileCopy)?;
        Ok(())
    })
}

fn persist(
    store: &Store,
    project: Uuid,
    original: &str,
    extension: String,
    write_contents: impl FnOnce(&mut File) -> Result<(), AppError>,
) -> Result<Document, AppError> {
    let key = AttachmentKey::new(Uuid::new_v4(), extension)?;
    let title: String = Path::new(original)
        .file_stem()
        .unwrap_or_default()
        .to_string_lossy()
        .trim()
        .chars()
        .filter(|ch| !ch.is_control())
        .take(160)
        .collect();
    let title = if title.is_empty() {
        "Pièce jointe"
    } else {
        &title
    };
    let root = store.attachments_dir()?;
    let _lock = lock_imports(&root)?;
    recover_locked(store, &root)?;

    store
        .access(|connection| documents::begin_import(connection, project, &key, title, original))?;
    let stage = root.join(key.staging_name());
    let copy_result = (|| {
        let mut output = File::create_new(&stage).map_err(|_| AppError::FileCopy)?;
        write_contents(&mut output)?;
        if output.metadata().map_err(|_| AppError::FileCopy)?.len() > MAX_FILE_BYTES {
            return Err(AppError::FileCopy);
        }
        output.sync_all().map_err(|_| AppError::FileCopy)?;
        drop(output);
        fs::rename(&stage, root.join(key.filename())).map_err(|_| AppError::FileCopy)?;
        #[cfg(unix)]
        File::open(&root)
            .and_then(|directory| directory.sync_all())
            .map_err(|_| AppError::FileCopy)?;
        Ok(())
    })();

    if let Err(error) = copy_result {
        let _ = discard(store, &root, &key);
        return Err(error);
    }

    // If committing fails, keep the pending row and copy for recovery under the import lock.
    store.access(|connection| documents::finish_import(connection, project, key.id))
}

pub fn path_for_open(store: &Store, project: Uuid, id: Uuid) -> Result<PathBuf, AppError> {
    let key = store.access(|connection| documents::key_for_ready_file(connection, project, id))?;
    let root = store.attachments_dir()?;
    let path = root.join(key.filename());
    let metadata = fs::symlink_metadata(&path).map_err(|_| AppError::FileMissing)?;
    if !metadata.is_file() || !fs::symlink_metadata(root).is_ok_and(|meta| meta.is_dir()) {
        return Err(AppError::FileMissing);
    }
    Ok(path)
}

pub fn file_for_preview(
    store: &Store,
    project: Uuid,
    id: Uuid,
) -> Result<(File, u64, PathBuf), AppError> {
    let path = path_for_open(store, project, id)?;
    let file = File::open(&path).map_err(|_| AppError::FileMissing)?;
    let metadata = file.metadata().map_err(|_| AppError::FileMissing)?;
    if !metadata.is_file() || metadata.len() > MAX_FILE_BYTES {
        return Err(AppError::FileMissing);
    }
    Ok((file, metadata.len(), path))
}

pub fn read_region(mut file: File, offset: u64, length: u64) -> Result<Vec<u8>, AppError> {
    file.seek(SeekFrom::Start(offset))
        .map_err(|_| AppError::FileMissing)?;
    let mut bytes = vec![0; length as usize];
    file.read_exact(&mut bytes)
        .map_err(|_| AppError::FileMissing)?;
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{domain::ProjectInput, storage};

    #[test]
    fn stores_independent_copies_and_recovers_only_pending_imports() {
        let root = std::env::temp_dir().join(format!("synapse-attachments-{}", Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        let store = Store::new(root.join("synapse.sqlite3"));
        let project = store
            .access(|connection| {
                storage::create_project(
                    connection,
                    ProjectInput {
                        name: "Session".into(),
                        description: String::new(),
                        repository_url: None,
                        accent: None,
                    },
                )
            })
            .unwrap();
        let project = Uuid::parse_str(&project.id).unwrap();
        let source = root.join("Budget.XLSX");
        fs::write(&source, b"attachment example").unwrap();
        let imported = import(&store, project, &source).unwrap();
        assert_eq!(imported.summary.title, "Budget");
        assert_eq!(
            imported.summary.original_name.as_deref(),
            Some("Budget.XLSX")
        );
        fs::remove_file(&source).unwrap();
        let id = Uuid::parse_str(&imported.summary.id).unwrap();
        let saved = path_for_open(&store, project, id).unwrap();
        assert_eq!(fs::read(&saved).unwrap(), b"attachment example");

        let model = root.join("Scène.gltf");
        let textures = root.join("textures");
        fs::create_dir(&textures).unwrap();
        let texture = textures.join("couleur.png");
        fs::write(&model, b"model").unwrap();
        fs::write(&texture, b"texture").unwrap();
        let bundle = import_model_bundle(&store, project, &[model, texture]).unwrap();
        assert_eq!(bundle.summary.original_name.as_deref(), Some("Scène.zip"));
        let bundle_id = Uuid::parse_str(&bundle.summary.id).unwrap();
        let (file, _, _) = file_for_preview(&store, project, bundle_id).unwrap();
        let mut zip = zip::ZipArchive::new(file).unwrap();
        let mut original_texture = String::new();
        zip.by_name("textures/couleur.png")
            .unwrap()
            .read_to_string(&mut original_texture)
            .unwrap();
        assert_eq!(original_texture, "texture");

        let interrupted = AttachmentKey::new(Uuid::new_v4(), "txt".into()).unwrap();
        let attachments = store.attachments_dir().unwrap();
        store
            .access(|connection| {
                documents::begin_import(connection, project, &interrupted, "Notes", "Notes.txt")
            })
            .unwrap();
        fs::write(attachments.join(interrupted.staging_name()), b"partial").unwrap();
        fs::write(attachments.join(interrupted.filename()), b"before commit").unwrap();
        assert_eq!(
            store
                .access(|connection| documents::list(connection, project))
                .unwrap()
                .len(),
            2
        );
        recover(&store).unwrap();
        assert!(!attachments.join(interrupted.staging_name()).exists());
        assert!(!attachments.join(interrupted.filename()).exists());
        assert!(store.access(documents::pending_imports).unwrap().is_empty());
        assert!(saved.exists());

        fs::remove_file(&saved).unwrap();
        assert!(matches!(
            path_for_open(&store, project, id),
            Err(AppError::FileMissing)
        ));
        drop(store);
        fs::remove_dir_all(root).unwrap();
    }
}
