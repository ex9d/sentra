use crate::error::{AppError, Result};
use serde::{Deserialize, Serialize};
use sysinfo::{Pid, ProcessesToUpdate, Signal, System};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessInfo {
    pub pid: u32,
    pub started_at: u64,
    pub name: String,
    pub executable: String,
    pub cpu_percent: f32,
    pub memory_bytes: u64,
}

pub struct ProcessManager {
    system: System,
}

impl Default for ProcessManager {
    fn default() -> Self {
        Self {
            system: System::new(),
        }
    }
}

impl ProcessManager {
    pub fn snapshot(&mut self) -> Vec<ProcessInfo> {
        self.system.refresh_processes(ProcessesToUpdate::All, true);
        let cores = std::thread::available_parallelism().map_or(1, |cores| cores.get()) as f32;
        let mut processes: Vec<_> = self
            .system
            .processes()
            .values()
            .filter(|process| is_roblox_player(&process.name().to_string_lossy()))
            .map(|process| ProcessInfo {
                pid: process.pid().as_u32(),
                started_at: process.start_time(),
                name: process.name().to_string_lossy().into(),
                executable: process
                    .exe()
                    .map(|path| path.to_string_lossy().into_owned())
                    .unwrap_or_default(),
                cpu_percent: (process.cpu_usage() / cores).clamp(0.0, 100.0),
                memory_bytes: process.memory(),
            })
            .collect();
        processes.sort_by_key(|process| process.pid);
        processes
    }

    pub fn verify(&mut self, expected: &ProcessInfo) -> Result<()> {
        let current = self
            .snapshot()
            .into_iter()
            .find(|process| process.pid == expected.pid)
            .ok_or_else(|| {
                AppError::InvalidInput("The Roblox process has already exited".into())
            })?;
        if expected.started_at == 0
            || current.started_at != expected.started_at
            || current.executable != expected.executable
        {
            return Err(AppError::PermissionDenied(
                "The process identity changed; no action was taken".into(),
            ));
        }
        Ok(())
    }

    pub fn terminate(&mut self, expected: &ProcessInfo) -> Result<()> {
        self.verify(expected)?;
        let process = self
            .system
            .process(Pid::from_u32(expected.pid))
            .ok_or_else(|| AppError::InvalidInput("Process no longer exists".into()))?;
        if !process
            .kill_with(Signal::Term)
            .unwrap_or_else(|| process.kill())
        {
            return Err(AppError::PermissionDenied(
                "The operating system refused to close this Roblox process".into(),
            ));
        }
        Ok(())
    }
}

pub fn is_roblox_player(name: &str) -> bool {
    matches!(
        name.to_ascii_lowercase().as_str(),
        "robloxplayerbeta.exe"
            | "robloxplayer.exe"
            | "robloxplayer"
            | "robloxplayerbeta"
            | "roblox"
    )
}

#[derive(Default)]
pub struct MultiInstance {
    #[cfg(windows)]
    handle: Option<usize>,
}

impl MultiInstance {
    pub fn enable(&mut self, method: &str, processes: &[ProcessInfo]) -> Result<()> {
        if !["mutex", "handle64"].contains(&method) {
            return Err(AppError::InvalidInput(
                "Unknown multi-instance method".into(),
            ));
        }
        #[cfg(not(windows))]
        let _ = processes;
        #[cfg(windows)]
        {
            use windows::Win32::System::Threading::CreateMutexW;
            use windows::core::HSTRING;
            if self.handle.is_none() {
                let name = HSTRING::from("ROBLOX_singletonEvent");
                let first = unsafe { CreateMutexW(None, false, &name) };
                let handle = if first.is_err() && method == "handle64" {
                    super::singleton::release_player_events(processes)?;
                    unsafe { CreateMutexW(None, false, &name) }
                } else { first }
                    .map_err(|_| AppError::PermissionDenied("Close existing Roblox clients, including their tray icons, or choose Handle takeover in Settings before enabling multi-instance.".into()))?;
                self.handle = Some(handle.0 as usize);
            }
        }
        Ok(())
    }
}

#[cfg(windows)]
impl Drop for MultiInstance {
    fn drop(&mut self) {
        if let Some(handle) = self.handle.take() {
            unsafe {
                let _ = windows::Win32::Foundation::CloseHandle(
                    windows::Win32::Foundation::HANDLE(handle as *mut _),
                );
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_actual_player_names_are_manageable() {
        assert!(is_roblox_player("RobloxPlayerBeta.exe"));
        assert!(is_roblox_player("RobloxPlayer"));
        assert!(!is_roblox_player("RobloxCrashHandler.exe"));
        assert!(!is_roblox_player("RobloxStudioBeta.exe"));
        assert!(!is_roblox_player("not-RobloxPlayer.exe"));
    }
}
