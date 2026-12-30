//! 共享媒体进程树：先加入 kill-on-close Job Object，再恢复挂起主线程。
use crate::error::{NativeError, Result};
use std::{
    mem::size_of,
    os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
};
use windows::Win32::{
    Foundation::HANDLE,
    System::{
        Diagnostics::ToolHelp::{
            CreateToolhelp32Snapshot, Thread32First, Thread32Next, TH32CS_SNAPTHREAD, THREADENTRY32,
        },
        JobObjects::{
            AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
            SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
            JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        },
        Threading::{
            OpenProcess, OpenThread, ResumeThread, PROCESS_SET_QUOTA, PROCESS_TERMINATE,
            THREAD_SUSPEND_RESUME,
        },
    },
};

fn map_error(error: windows::core::Error) -> NativeError {
    NativeError::new("PROCESS_ERROR", error.to_string())
}
fn own(handle: HANDLE) -> OwnedHandle {
    unsafe { OwnedHandle::from_raw_handle(handle.0) }
}

pub struct ProcessTree {
    _job: OwnedHandle,
}

impl ProcessTree {
    pub fn attach_and_resume(pid: u32) -> Result<Self> {
        unsafe {
            let job = own(CreateJobObjectW(None, None).map_err(map_error)?);
            let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
            limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            SetInformationJobObject(
                HANDLE(job.as_raw_handle()),
                JobObjectExtendedLimitInformation,
                &limits as *const _ as *const _,
                size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            )
            .map_err(map_error)?;
            let process = own(
                OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, false, pid)
                    .map_err(map_error)?,
            );
            AssignProcessToJobObject(HANDLE(job.as_raw_handle()), HANDLE(process.as_raw_handle()))
                .map_err(map_error)?;
            let snapshot = own(CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD, 0).map_err(map_error)?);
            let mut thread = THREADENTRY32 {
                dwSize: size_of::<THREADENTRY32>() as u32,
                ..Default::default()
            };
            Thread32First(HANDLE(snapshot.as_raw_handle()), &mut thread).map_err(map_error)?;
            loop {
                if thread.th32OwnerProcessID == pid {
                    let handle = own(
                        OpenThread(THREAD_SUSPEND_RESUME, false, thread.th32ThreadID)
                            .map_err(map_error)?,
                    );
                    if ResumeThread(HANDLE(handle.as_raw_handle())) == u32::MAX {
                        return Err(std::io::Error::last_os_error().into());
                    }
                    return Ok(Self { _job: job });
                }
                if Thread32Next(HANDLE(snapshot.as_raw_handle()), &mut thread).is_err() {
                    break;
                }
            }
            Err(NativeError::new("PROCESS_ERROR", "未找到挂起的媒体主线程"))
        }
    }
}
