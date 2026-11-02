//! System idle time, used to pause focus sessions when the user walks away.

/// Seconds since the last keyboard or mouse input on this machine.
#[tauri::command]
pub fn idle_seconds() -> Result<u64, String> {
    platform_idle_seconds()
}

#[cfg(target_os = "windows")]
fn platform_idle_seconds() -> Result<u64, String> {
    use windows::Win32::System::SystemInformation::GetTickCount;
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};

    let mut info = LASTINPUTINFO {
        cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
        dwTime: 0,
    };
    let ok = unsafe { GetLastInputInfo(&mut info) };
    if !ok.as_bool() {
        return Err("无法读取系统空闲时间".into());
    }
    // Both values are 32-bit tick counts, so wrapping_sub keeps the
    // difference correct across the ~49.7 day counter rollover.
    let now = unsafe { GetTickCount() };
    Ok(now.wrapping_sub(info.dwTime) as u64 / 1000)
}

#[cfg(target_os = "macos")]
fn platform_idle_seconds() -> Result<u64, String> {
    use std::process::Command;

    let output = Command::new("/usr/sbin/ioreg")
        .args(["-c", "IOHIDSystem"])
        .output()
        .map_err(|error| error.to_string())?;
    let text = String::from_utf8_lossy(&output.stdout);
    let marker = "\"HIDIdleTime\" = ";
    let start = text
        .find(marker)
        .ok_or_else(|| "无法读取系统空闲时间".to_string())?
        + marker.len();
    let digits: String = text[start..]
        .chars()
        .take_while(|value| value.is_ascii_digit())
        .collect();
    let nanos: u64 = digits.parse().map_err(|_| "空闲时间格式异常".to_string())?;
    Ok(nanos / 1_000_000_000)
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn platform_idle_seconds() -> Result<u64, String> {
    Err("当前平台不支持空闲检测".into())
}
