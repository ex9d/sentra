use super::processes::{ProcessInfo, ProcessManager};
use crate::error::{AppError, Result};
use std::ffi::c_void;
use windows::Win32::Foundation::{
    CompareObjectHandles, DUPLICATE_CLOSE_SOURCE, DUPLICATE_SAME_ACCESS, DuplicateHandle, HANDLE,
};
use windows::Win32::System::Threading::{
    GetCurrentProcess, OpenEventW, OpenProcess, PROCESS_DUP_HANDLE, SYNCHRONIZATION_SYNCHRONIZE,
};
use windows::core::{HSTRING, Owned};

#[repr(C)]
#[derive(Clone, Copy)]
struct Entry {
    object: usize,
    pid: usize,
    handle: usize,
    access: u32,
    backtrace: u16,
    kind: u16,
    attributes: u32,
    reserved: u32,
}

#[link(name = "ntdll")]
unsafe extern "system" {
    fn NtQuerySystemInformation(
        class: u32,
        data: *mut c_void,
        length: u32,
        returned: *mut u32,
    ) -> i32;
}

fn entries() -> Result<Vec<Entry>> {
    let mut buffer = vec![0u8; 1024 * 1024];
    loop {
        let mut needed = 0;
        let status = unsafe {
            NtQuerySystemInformation(
                64,
                buffer.as_mut_ptr().cast(),
                buffer.len() as u32,
                &mut needed,
            )
        };
        if status == 0 {
            let header = 2 * size_of::<usize>();
            let count = unsafe { buffer.as_ptr().cast::<usize>().read_unaligned() };
            if count > (buffer.len() - header) / size_of::<Entry>() {
                break;
            }
            return Ok((0..count)
                .map(|index| unsafe {
                    buffer
                        .as_ptr()
                        .add(header + index * size_of::<Entry>())
                        .cast::<Entry>()
                        .read_unaligned()
                })
                .collect());
        }
        if status != 0xC0000004u32 as i32 {
            break;
        }
        let size = (needed as usize).max(buffer.len() * 2);
        if size > 64 * 1024 * 1024 {
            break;
        }
        buffer.resize(size, 0);
    }
    Err(AppError::PermissionDenied("Windows could not inspect Roblox's singleton handles. Close Roblox and use the Mutex method instead.".into()))
}

pub fn release_player_events(processes: &[ProcessInfo]) -> Result<()> {
    let event = unsafe { OpenEventW(SYNCHRONIZATION_SYNCHRONIZE, false, &HSTRING::from("ROBLOX_singletonEvent")) }
        .map_err(|_| AppError::PermissionDenied("The Roblox singleton event could not be opened. Close elevated Roblox clients and try again.".into()))?;
    let event = unsafe { Owned::new(event) };
    let entries = entries()?;
    let current = unsafe { GetCurrentProcess() };
    let mut manager = ProcessManager::default();
    for process in processes {
        manager.verify(process)?;
        let target = unsafe { OpenProcess(PROCESS_DUP_HANDLE, false, process.pid) }
            .map_err(|_| AppError::PermissionDenied("Windows refused access to a Roblox client. Run Roblox and Sentra at the same permission level.".into()))?;
        let target = unsafe { Owned::new(target) };
        for entry in entries
            .iter()
            .filter(|entry| entry.pid == process.pid as usize)
        {
            let source = HANDLE(entry.handle as *mut c_void);
            let mut duplicate = HANDLE::default();
            if unsafe {
                DuplicateHandle(
                    *target,
                    source,
                    current,
                    &mut duplicate,
                    0,
                    false,
                    DUPLICATE_SAME_ACCESS,
                )
            }
            .is_err()
            {
                continue;
            }
            let duplicate = unsafe { Owned::new(duplicate) };
            if !unsafe { CompareObjectHandles(*duplicate, *event) }.as_bool() {
                continue;
            }
            manager.verify(process)?;
            let mut closed = HANDLE::default();
            unsafe {
                DuplicateHandle(
                    *target,
                    source,
                    current,
                    &mut closed,
                    0,
                    false,
                    DUPLICATE_CLOSE_SOURCE | DUPLICATE_SAME_ACCESS,
                )
            }
            .map_err(|_| {
                AppError::PermissionDenied(
                    "Windows refused to release Roblox's singleton event.".into(),
                )
            })?;
            let _closed = unsafe { Owned::new(closed) };
        }
    }
    Ok(())
}
