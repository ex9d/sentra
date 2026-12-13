//! Playback, ownership, recording and image decisions are implemented in Rust.
//! The adapter only performs operating-system calls and optional ONNX work.
use crate::{
    abi::*,
    platform::{self, Result},
};
use std::{
    collections::{BTreeMap, BTreeSet},
    ffi::c_void,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Condvar, Mutex, MutexGuard, OnceLock, Weak,
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

pub(crate) const IDLE: u32 = 0;
pub(crate) const RUNNING: u32 = 1;
pub(crate) const PAUSED: u32 = 2;
pub(crate) const COMPLETED: u32 = 3;
pub(crate) const STOPPED: u32 = 4;
pub(crate) const RECORDING: u32 = 5;
pub(crate) const ERROR: u32 = 6;
pub(crate) const MAX_ACTIONS: usize = 100_000;
const MAX_TEMPLATE_BYTES: usize = 64 * 1024 * 1024;
const MAX_DURATION_MS: u32 = 86_400_000;

pub(crate) fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}
pub(crate) struct Context {
    pub id: u64,
    pub target: SMTarget,
    operation: Mutex<()>,
    data: Mutex<Data>,
    changed: Condvar,
    worker: Mutex<Option<JoinHandle<()>>>,
}
struct Data {
    state: u32,
    removed: bool,
    cancel: bool,
    restore: bool,
    generation: u64,
    index: u32,
    completed_loops: u64,
    dispatched: u64,
    started_us: u64,
    elapsed_us: Option<u64>,
    logical_keys: BTreeSet<u32>,
    logical_buttons: BTreeSet<u32>,
    delivered_keys: BTreeSet<u32>,
    delivered_buttons: BTreeSet<u32>,
    cursor_x: i32,
    cursor_y: i32,
    message: String,
    recording: Vec<SMAction>,
    had_recording: bool,
    recording_stopped: bool,
    recording_finalized: bool,
    last_recorded_us: u64,
}
impl Default for Data {
    fn default() -> Self {
        Self {
            state: IDLE,
            removed: false,
            cancel: false,
            restore: false,
            generation: 0,
            index: 0,
            completed_loops: 0,
            dispatched: 0,
            started_us: 0,
            elapsed_us: Some(0),
            logical_keys: BTreeSet::new(),
            logical_buttons: BTreeSet::new(),
            delivered_keys: BTreeSet::new(),
            delivered_buttons: BTreeSet::new(),
            cursor_x: 0,
            cursor_y: 0,
            message: String::new(),
            recording: Vec::new(),
            had_recording: false,
            recording_stopped: true,
            recording_finalized: true,
            last_recorded_us: 0,
        }
    }
}
struct Image {
    width: u32,
    height: u32,
    bgra: Vec<u8>,
}
struct SharedImage {
    image: Arc<Image>,
    references: usize,
}
struct Manager {
    contexts: BTreeMap<u64, Arc<Context>>,
    images: BTreeMap<u64, SharedImage>,
    resident_images: Vec<Weak<Image>>,
    next_context: u64,
    next_image: u64,
    owner: u64,
    accepting: bool,
}
impl Default for Manager {
    fn default() -> Self {
        Self {
            contexts: BTreeMap::new(),
            images: BTreeMap::new(),
            resident_images: Vec::new(),
            next_context: 1,
            next_image: 1,
            owner: 0,
            accepting: true,
        }
    }
}
static MANAGER: OnceLock<Mutex<Manager>> = OnceLock::new();
// Serializes monitor creation against final shutdown so rejected context
// creation cannot restart a monitor after its library lifecycle has ended.
static LIFECYCLE: Mutex<()> = Mutex::new(());
static GENERATION: AtomicU64 = AtomicU64::new(0);
static MONITOR_STOP: AtomicBool = AtomicBool::new(false);
static MONITOR: Mutex<Option<JoinHandle<()>>> = Mutex::new(None);
// The token remains allocated until sp_record_stop has drained callbacks.
struct RecordingSession {
    id: u64,
    _token: Box<Weak<Context>>,
}
static RECORD_SESSION: Mutex<Option<RecordingSession>> = Mutex::new(None);
fn manager() -> &'static Mutex<Manager> {
    MANAGER.get_or_init(|| Mutex::new(Manager::default()))
}
fn context(id: u64) -> Result<Arc<Context>> {
    lock(manager())
        .contexts
        .get(&id)
        .cloned()
        .ok_or_else(|| "The macro context does not exist".into())
}
fn image(id: u64) -> Result<Arc<Image>> {
    lock(manager())
        .images
        .get(&id)
        .map(|entry| entry.image.clone())
        .ok_or_else(|| "The image template does not exist".into())
}
fn ensure_live(data: &Data) -> Result<()> {
    if data.removed {
        Err("The macro context does not exist".into())
    } else {
        Ok(())
    }
}
fn claim(id: u64) -> Result<()> {
    let mut manager = lock(manager());
    if !manager.accepting {
        return Err("The native macro runtime is shutting down".into());
    }
    if manager.owner != 0 && manager.owner != id {
        return Err(
            "Another focused macro owns the keyboard and mouse. Pause or stop it first.".into(),
        );
    }
    manager.owner = id;
    Ok(())
}
fn relinquish(id: u64) {
    let mut manager = lock(manager());
    if manager.owner == id {
        manager.owner = 0;
    }
}
fn has_delivered(data: &Data) -> bool {
    !data.delivered_keys.is_empty() || !data.delivered_buttons.is_empty()
}
fn validate_focus(target: SMTarget) -> Result<()> {
    let info = platform::inspect(target)?;
    if info.exists == 0 {
        return Err("The target window closed. The macro stopped.".into());
    }
    if info.window != target.window {
        return Err("The target window changed. The macro stopped.".into());
    }
    if info.focused == 0 || info.minimized != 0 {
        return Err(
            "The target lost foreground focus. The macro stopped and released its inputs.".into(),
        );
    }
    Ok(())
}
fn event(action: &SMAction) -> SPInputEvent {
    SPInputEvent {
        kind: action.kind,
        key: action.code,
        x: action.x as f64,
        y: action.y as f64,
        button: action.code.saturating_sub(1),
        scroll_x: action.x,
        scroll_y: action.y,
        ..Default::default()
    }
}
fn release_inputs(target: SMTarget, data: &mut Data, clear_logical: bool) -> Result<()> {
    let mut failure = None;
    for key in data.delivered_keys.clone() {
        let release = SPInputEvent {
            kind: 2,
            key,
            ..Default::default()
        };
        match platform::send(target, &release, true) {
            Ok(()) => {
                data.delivered_keys.remove(&key);
            }
            Err(error) => failure = Some(error),
        }
    }
    for button in data.delivered_buttons.clone() {
        let release = SPInputEvent {
            kind: 5,
            button: button - 1,
            x: data.cursor_x as f64,
            y: data.cursor_y as f64,
            ..Default::default()
        };
        match platform::send(target, &release, true) {
            Ok(()) => {
                data.delivered_buttons.remove(&button);
            }
            Err(error) => failure = Some(error),
        }
    }
    if clear_logical {
        data.logical_keys.clear();
        data.logical_buttons.clear();
    }
    if let Some(error) = failure {
        data.message = format!("Input release failed: {error}");
        Err(data.message.clone())
    } else {
        Ok(())
    }
}
fn restore_inputs(target: SMTarget, data: &mut Data) -> Result<()> {
    validate_focus(target)?;
    // Restore modifiers before ordinary keys, preserving paused chords.
    for modifiers in [true, false] {
        for key in data.logical_keys.clone() {
            if (key >= 0xe0) != modifiers {
                continue;
            }
            platform::send(
                target,
                &SPInputEvent {
                    kind: 1,
                    key,
                    ..Default::default()
                },
                false,
            )?;
            data.delivered_keys.insert(key);
        }
    }
    for button in data.logical_buttons.clone() {
        platform::send(
            target,
            &SPInputEvent {
                kind: 4,
                button: button - 1,
                x: data.cursor_x as f64,
                y: data.cursor_y as f64,
                ..Default::default()
            },
            false,
        )?;
        data.delivered_buttons.insert(button);
    }
    data.restore = false;
    Ok(())
}
fn active<'a>(
    context: &'a Context,
    mut data: MutexGuard<'a, Data>,
) -> Result<MutexGuard<'a, Data>> {
    while !data.cancel && data.state == PAUSED {
        // Paused workers still inspect physical emergency state, but don't
        // restore any keys until ownership and Resume have been confirmed.
        if platform::emergency() || data.generation != GENERATION.load(Ordering::SeqCst) {
            data.cancel = true;
            break;
        }
        data = context
            .changed
            .wait_timeout(data, Duration::from_millis(20))
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .0;
    }
    if data.cancel {
        return Err("Cancelled".into());
    }
    if platform::emergency() || data.generation != GENERATION.load(Ordering::SeqCst) {
        data.cancel = true;
        return Err("Cancelled".into());
    }
    validate_focus(context.target)?;
    if data.restore {
        restore_inputs(context.target, &mut data)?;
    }
    Ok(data)
}
/// Countdown advances only while active. Small interruptible slices bound
/// cancellation/focus-loss latency even during long configured delays.
fn wait(context: &Context, duration: Duration) -> Result<()> {
    let mut remaining = duration;
    let mut data = lock(&context.data);
    loop {
        data = active(context, data)?;
        if remaining.is_zero() {
            return Ok(());
        }
        let slice = remaining.min(Duration::from_millis(20));
        let began = Instant::now();
        data = context
            .changed
            .wait_timeout_while(data, slice, |data| !data.cancel && data.state != PAUSED)
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .0;
        remaining = remaining.saturating_sub(began.elapsed().min(slice));
    }
}
fn apply(context: &Context, data: &mut Data, action: SMAction) -> Result<()> {
    validate_focus(context.target)?;
    platform::send(context.target, &event(&action), false)?;
    data.dispatched += 1;
    match action.kind {
        1 => {
            data.logical_keys.insert(action.code);
            data.delivered_keys.insert(action.code);
        }
        2 => {
            data.logical_keys.remove(&action.code);
            data.delivered_keys.remove(&action.code);
        }
        4 => {
            data.logical_buttons.insert(action.code);
            data.delivered_buttons.insert(action.code);
        }
        5 => {
            data.logical_buttons.remove(&action.code);
            data.delivered_buttons.remove(&action.code);
        }
        _ => {}
    }
    if matches!(action.kind, 3..=5) {
        data.cursor_x = action.x;
        data.cursor_y = action.y;
    }
    Ok(())
}
struct Plan {
    actions: Vec<SMAction>,
    images: BTreeMap<u64, Arc<Image>>,
    loops: u32,
    speed: f64,
}
fn validate_actions(actions: Vec<SMAction>, loops: u32, speed: f64) -> Result<Plan> {
    if actions.is_empty() || actions.len() > MAX_ACTIONS {
        return Err("A macro needs between 1 and 100000 actions".into());
    }
    if !speed.is_finite() || !(0.1..=10.0).contains(&speed) {
        return Err("Playback speed must be between 0.1 and 10".into());
    }
    let mut images = BTreeMap::new();
    for (index, action) in actions.iter().enumerate() {
        if action.kind > 8
            || action.delay_ms > MAX_DURATION_MS
            || action.duration_ms > MAX_DURATION_MS
        {
            return Err("The macro contains an invalid action or duration".into());
        }
        if (action.kind == 8 && action.reserved > 1) || (action.kind != 8 && action.reserved != 0) {
            return Err("The action contains unsupported conditional flags".into());
        }
        if matches!(action.kind, 1 | 2) && !(4..=0xe7).contains(&action.code) {
            return Err("The key must be a physical USB HID keyboard usage".into());
        }
        if matches!(action.kind, 4 | 5) && !(1..=3).contains(&action.code) {
            return Err("Choose the left, right, or middle mouse button".into());
        }
        if matches!(action.kind, 7 | 8) {
            if !action.threshold.is_finite() || !(0.0..=1.0).contains(&action.threshold) {
                return Err("Image confidence must be between zero and one".into());
            }
            images.insert(action.template_id, image(action.template_id)?);
            if action.kind == 7 && action.duration_ms == 0 {
                return Err("An image wait needs a positive timeout".into());
            }
            if action.skip_count as usize > actions.len() - index - 1 {
                return Err("The conditional image branch is outside the macro".into());
            }
        }
    }
    Ok(Plan {
        actions,
        images,
        loops,
        speed,
    })
}
fn match_image(frame: &platform::Captured, image: &Image, x: i32, y: i32) -> Result<f64> {
    if x < 0
        || y < 0
        || x as u64 + image.width as u64 > frame.metadata.width as u64
        || y as u64 + image.height as u64 > frame.metadata.height as u64
    {
        return Err("The image region is outside the captured window".into());
    }
    let step = (image.width.max(image.height) / 256).max(1) as usize;
    let mut difference = 0u64;
    let mut channels = 0u64;
    for row in (0..image.height as usize).step_by(step) {
        for column in (0..image.width as usize).step_by(step) {
            let actual =
                (row + y as usize) * frame.metadata.stride as usize + (x as usize + column) * 4;
            let expected = (row * image.width as usize + column) * 4;
            for channel in 0..3 {
                difference +=
                    frame.pixels[actual + channel].abs_diff(image.bgra[expected + channel]) as u64;
                channels += 1;
            }
        }
    }
    Ok(1.0 - difference as f64 / (channels as f64 * 255.0))
}
fn score(context: &Context, plan: &Plan, action: SMAction) -> Result<f64> {
    let frame = platform::capture(context.target)?;
    // Check cancellation/focus again after acquisition before making a branch.
    wait(context, Duration::ZERO)?;
    match_image(
        &frame,
        &plan.images[&action.template_id],
        action.x,
        action.y,
    )
}
fn playback(context: &Context, plan: Plan) -> Result<()> {
    let scaled = |ms: u32| Duration::from_micros((ms as f64 * 1000.0 / plan.speed) as u64);
    loop {
        let mut index = 0;
        while index < plan.actions.len() {
            let action = plan.actions[index];
            lock(&context.data).index = index as u32;
            wait(context, scaled(action.delay_ms))?;
            match action.kind {
                0 => wait(context, scaled(action.duration_ms))?,
                7 => {
                    // Timeout counts active acquisition/poll time, excluding
                    // pauses; image timeouts keep their configured real units.
                    let mut remaining = Duration::from_millis(action.duration_ms as u64);
                    loop {
                        wait(context, Duration::ZERO)?;
                        let began = Instant::now();
                        if score(context, &plan, action)? >= action.threshold {
                            break;
                        }
                        remaining = remaining.saturating_sub(began.elapsed());
                        if remaining.is_zero() {
                            return Err(
                                "The expected image did not appear before the configured timeout"
                                    .into(),
                            );
                        }
                        let poll = remaining.min(Duration::from_millis(100));
                        wait(context, poll)?;
                        remaining = remaining.saturating_sub(poll);
                        if remaining.is_zero() {
                            return Err(
                                "The expected image did not appear before the configured timeout"
                                    .into(),
                            );
                        }
                    }
                }
                8 => {
                    let matched = score(context, &plan, action)? >= action.threshold;
                    if if action.reserved & 1 != 0 {
                        matched
                    } else {
                        !matched
                    } {
                        index += action.skip_count as usize;
                    }
                }
                _ => {
                    let mut data = active(context, lock(&context.data))?;
                    apply(context, &mut data, action)?;
                }
            }
            index += 1;
        }
        {
            let mut data = active(context, lock(&context.data))?;
            release_inputs(context.target, &mut data, true)?;
            data.completed_loops += 1;
            if plan.loops != 0 && data.completed_loops >= plan.loops as u64 {
                return Ok(());
            }
        }
        wait(context, Duration::from_millis(1))?;
    }
}
fn finish(context: &Context, result: Result<()>) {
    let released;
    {
        let mut data = lock(&context.data);
        released = release_inputs(context.target, &mut data, true).is_ok();
        data.elapsed_us = Some(platform::now().saturating_sub(data.started_us));
        if !released {
            data.state = ERROR;
        } else if data.cancel {
            data.state = STOPPED;
        } else if let Err(error) = result {
            data.state = ERROR;
            data.message = error;
        } else {
            data.state = COMPLETED;
        }
        // Keep state and global ownership changes atomic with respect to a
        // later start on this context and a competing Resume.
        if released {
            relinquish(context.id);
        }
    }
}
fn join_worker(context: &Context) -> Result<()> {
    if let Some(worker) = lock(&context.worker).take() {
        if worker.join().is_err() {
            return Err("The native macro worker stopped unexpectedly".into());
        }
    }
    Ok(())
}
fn start_monitor() -> Result<()> {
    let mut monitor = lock(&MONITOR);
    if monitor.is_some() {
        return Ok(());
    }
    MONITOR_STOP.store(false, Ordering::SeqCst);
    *monitor = Some(
        thread::Builder::new()
            .name("sentra-emergency".into())
            .spawn(|| {
                while !MONITOR_STOP.load(Ordering::SeqCst) {
                    let active = {
                        let manager = lock(manager());
                        manager.contexts.get(&manager.owner).cloned()
                    };
                    if platform::emergency() {
                        emergency_stop();
                    } else if let Some(active) = active {
                        if lock(&active.data).state == RECORDING
                            && validate_focus(active.target).is_err()
                        {
                            stop_context(&active);
                        }
                    }
                    thread::sleep(Duration::from_millis(20));
                }
            })
            .map_err(|error| format!("The emergency monitor could not start: {error}"))?,
    );
    Ok(())
}
pub(crate) fn create(mut target: SMTarget) -> Result<u64> {
    let _lifecycle = lock(&LIFECYCLE);
    if !lock(manager()).accepting {
        return Err("The native macro runtime is shutting down".into());
    }
    if target.pid <= 0 {
        return Err("Select a running Roblox process".into());
    }
    let info = platform::inspect(target)?;
    if info.exists == 0 || info.window == 0 {
        return Err("The selected process has no available window".into());
    }
    target.window = info.window;
    target.reserved = 0;
    start_monitor()?;
    let mut manager = lock(manager());
    if !manager.accepting {
        return Err("The native macro runtime is shutting down".into());
    }
    if manager.contexts.len() >= 64 {
        return Err("Too many macro contexts".into());
    }
    let id = manager.next_context;
    manager.next_context = manager
        .next_context
        .checked_add(1)
        .ok_or("The context identifier space is exhausted")?;
    manager.contexts.insert(
        id,
        Arc::new(Context {
            id,
            target,
            operation: Mutex::new(()),
            data: Mutex::new(Data::default()),
            changed: Condvar::new(),
            worker: Mutex::new(None),
        }),
    );
    Ok(id)
}
pub(crate) fn focus(id: u64) -> Result<()> {
    let generation = GENERATION.load(Ordering::SeqCst);
    let _lifecycle = lock(&LIFECYCLE);
    let context = context(id)?;
    let _operation = lock(&context.operation);
    ensure_live(&lock(&context.data))?;
    // Reserve the existing foreground owner during activation, so a concurrent
    // start cannot acquire input ownership halfway through a focus operation.
    struct Reservation {
        id: u64,
        temporary: bool,
    }
    impl Drop for Reservation {
        fn drop(&mut self) {
            if self.temporary {
                relinquish(self.id);
            }
        }
    }
    let _reservation = {
        let mut manager = lock(manager());
        if !manager.accepting {
            return Err("The native macro runtime is shutting down".into());
        }
        if manager.owner != 0 && manager.owner != id {
            return Err(
                "Another focused macro owns the keyboard and mouse. Pause or stop it first.".into(),
            );
        }
        let temporary = manager.owner == 0;
        manager.owner = id;
        Reservation { id, temporary }
    };
    if GENERATION.load(Ordering::SeqCst) != generation || platform::emergency() {
        return Err("Window focus was cancelled by Emergency Stop".into());
    }
    platform::focus(context.target)?;
    if GENERATION.load(Ordering::SeqCst) != generation || platform::emergency() {
        return Err("Window focus was cancelled by Emergency Stop".into());
    }
    validate_focus(context.target)
}
pub(crate) fn start(id: u64, actions: Vec<SMAction>, loops: u32, speed: f64) -> Result<()> {
    let generation = GENERATION.load(Ordering::SeqCst);
    let plan = validate_actions(actions, loops, speed)?;
    let context = context(id)?;
    let _operation = lock(&context.operation);
    {
        let data = lock(&context.data);
        ensure_live(&data)?;
        if matches!(data.state, RUNNING | PAUSED | RECORDING) {
            return Err("Stop the current macro or recording before starting another".into());
        }
        if has_delivered(&data) {
            return Err(
                "Previous input cleanup failed. Release all keys before starting again.".into(),
            );
        }
    }
    join_worker(&context)?;
    let capability = platform::capabilities(false)?;
    if capability.focused_input == 0 {
        return Err("Native input permission is required before playback".into());
    }
    if capability.input_monitoring_permission == 0 || capability.emergency_hook == 0 {
        return Err(
            "Input Monitoring permission is required for the global emergency stop before playback"
                .into(),
        );
    }
    validate_focus(context.target)?;
    let mut data = lock(&context.data);
    claim(id)?;
    if GENERATION.load(Ordering::SeqCst) != generation || platform::emergency() {
        relinquish(id);
        return Err("Macro start was cancelled by Emergency Stop".into());
    }
    data.cancel = false;
    data.restore = false;
    data.generation = generation;
    data.index = 0;
    data.completed_loops = 0;
    data.dispatched = 0;
    data.started_us = platform::now();
    data.elapsed_us = None;
    data.message.clear();
    data.state = RUNNING;
    let current = context.clone();
    match thread::Builder::new()
        .name(format!("sentra-macro-{id}"))
        .spawn(move || {
            let result =
                std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| playback(&current, plan)))
                    .unwrap_or_else(|_| Err("The native macro worker stopped unexpectedly".into()));
            finish(&current, result);
        }) {
        Ok(worker) => *lock(&context.worker) = Some(worker),
        Err(error) => {
            data.cancel = true;
            data.state = ERROR;
            data.message = format!("The native worker could not be created: {error}");
            relinquish(id);
            return Err(data.message.clone());
        }
    }
    Ok(())
}
fn stop_recording(id: u64) {
    let mut session = lock(&RECORD_SESSION);
    if session.as_ref().is_some_and(|session| session.id == id) {
        platform::record_stop();
        session.take();
    }
}
fn finalize_recording(data: &mut Data) {
    if data.recording_finalized || !data.had_recording {
        return;
    }
    data.recording_finalized = true;
    let mut keys = BTreeSet::new();
    let mut buttons = BTreeSet::new();
    for action in &data.recording {
        match action.kind {
            1 => {
                keys.insert(action.code);
            }
            2 => {
                keys.remove(&action.code);
            }
            4 => {
                buttons.insert(action.code);
            }
            5 => {
                buttons.remove(&action.code);
            }
            _ => {}
        }
    }
    let now = platform::now();
    let mut delay_ms =
        (now.saturating_sub(data.last_recorded_us) / 1000).min(MAX_DURATION_MS as u64) as u32;
    for (kind, held) in [(2, keys), (5, buttons)] {
        for code in held {
            if data.recording.len() == MAX_ACTIONS {
                data.message = "Recording reached its action limit".into();
                break;
            }
            data.recording.push(SMAction {
                kind,
                code,
                x: data.cursor_x,
                y: data.cursor_y,
                delay_ms,
                ..Default::default()
            });
            delay_ms = 0;
        }
    }
    data.elapsed_us = Some(now.saturating_sub(data.started_us));
}
fn stop_context(context: &Context) {
    {
        let mut data = lock(&context.data);
        if data.state == RECORDING {
            finalize_recording(&mut data);
        }
        data.cancel = true;
        data.state = STOPPED;
        data.recording_stopped = true;
        data.restore = false;
        if release_inputs(context.target, &mut data, true).is_err() {
            data.state = ERROR;
        }
        if !has_delivered(&data) {
            relinquish(context.id);
        }
        if data.elapsed_us.is_none() {
            data.elapsed_us = Some(platform::now().saturating_sub(data.started_us));
        }
        context.changed.notify_all();
    }
    stop_recording(context.id);
}
pub(crate) fn control(id: u64, command: u32) -> Result<()> {
    let generation = GENERATION.load(Ordering::SeqCst);
    let context = context(id)?;
    let _operation = lock(&context.operation);
    ensure_live(&lock(&context.data))?;
    if command == 3 {
        stop_context(&context);
        join_worker(&context)?;
        return if has_delivered(&lock(&context.data)) {
            Err("Some held inputs could not be released. Retry Release all keys.".into())
        } else {
            Ok(())
        };
    }
    let mut data = lock(&context.data);
    match command {
        1 => {
            if data.state != RUNNING {
                return Err("Only a running macro can be paused".into());
            }
            data.state = PAUSED;
            let released = release_inputs(context.target, &mut data, false);
            context.changed.notify_all();
            released?;
            relinquish(id);
        }
        2 => {
            if data.state != PAUSED {
                return Err("Only a paused macro can be resumed".into());
            }
            if has_delivered(&data) {
                return Err("Input cleanup failed. Release all keys before resuming.".into());
            }
            validate_focus(context.target)?;
            let capability = platform::capabilities(false)?;
            if capability.focused_input == 0
                || capability.emergency_hook == 0
                || capability.input_monitoring_permission == 0
            {
                return Err(
                    "Native input and Input Monitoring permissions are required before resuming"
                        .into(),
                );
            }
            claim(id)?;
            if GENERATION.load(Ordering::SeqCst) != generation || platform::emergency() {
                relinquish(id);
                return Err("Macro resume was cancelled by Emergency Stop".into());
            }
            data.restore = true;
            data.state = RUNNING;
        }
        4 => {
            if data.state == RECORDING {
                return Err("Stop recording before releasing playback inputs".into());
            }
            if data.state == RUNNING {
                data.state = PAUSED;
            }
            data.restore = false;
            let released = release_inputs(context.target, &mut data, true);
            context.changed.notify_all();
            released?;
            relinquish(id);
        }
        _ => return Err("Unknown macro control".into()),
    }
    context.changed.notify_all();
    Ok(())
}
pub(crate) fn emergency_stop() {
    GENERATION.fetch_add(1, Ordering::SeqCst);
    let snapshot: Vec<_> = lock(manager()).contexts.values().cloned().collect();
    for context in snapshot {
        stop_context(&context);
    }
}
pub(crate) fn destroy(id: u64) -> Result<()> {
    let context = context(id)?;
    let _operation = lock(&context.operation);
    ensure_live(&lock(&context.data))?;
    stop_context(&context);
    join_worker(&context)?;
    let mut data = lock(&context.data);
    if has_delivered(&data) {
        return Err("Input cleanup failed. Release all keys before removing this context.".into());
    }
    data.removed = true;
    lock(manager()).contexts.remove(&id);
    Ok(())
}
pub(crate) fn shutdown() {
    let _lifecycle = lock(&LIFECYCLE);
    lock(manager()).accepting = false;
    MONITOR_STOP.store(true, Ordering::SeqCst);
    emergency_stop();
    if let Some(monitor) = lock(&MONITOR).take() {
        let _ = monitor.join();
    }
    let snapshot: Vec<_> = lock(manager()).contexts.values().cloned().collect();
    for context in snapshot {
        let _operation = lock(&context.operation);
        let _ = join_worker(&context);
        let mut data = lock(&context.data);
        // Failed releases retain both their context and global input ownership.
        // A caller can explicitly retry Release all keys before unloading.
        if !has_delivered(&data) {
            data.removed = true;
            lock(manager()).contexts.remove(&context.id);
        }
    }
    let mut manager = lock(manager());
    manager.images.clear();
    manager
        .resident_images
        .retain(|image| image.strong_count() != 0);
    drop(manager);
    platform::shutdown();
}
pub(crate) fn status(id: u64) -> Result<SMStatus> {
    let context = context(id)?;
    let info = platform::inspect(context.target)?;
    let data = lock(&context.data);
    ensure_live(&data)?;
    let mut out = SMStatus {
        context_id: id,
        target: context.target,
        state: data.state,
        action_index: data.index,
        completed_loops: data.completed_loops,
        dispatched_events: data.dispatched,
        elapsed_ms: data
            .elapsed_us
            .unwrap_or_else(|| platform::now().saturating_sub(data.started_us))
            / 1000,
        held_keys: data.delivered_keys.len() as u32,
        held_buttons: data.delivered_buttons.len() as u32,
        cursor_x: data.cursor_x,
        cursor_y: data.cursor_y,
        focused: info.focused,
        minimized: info.minimized,
        exists: info.exists,
        recording_actions: data.recording.len() as u32,
        width: info.width,
        height: info.height,
        ..Default::default()
    };
    crate::copy_text(&mut out.message, &data.message);
    Ok(out)
}
unsafe extern "C" fn recorded(opaque: *mut c_void, event: *const SPInputEvent) {
    // No panic may cross the C callback boundary. A Weak reference avoids a
    // context cycle; the session token outlives every drained OS callback.
    let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        if opaque.is_null() || event.is_null() {
            return;
        }
        let weak = &*opaque.cast::<Weak<Context>>();
        let Some(context) = weak.upgrade() else {
            return;
        };
        let event = *event;
        if !(1..=6).contains(&event.kind)
            || (matches!(event.kind, 1 | 2) && !(4..=0xe7).contains(&event.key))
            || (matches!(event.kind, 4 | 5) && event.button > 2)
            || !event.x.is_finite()
            || !event.y.is_finite()
        {
            return;
        }
        if validate_focus(context.target).is_err() {
            return;
        }
        let mut data = lock(&context.data);
        if data.state != RECORDING || data.recording_stopped || data.cancel {
            return;
        }
        if data.generation != GENERATION.load(Ordering::SeqCst) || platform::emergency() {
            data.recording_stopped = true;
            return;
        }
        if data.recording.len() >= MAX_ACTIONS - 512 {
            data.message = "Recording reached its action limit. Stop and save it.".into();
            data.recording_stopped = true;
            return;
        }
        let time = if event.timestamp_us == 0 {
            platform::now()
        } else {
            event.timestamp_us
        };
        let action = SMAction {
            kind: event.kind,
            code: if matches!(event.kind, 1 | 2) {
                event.key
            } else {
                event.button + 1
            },
            x: if event.kind == 6 {
                event.scroll_x
            } else {
                event.x as i32
            },
            y: if event.kind == 6 {
                event.scroll_y
            } else {
                event.y as i32
            },
            delay_ms: (time.saturating_sub(data.last_recorded_us) / 1000)
                .min(MAX_DURATION_MS as u64) as u32,
            ..Default::default()
        };
        data.last_recorded_us = time.max(data.last_recorded_us);
        data.recording.push(action);
        if matches!(event.kind, 3..=5) {
            data.cursor_x = action.x;
            data.cursor_y = action.y;
        }
    }));
}
pub(crate) fn record_begin(id: u64) -> Result<()> {
    let generation = GENERATION.load(Ordering::SeqCst);
    let context = context(id)?;
    let _operation = lock(&context.operation);
    {
        let data = lock(&context.data);
        ensure_live(&data)?;
        if matches!(data.state, RUNNING | PAUSED | RECORDING) {
            return Err("Stop playback or the current recording first".into());
        }
        if has_delivered(&data) {
            return Err("Previous input cleanup failed. Release all keys before recording.".into());
        }
    }
    join_worker(&context)?;
    validate_focus(context.target)?;
    let capability = platform::capabilities(false)?;
    if capability.recording == 0
        || capability.input_monitoring_permission == 0
        || capability.emergency_hook == 0
    {
        return Err("Native recording and Input Monitoring permissions are required".into());
    }
    let mut session = lock(&RECORD_SESSION);
    if session.is_some() {
        return Err("Another context is recording".into());
    }
    {
        let mut data = lock(&context.data);
        claim(id)?;
        if GENERATION.load(Ordering::SeqCst) != generation || platform::emergency() {
            relinquish(id);
            return Err("Recording start was cancelled by Emergency Stop".into());
        }
        data.recording.clear();
        data.cancel = false;
        data.generation = generation;
        data.had_recording = true;
        data.recording_stopped = false;
        data.recording_finalized = false;
        data.started_us = platform::now();
        data.last_recorded_us = data.started_us;
        data.elapsed_us = None;
        data.message.clear();
        data.state = RECORDING;
    }
    let mut token = Box::new(Arc::downgrade(&context));
    let result = platform::record_begin(
        context.target,
        recorded,
        (&mut *token as *mut Weak<Context>).cast(),
    );
    let mut data = lock(&context.data);
    if result.is_err()
        || data.cancel
        || data.state != RECORDING
        || GENERATION.load(Ordering::SeqCst) != generation
    {
        // Do not hold the context lock while draining in-flight callbacks.
        let error = result
            .err()
            .unwrap_or_else(|| "Recording was cancelled".into());
        data.recording_stopped = true;
        data.cancel = true;
        data.state = STOPPED;
        finalize_recording(&mut data);
        drop(data);
        platform::record_stop();
        relinquish(id);
        return Err(error);
    }
    *session = Some(RecordingSession { id, _token: token });
    Ok(())
}
pub(crate) fn record_end(id: u64) -> Result<Vec<SMAction>> {
    let context = context(id)?;
    let _operation = lock(&context.operation);
    {
        let mut data = lock(&context.data);
        ensure_live(&data)?;
        if !data.had_recording {
            return Err("This context has no recording".into());
        }
        if matches!(data.state, RUNNING | PAUSED) {
            return Err("Stop playback before retrieving a recording".into());
        }
        data.recording_stopped = true;
        finalize_recording(&mut data);
        if data.state == RECORDING {
            data.state = STOPPED;
        }
    }
    stop_recording(id);
    let data = lock(&context.data);
    if !has_delivered(&data) {
        relinquish(id);
    }
    Ok(data.recording.clone())
}
pub(crate) fn capture(id: u64) -> Result<platform::Captured> {
    let context = context(id)?;
    ensure_live(&lock(&context.data))?;
    platform::capture(context.target)
}
pub(crate) fn query_capture(id: u64) -> Result<(SMFrame, usize)> {
    let context = context(id)?;
    ensure_live(&lock(&context.data))?;
    platform::query_capture(context.target)
}
pub(crate) fn template_create(bgra: &[u8], width: u32, height: u32, stride: u32) -> Result<u64> {
    let mut compact = Vec::with_capacity(width as usize * height as usize * 4);
    for row in 0..height as usize {
        let begin = row * stride as usize;
        compact.extend_from_slice(&bgra[begin..begin + width as usize * 4]);
    }
    let mut manager = lock(manager());
    if !manager.accepting {
        return Err("The native macro runtime is shutting down".into());
    }
    for (id, entry) in &mut manager.images {
        if entry.image.width == width && entry.image.height == height && entry.image.bgra == compact
        {
            entry.references = entry
                .references
                .checked_add(1)
                .ok_or("Too many image-template references")?;
            return Ok(*id);
        }
    }
    // Deleted handles can remain resident in an executing plan. Include those
    // Arcs in the budget until the worker has actually released their pixels.
    manager
        .resident_images
        .retain(|image| image.strong_count() != 0);
    let resident_bytes: usize = manager
        .resident_images
        .iter()
        .filter_map(Weak::upgrade)
        .map(|image| image.bgra.len())
        .sum();
    if manager.resident_images.len() >= 128 || resident_bytes + compact.len() > MAX_TEMPLATE_BYTES {
        return Err("The shared image-template memory budget is full".into());
    }
    let id = manager.next_image;
    manager.next_image = manager
        .next_image
        .checked_add(1)
        .ok_or("The template identifier space is exhausted")?;
    let image = Arc::new(Image {
        width,
        height,
        bgra: compact,
    });
    manager.resident_images.push(Arc::downgrade(&image));
    manager.images.insert(
        id,
        SharedImage {
            image,
            references: 1,
        },
    );
    Ok(id)
}
pub(crate) fn template_destroy(id: u64) {
    let mut manager = lock(manager());
    if let Some(entry) = manager.images.get_mut(&id) {
        entry.references -= 1;
        if entry.references != 0 {
            return;
        }
    }
    manager.images.remove(&id);
}
pub(crate) fn template_match(id: u64, template: u64, x: i32, y: i32) -> Result<(f64, SMFrame)> {
    let context = context(id)?;
    ensure_live(&lock(&context.data))?;
    let image = image(template)?;
    let frame = platform::capture(context.target)?;
    Ok((match_image(&frame, &image, x, y)?, frame.metadata))
}

#[cfg(test)]
pub(crate) fn reset_tests() {
    shutdown();
    *lock(manager()) = Manager::default();
    MONITOR_STOP.store(false, Ordering::SeqCst);
}
