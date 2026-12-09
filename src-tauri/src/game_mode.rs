use std::{
    env, fs, io,
    os::windows::{ffi::OsStrExt, process::CommandExt},
    path::PathBuf,
    process::Command,
    sync::atomic::{AtomicBool, Ordering},
};

use tauri::{async_runtime, Manager, WebviewWindow};
use windows::{
    core::{w, Owned, PCWSTR},
    Win32::{
        Foundation::{ERROR_CANCELLED, ERROR_INVALID_PARAMETER, HWND, WAIT_OBJECT_0, WAIT_TIMEOUT},
        Security::{GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY},
        System::{
            Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE},
            Threading::{
                GetCurrentProcess, OpenProcess, OpenProcessToken, WaitForSingleObject,
                CREATE_NO_WINDOW, PROCESS_SYNCHRONIZE,
            },
        },
        UI::{
            Shell::{ShellExecuteExW, SEE_MASK_FLAG_NO_UI, SEE_MASK_NOASYNC, SHELLEXECUTEINFOW},
            WindowsAndMessaging::SW_SHOWNORMAL,
        },
    },
};

const RESTART_ARG: &str = "--game-mode-restart-from";
static RESTARTING: AtomicBool = AtomicBool::new(false);

pub fn is_elevated() -> bool {
    let mut token = Owned::default();
    let mut elevation = TOKEN_ELEVATION::default();
    let mut returned = 0;
    unsafe {
        OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut *token).is_ok()
            && GetTokenInformation(
                *token,
                TokenElevation,
                Some(std::ptr::from_mut(&mut elevation).cast()),
                size_of::<TOKEN_ELEVATION>() as u32,
                &mut returned,
            )
            .is_ok()
            && elevation.TokenIsElevated != 0
    }
}

pub fn prepare_startup() -> io::Result<()> {
    crate::windows_autostart::handle_cli_if_present();
    let elevated = is_elevated();
    let mut args = env::args_os().skip(1);
    if args.next().is_some_and(|arg| arg == RESTART_ARG) {
        let predecessor = args
            .next()
            .and_then(|arg| arg.to_str()?.parse::<u32>().ok())
            .filter(|pid| *pid != 0 && *pid != std::process::id())
            .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "invalid restart PID"))?;
        if !elevated {
            return Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "elevation required",
            ));
        }
        // Wait for the old instance to finish saving and release Tauri's single-instance lock.
        match unsafe { OpenProcess(PROCESS_SYNCHRONIZE, false, predecessor) } {
            Ok(process) => {
                let process = unsafe { Owned::new(process) };
                match unsafe { WaitForSingleObject(*process, 15_000) } {
                    WAIT_OBJECT_0 => {}
                    WAIT_TIMEOUT => {
                        return Err(io::Error::new(
                            io::ErrorKind::TimedOut,
                            "previous instance is still running",
                        ));
                    }
                    _ => return Err(io::Error::last_os_error()),
                }
            }
            Err(error) if error.code() == ERROR_INVALID_PARAMETER.to_hresult() => {}
            Err(error) => return Err(io::Error::other(error)),
        }
    }
    if elevated && env::var_os("WEBVIEW2_USER_DATA_FOLDER").is_none() {
        if let Some(local_app_data) = env::var_os("LOCALAPPDATA") {
            // WebView2 processes at different integrity levels need separate browser profiles.
            let profile = PathBuf::from(local_app_data)
                .join("local.yierbubu.app")
                .join("WebView2-Admin");
            env::set_var("WEBVIEW2_USER_DATA_FOLDER", profile);
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn restart_in_game_mode(window: WebviewWindow) -> Result<(), String> {
    if window.label() != "settings" {
        return Err("请从桌宠设置开启游戏模式。".into());
    }
    if is_elevated() {
        return Err("游戏模式已开启。".into());
    }
    if RESTARTING.swap(true, Ordering::Relaxed) {
        return Err("YIERBUBU 正在重启。".into());
    }

    let app = window.app_handle().clone();
    let launched = async_runtime::spawn_blocking(move || {
        launch_elevated(window.hwnd().unwrap_or_default())
    })
    .await
    .map_err(|error| format!("无法重启 YIERBUBU：{error}"))
    .and_then(|result| result);
    if launched.is_ok() {
        app.exit(0);
    } else {
        RESTARTING.store(false, Ordering::Relaxed);
    }
    launched
}

fn launch_elevated(owner: HWND) -> Result<(), String> {
    let exe = env::current_exe().map_err(|error| format!("无法找到 YIERBUBU 程序：{error}"))?;
    let file: Vec<_> = exe.as_os_str().encode_wide().chain([0]).collect();
    let args: Vec<_> = format!("{RESTART_ARG} {}", std::process::id())
        .encode_utf16()
        .chain([0])
        .collect();
    let mut launch = SHELLEXECUTEINFOW {
        cbSize: size_of::<SHELLEXECUTEINFOW>() as u32,
        fMask: SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI,
        hwnd: owner,
        lpVerb: w!("runas"),
        lpFile: PCWSTR(file.as_ptr()),
        lpParameters: PCWSTR(args.as_ptr()),
        nShow: SW_SHOWNORMAL.0,
        ..Default::default()
    };
    let result = unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE)
            .ok()
            .map_err(|error| format!("无法请求 Windows 管理员权限：{error}"))?;
        let result = ShellExecuteExW(&mut launch);
        CoUninitialize();
        result
    };
    result.map_err(|error| {
        if error.code() == ERROR_CANCELLED.to_hresult() {
            "已取消管理员授权。".into()
        } else {
            format!("无法以管理员身份重启 YIERBUBU：{error}")
        }
    })
}

