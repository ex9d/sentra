//! Verified, explicitly imported detector models. No pretrained model or BSS
//! recognition claim is supplied by this module.
use super::{Frame, MAX_FRAME_BYTES, MacroService, Native, checked, message, symbol_error};
use crate::{
    error::{AppError, Result},
    services::monitor::{Session, SessionStatus},
    state::AppState,
};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    ffi::{CString, c_char},
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
};

const MAX_MODEL_BYTES: u64 = 512 * 1024 * 1024;
const MAX_DETECTIONS: usize = 512;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    #[serde(default = "schema_version")]
    schema_version: u32,
    name: String,
    version: String,
    path: String,
    sha256: String,
    classes: Vec<String>,
    input_width: u32,
    input_height: u32,
    #[serde(default)]
    objectness: bool,
    #[serde(default = "confidence")]
    confidence: f32,
    #[serde(default = "nms_threshold")]
    nms_threshold: f32,
    license: String,
    #[serde(default)]
    dataset: Option<String>,
    #[serde(default)]
    validation: Option<Value>,
}
fn schema_version() -> u32 {
    1
}
fn confidence() -> f32 {
    0.4
}
fn nms_threshold() -> f32 {
    0.5
}
impl Manifest {
    fn validate(&self) -> Result<()> {
        let text = |value: &str, maximum: usize| {
            !value.trim().is_empty() && value.len() <= maximum && !value.contains('\0')
        };
        if self.schema_version != 1
            || !text(&self.name, 128)
            || !text(&self.version, 64)
            || !text(&self.license, 256)
            || !text(&self.path, 4096)
            || self.sha256.len() != 64
            || !self
                .sha256
                .bytes()
                .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
            || self.classes.is_empty()
            || self.classes.len() > 512
            || self.classes.iter().any(|name| !text(name, 80))
            || self.classes.iter().collect::<HashSet<_>>().len() != self.classes.len()
            || !(32..=1536).contains(&self.input_width)
            || !(32..=1536).contains(&self.input_height)
            || !self.confidence.is_finite()
            || self.confidence <= 0.0
            || self.confidence > 1.0
            || !self.nms_threshold.is_finite()
            || self.nms_threshold <= 0.0
            || self.nms_threshold > 1.0
            || self.dataset.as_ref().is_some_and(|name| name.len() > 512)
        {
            return Err(AppError::InvalidInput(
                "Invalid model manifest, classes, integrity hash, license, or detector dimensions"
                    .into(),
            ));
        }
        Ok(())
    }
}
fn manifest(value: &Value) -> Result<Manifest> {
    let manifest: Manifest = serde_json::from_value(value.clone())?;
    manifest.validate()?;
    Ok(manifest)
}
fn directory(state: &AppState) -> Result<PathBuf> {
    let directory = state.paths.data.join("MacroModels");
    fs::create_dir_all(&directory)?;
    if fs::symlink_metadata(&directory)?.file_type().is_symlink() {
        return Err(AppError::PermissionDenied(
            "The managed model directory cannot be a symbolic link".into(),
        ));
    }
    Ok(directory)
}
fn verify(path: &Path, expected: &str) -> Result<()> {
    let mut input = File::open(path)?;
    if !input.metadata()?.is_file()
        || input.metadata()?.len() == 0
        || input.metadata()?.len() > MAX_MODEL_BYTES
    {
        return Err(AppError::InvalidInput(
            "A model must be a nonempty regular ONNX file no larger than 512 MiB".into(),
        ));
    }
    let mut hash = Sha256::new();
    let mut buffer = [0; 128 * 1024];
    let mut total = 0u64;
    loop {
        let count = input.read(&mut buffer)?;
        if count == 0 {
            break;
        }
        total += count as u64;
        if total > MAX_MODEL_BYTES {
            return Err(AppError::InvalidInput(
                "The model exceeds the 512 MiB resource limit".into(),
            ));
        }
        hash.update(&buffer[..count]);
    }
    if hex::encode(hash.finalize()) != expected {
        return Err(AppError::InvalidInput(
            "The model failed SHA-256 integrity verification".into(),
        ));
    }
    Ok(())
}
fn copy_verified(source: &Path, destination: &Path, expected: &str) -> Result<PathBuf> {
    let existing = destination.join(format!("{expected}.onnx"));
    if existing.exists() {
        verify(&existing, expected)?;
        return Ok(existing);
    }
    let mut input = File::open(source)?;
    if !input.metadata()?.is_file()
        || input.metadata()?.len() == 0
        || input.metadata()?.len() > MAX_MODEL_BYTES
    {
        return Err(AppError::InvalidInput(
            "A model must be a nonempty regular ONNX file no larger than 512 MiB".into(),
        ));
    }
    let mut output = tempfile::NamedTempFile::new_in(destination)?;
    let mut hash = Sha256::new();
    let mut buffer = [0; 128 * 1024];
    let mut total = 0u64;
    loop {
        let count = input.read(&mut buffer)?;
        if count == 0 {
            break;
        }
        total += count as u64;
        if total > MAX_MODEL_BYTES {
            return Err(AppError::InvalidInput(
                "The model exceeds the 512 MiB resource limit".into(),
            ));
        }
        hash.update(&buffer[..count]);
        output.write_all(&buffer[..count])?;
    }
    if hex::encode(hash.finalize()) != expected {
        return Err(AppError::InvalidInput(
            "The selected model does not match its SHA-256 manifest".into(),
        ));
    }
    output.flush()?;
    output.as_file().sync_all()?;
    let path = destination.join(format!("{expected}.onnx"));
    output
        .persist(&path)
        .map_err(|error| AppError::Storage(error.error.to_string()))?;
    Ok(path)
}
fn available(native: &Native) -> Result<bool> {
    Ok(unsafe {
        native
            .library
            .get::<unsafe extern "C" fn() -> i32>(b"sm_inference_available\0")
            .map_err(symbol_error)?()
            == 1
    })
}
pub fn status(engine: &mut MacroService, records: &[Value]) -> Result<Value> {
    let available = available(engine.native()?)?;
    let mut models = Vec::new();
    let mut errors = Vec::new();
    for record in records.iter().filter(|record| record["kind"] == "model") {
        match manifest(&record["model"]) {
            Ok(model) => {
                let mut value = serde_json::to_value(&model)?;
                value["loaded"] = json!(
                    engine
                        .models
                        .keys()
                        .any(|key| key.starts_with(&format!("{}:", model.sha256)))
                );
                models.push(value);
            }
            Err(error) => errors.push(json!({"id":record["id"],"error":error.to_string()})),
        }
    }
    Ok(
        json!({"available":available,"provider":if available { Some("CPUExecutionProvider") } else { None },"models":models,"errors":errors,"maxResidentModels":4,"bssModelBundled":false}),
    )
}
pub fn import(state: &AppState, value: Value) -> Result<Value> {
    state.with_store(|store| store.require_unlocked())?;
    let mut model = manifest(&value)?;
    let source = state.require_grant(Path::new(&model.path))?;
    if !source
        .extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case("onnx"))
    {
        return Err(AppError::InvalidInput(
            "Choose an ONNX detector file".into(),
        ));
    }
    if state.cancellation.is_cancelled() {
        return Err(AppError::Cancelled);
    }
    copy_verified(&source, &directory(state)?, &model.sha256)?;
    model.path = format!("{}.onnx", model.sha256);
    Ok(serde_json::to_value(model)?)
}
pub fn load(engine: &mut MacroService, state: &AppState, value: &Value) -> Result<u64> {
    state.with_store(|store| store.require_unlocked())?;
    let model = manifest(value)?;
    let cache_key = format!(
        "{}:{}:{}:{}:{}:{}:{}",
        model.sha256,
        model.input_width,
        model.input_height,
        model.classes.len(),
        model.objectness,
        model.confidence,
        model.nms_threshold
    );
    if let Some(id) = engine.models.get(&cache_key) {
        return Ok(*id);
    }
    let file = directory(state)?.join(format!("{}.onnx", model.sha256));
    if fs::symlink_metadata(&file)?.file_type().is_symlink() {
        return Err(AppError::PermissionDenied(
            "Managed model files cannot be symbolic links".into(),
        ));
    }
    verify(&file, &model.sha256)?;
    unload(engine, &model.sha256)?;
    let native = engine.native()?;
    if !available(native)? {
        return Err(AppError::Unsupported("ONNX Runtime is not included in this build. Template-based detection remains available.".into()));
    }
    let path = CString::new(file.to_string_lossy().as_bytes())
        .map_err(|_| AppError::InvalidInput("The model path is invalid".into()))?;
    let digest = CString::new(model.sha256.as_bytes()).unwrap();
    type Load = unsafe extern "C" fn(
        *const c_char,
        *const c_char,
        u32,
        u32,
        u32,
        u32,
        f32,
        f32,
        *mut c_char,
        usize,
    ) -> u64;
    let mut error = [0; 512];
    let id = unsafe {
        native
            .library
            .get::<Load>(b"sm_model_load\0")
            .map_err(symbol_error)?(
            path.as_ptr(),
            digest.as_ptr(),
            model.input_width,
            model.input_height,
            model.classes.len() as u32,
            u32::from(model.objectness),
            model.confidence,
            model.nms_threshold,
            error.as_mut_ptr(),
            error.len(),
        )
    };
    if id == 0 {
        return Err(AppError::InvalidInput(message(&error)));
    }
    engine.models.insert(cache_key, id);
    Ok(id)
}
pub fn unload(engine: &mut MacroService, sha256: &str) -> Result<()> {
    let keys: Vec<_> = engine
        .models
        .keys()
        .filter(|key| key.starts_with(&format!("{sha256}:")))
        .cloned()
        .collect();
    for key in keys {
        if let Some(id) = engine.models.remove(&key) {
            unsafe {
                engine
                    .native()?
                    .library
                    .get::<unsafe extern "C" fn(u64)>(b"sm_model_destroy\0")
                    .map_err(symbol_error)?(id);
            }
        }
    }
    Ok(())
}
#[repr(C)]
#[derive(Clone, Copy, Default)]
struct Detection {
    client_id: u64,
    timestamp_ns: u64,
    class_id: u32,
    confidence: f32,
    x: f32,
    y: f32,
    width: f32,
    height: f32,
}
#[repr(C)]
#[derive(Default)]
struct InferenceFrame {
    client_id: u64,
    timestamp_ns: u64,
    inference_us: u64,
    source_width: u32,
    source_height: u32,
    truncated: u32,
    reserved: u32,
}
fn capture(native: &Native, id: u64) -> Result<(Frame, Vec<u8>)> {
    type Capture = unsafe extern "C" fn(
        u64,
        *mut Frame,
        *mut u8,
        usize,
        *mut usize,
        *mut c_char,
        usize,
    ) -> i32;
    let function = unsafe {
        native
            .library
            .get::<Capture>(b"sm_capture\0")
            .map_err(symbol_error)?
    };
    let mut frame = Frame::default();
    let mut required = 0;
    checked(|error, capacity| {
        Ok(unsafe {
            function(
                id,
                &mut frame,
                std::ptr::null_mut(),
                0,
                &mut required,
                error,
                capacity,
            )
        })
    })?;
    if required == 0 || required > MAX_FRAME_BYTES {
        return Err(AppError::InvalidInput(
            "The frame exceeds the inference resource limit".into(),
        ));
    }
    let mut pixels = vec![0; required];
    checked(|error, capacity| {
        Ok(unsafe {
            function(
                id,
                &mut frame,
                pixels.as_mut_ptr(),
                pixels.len(),
                &mut required,
                error,
                capacity,
            )
        })
    })?;
    if frame.width == 0
        || frame.height == 0
        || frame.stride != frame.width.checked_mul(4).unwrap_or(0)
        || frame.height as usize * frame.stride as usize != required
        || required > pixels.len()
        || frame.timestamp_ns == 0
    {
        return Err(AppError::Internal(
            "The detector received an invalid native capture".into(),
        ));
    }
    pixels.truncate(required);
    Ok((frame, pixels))
}
pub fn detect(
    engine: &mut MacroService,
    session: &Session,
    value: &Value,
    state: &AppState,
) -> Result<Value> {
    if session.status != SessionStatus::Running {
        return Err(AppError::InvalidInput(
            "The selected Roblox client is not running".into(),
        ));
    }
    let model = manifest(value)?;
    let model_id = load(engine, state, value)?;
    let client = engine.context(session)?;
    if state.cancellation.is_cancelled() {
        return Err(AppError::Cancelled);
    }
    let native = engine.native()?;
    let (frame, pixels) = capture(native, client)?;
    let mut boxes = vec![Detection::default(); MAX_DETECTIONS];
    let mut count = 0usize;
    let mut metadata = InferenceFrame::default();
    type Infer = unsafe extern "C" fn(
        u64,
        *const u8,
        u32,
        u32,
        u32,
        u64,
        u64,
        *mut Detection,
        usize,
        *mut usize,
        *mut InferenceFrame,
        *mut c_char,
        usize,
    ) -> i32;
    checked(|error, capacity| {
        Ok(unsafe {
            native
                .library
                .get::<Infer>(b"sm_infer\0")
                .map_err(symbol_error)?(
                model_id,
                pixels.as_ptr(),
                frame.width,
                frame.height,
                frame.stride,
                client,
                frame.timestamp_ns,
                boxes.as_mut_ptr(),
                boxes.len(),
                &mut count,
                &mut metadata,
                error,
                capacity,
            )
        })
    })?;
    if count > boxes.len()
        || metadata.client_id != client
        || metadata.timestamp_ns != frame.timestamp_ns
    {
        return Err(AppError::Internal(
            "Inference results do not match their original client and frame".into(),
        ));
    }
    boxes.truncate(count);
    let mut detections = Vec::with_capacity(count);
    for detection in boxes {
        if detection.client_id != client
            || detection.timestamp_ns != frame.timestamp_ns
            || detection.class_id as usize >= model.classes.len()
            || ![
                detection.confidence,
                detection.x,
                detection.y,
                detection.width,
                detection.height,
            ]
            .iter()
            .all(|number| number.is_finite())
        {
            return Err(AppError::Internal(
                "The detector returned invalid client or detection metadata".into(),
            ));
        }
        detections.push(json!({"classId":detection.class_id,"class":model.classes[detection.class_id as usize],"confidence":detection.confidence,"x":detection.x,"y":detection.y,"width":detection.width,"height":detection.height}));
    }
    Ok(
        json!({"clientId":client,"sessionId":session.id,"accountId":session.account_id,"windowId":frame.window,"timestampNs":frame.timestamp_ns,"clock":"monotonic","capturedAt":chrono::Utc::now().timestamp_millis(),"inferenceUs":metadata.inference_us,"timestamp":chrono::Utc::now().timestamp_millis(),"sourceWidth":frame.width,"sourceHeight":frame.height,"bgra":STANDARD.encode(&pixels),"width":frame.width,"height":frame.height,"truncated":metadata.truncated==1,"detections":detections,"modelSha256":model.sha256,"provider":"CPUExecutionProvider"}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    fn specification() -> Value {
        json!({"schemaVersion":1,"name":"Regression detector","version":"1","path":"model.onnx","sha256":"a".repeat(64),"classes":["token"],"inputWidth":640,"inputHeight":640,"license":"test fixture"})
    }
    #[test]
    fn macro_model_manifest_rejects_invalid_hashes_classes_and_dimensions() {
        let valid = specification();
        assert!(manifest(&valid).is_ok());
        for (key, value) in [
            ("sha256", json!("../weights")),
            ("classes", json!(["token", "token"])),
            ("inputWidth", json!(20000)),
            ("confidence", json!(0)),
            ("license", json!("")),
        ] {
            let mut invalid = valid.clone();
            invalid[key] = value;
            assert!(manifest(&invalid).is_err(), "accepted {key}");
        }
    }
    #[test]
    fn macro_model_import_verifies_before_publishing() {
        let temporary = tempfile::tempdir().unwrap();
        let source = temporary.path().join("source.onnx");
        fs::write(&source, b"integrity-test bytes, not a detector").unwrap();
        let destination = temporary.path().join("models");
        fs::create_dir(&destination).unwrap();
        assert!(copy_verified(&source, &destination, &"0".repeat(64)).is_err());
        assert_eq!(fs::read_dir(&destination).unwrap().count(), 0);
        let digest = hex::encode(Sha256::digest(fs::read(&source).unwrap()));
        let imported = copy_verified(&source, &destination, &digest).unwrap();
        verify(&imported, &digest).unwrap();
        fs::write(&imported, b"changed after import").unwrap();
        assert!(verify(&imported, &digest).is_err());
    }
}