const SCHEDULED_TASK_NAME: &str = "YierBubuGameMode";

fn schtasks(args: &[&str]) -> io::Result<std::process::Output> {
    Command::new("schtasks")
        .args(args)
        .creation_flags(CREATE_NO_WINDOW.0)
        .output()
}

fn xml_escape(text: &str) -> String {
    text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

/// 「始终以游戏模式启动」：注册登录时以最高权限运行的计划任务，开机自启不再弹 UAC。
/// 用 XML 注册以便取消默认的 72 小时运行时限，并允许电池供电时启动。
pub fn enable_autostart_game_mode() -> Result<(), String> {
    let exe = env::current_exe().map_err(|error| format!("无法找到 YIERBUBU 程序：{error}"))?;
    let user = match (env::var("USERDOMAIN"), env::var("USERNAME")) {
        (Ok(domain), Ok(name)) => format!("{domain}\\{name}"),
        _ => return Err("无法确定当前 Windows 用户。".into()),
    };
    let xml = format!(
        r#"<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <Triggers>
    <LogonTrigger>
      <Enabled>true</Enabled>
      <UserId>{user}</UserId>
    </LogonTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <UserId>{user}</UserId>
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>HighestAvailable</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>false</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>7</Priority>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>{exe}</Command>
    </Exec>
  </Actions>
</Task>"#,
        user = xml_escape(&user),
        exe = xml_escape(&exe.to_string_lossy()),
    );
    let path = env::temp_dir().join(format!("yierbubu-game-mode-task-{}.xml", std::process::id()));
    // schtasks /xml 要求 UTF-16 编码的任务定义文件。
    let mut bytes: Vec<u8> = vec![0xFF, 0xFE];
    for unit in xml.encode_utf16() {
        bytes.extend_from_slice(&unit.to_le_bytes());
    }
    fs::write(&path, bytes).map_err(|error| format!("无法写入计划任务定义：{error}"))?;
    let result = schtasks(&["/create", "/tn", SCHEDULED_TASK_NAME, "/xml", &path.to_string_lossy(), "/f"]);
    let _ = fs::remove_file(&path);
    let output = result.map_err(|error| format!("无法创建计划任务：{error}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("创建计划任务失败（请确认已开启游戏模式）：{}", stderr.trim()));
    }
    Ok(())
}

pub fn disable_autostart_game_mode() -> Result<(), String> {
    let query = schtasks(&["/query", "/tn", SCHEDULED_TASK_NAME])
        .map_err(|error| format!("无法查询计划任务：{error}"))?;
    if !query.status.success() {
        return Ok(()); // 任务已不存在，视为关闭成功。
    }
    let output = schtasks(&["/delete", "/tn", SCHEDULED_TASK_NAME, "/f"])
        .map_err(|error| format!("无法删除计划任务：{error}"))?;
    if !output.status.success() {
        return Err("删除计划任务失败，请确认已开启游戏模式。".into());
    }
    Ok(())
}

pub fn autostart_game_mode_enabled() -> bool {
    schtasks(&["/query", "/tn", SCHEDULED_TASK_NAME])
        .map(|output| output.status.success())
        .unwrap_or(false)
}
