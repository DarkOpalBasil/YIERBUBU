//! Windows media sessions. Keep WinRT calls and event unregistration off the UI thread.
use std::sync::{mpsc, Mutex};
use tauri::{Emitter, Manager, State, WebviewWindow};
use windows::{
    core::{Interface, Owned, Result as WinResult, HSTRING, PWSTR},
    Foundation::{Metadata::ApiInformation, TypedEventHandler},
    Media::{
        Control::{
            GlobalSystemMediaTransportControlsSession as Session,
            GlobalSystemMediaTransportControlsSessionManager as Sessions,
            GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
        },
        MediaPlaybackType,
    },
    Win32::{
        Media::Audio::{
            eRender, AudioSessionStateActive, IAudioSessionControl, IAudioSessionControl2,
            IAudioSessionManager2, IMMDeviceEnumerator, MMDeviceEnumerator, DEVICE_STATE_ACTIVE,
        },
        System::{
            Com::{CoCreateInstance, CLSCTX_ALL},
            Threading::{
                OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
                PROCESS_QUERY_LIMITED_INFORMATION,
            },
            WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED},
        },
    },
};

pub fn supported() -> bool {
    ApiInformation::IsTypePresent(&HSTRING::from(
        "Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager",
    ))
    .unwrap_or(false)
}

// Desktop players can use either an executable path or an explicit app ID.
// Packaged apps have a package family followed by ! and an application ID.
fn player_id(id: &str) -> Option<&'static str> {
    let id = id
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or_default()
        .to_ascii_lowercase();
    let name = id.strip_suffix(".exe").unwrap_or(&id);
    match name.split_once('!').map_or(name, |(family, _)| family) {
        "cloudmusic" | "netease.cloudmusic" | "1f8b0f94.122165ae053f_j2p0p5q0044a6" => {
            Some("cloudmusic")
        }
        "qqmusic" | "tencent.qqmusic" => Some("qqmusic"),
        "kugou" | "kugoumusic" => Some("kugou"),
        "kwmusic" | "kuwo" => Some("kuwo"),
        "spotify" | "spotifyab.spotifymusic_zpdnekdrzrea0" => Some("spotify"),
        "applemusic" | "appleinc.applemusic_nzyj5cx40ttqa" => Some("applemusic"),
        "itunes" => Some("itunes"),
        _ => None,
    }
}

// Some players (notably the Windows Store edition of CloudMusic) open an
// output stream without publishing a media-control session. Only check active
// render sessions. Never activate a capture client or read audio samples.
fn session_player(session: &IAudioSessionControl) -> WinResult<Option<&'static str>> {
    // SAFETY: the monitor owns the COM interfaces on its initialized MTA.
    // The process handle is scoped to the query and the length is in UTF-16 units.
    unsafe {
        if session.GetState()? != AudioSessionStateActive {
            return Ok(None);
        }
        let pid = session.cast::<IAudioSessionControl2>()?.GetProcessId()?;
        if pid == 0 {
            return Ok(None);
        }
        let process = Owned::new(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid)?);
        let mut path = [0u16; 1024];
        let mut length = path.len() as u32;
        QueryFullProcessImageNameW(
            *process,
            PROCESS_NAME_WIN32,
            PWSTR(path.as_mut_ptr()),
            &mut length,
        )?;
        Ok(player_id(&String::from_utf16_lossy(
            &path[..length as usize],
        )))
    }
}

fn active_output(
    devices: &IMMDeviceEnumerator,
    watched: &[Subscription],
) -> WinResult<Option<IAudioSessionControl>> {
    // Enumerate all render endpoints, including non-default headphones. A device
    // or session can disappear mid-scan without invalidating the others.
    unsafe {
        let outputs = devices.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE)?;
        for i in 0..outputs.GetCount()? {
            let Ok(device) = outputs.Item(i) else {
                continue;
            };
            let Ok(manager) = device.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None) else {
                continue;
            };
            let Ok(list) = manager.GetSessionEnumerator() else {
                continue;
            };
            for j in 0..list.GetCount().unwrap_or_default() {
                let Ok(session) = list.GetSession(j) else {
                    continue;
                };
                let Ok(Some(player)) = session_player(&session) else {
                    continue;
                };
                // A paused or video session is authoritative for its own app,
                // but must not suppress a different player on another device.
                if !watched.iter().any(|s| s.player == player) {
                    return Ok(Some(session));
                }
            }
        }
    }
    Ok(None)
}

fn playing(session: &Session) -> WinResult<bool> {
    let info = session.GetPlaybackInfo()?;
    let kind = info.PlaybackType().and_then(|value| value.Value()).ok();
    Ok(info.PlaybackStatus()? == Status::Playing
        && !matches!(
            kind,
            Some(MediaPlaybackType::Video | MediaPlaybackType::Image)
        ))
}

enum Change {
    Sessions,
    Playback,
    Stop,
}

struct Subscription {
    player: &'static str,
    session: Session,
    token: i64,
}

impl Drop for Subscription {
    fn drop(&mut self) {
        let _ = self.session.RemovePlaybackInfoChanged(self.token);
    }
}

fn subscribe(manager: &Sessions, tx: &mpsc::Sender<Change>) -> WinResult<Vec<Subscription>> {
    let sessions = manager.GetSessions()?;
    let mut watched = Vec::new();
    for i in 0..sessions.Size()? {
        let Ok(session) = sessions.GetAt(i) else {
            continue;
        };
        let Ok(id) = session.SourceAppUserModelId() else {
            continue;
        };
        let Some(player) = player_id(&id.to_string_lossy()) else {
            continue;
        };
        let send = tx.clone();
        if let Ok(token) = session.PlaybackInfoChanged(&TypedEventHandler::new(move |_, _| {
            let _ = send.send(Change::Playback);
            Ok(())
        })) {
            watched.push(Subscription {
                player,
                session,
                token,
            });
        }
    }
    Ok(watched)
}

fn monitor(
    tx: &mpsc::Sender<Change>,
    rx: &mpsc::Receiver<Change>,
    mut notify: impl FnMut(bool),
) -> WinResult<()> {
    let manager = Sessions::RequestAsync()?.join()?;
    let send = tx.clone();
    let token = manager.SessionsChanged(&TypedEventHandler::new(move |_, _| {
        let _ = send.send(Change::Sessions);
        Ok(())
    }))?;
    let mut devices: Option<IMMDeviceEnumerator> = None;
    let mut output: Option<IAudioSessionControl> = None;
    let mut watched = Vec::new();
    let mut last = None;
    let mut change = Change::Sessions;
    let result = loop {
        if matches!(change, Change::Sessions) {
            output = None;
            watched = match subscribe(&manager, tx) {
                Ok(watched) => watched,
                Err(error) => break Err(error),
            };
        }
        let reported = watched.iter().any(|s| playing(&s.session).unwrap_or(false));
        // Recheck just the known stream while it plays. If it stops or the
        // device disappears, look for another player before announcing a pause.
        if reported {
            output = None;
        } else if output.as_ref().and_then(|s| unsafe { s.GetState() }.ok())
            != Some(AudioSessionStateActive)
        {
            if devices.is_none() {
                devices = unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL) }.ok();
            }
            output = match devices.as_ref().map(|d| active_output(d, &watched)) {
                Some(Ok(session)) => session,
                _ => {
                    devices = None;
                    None
                }
            };
        }
        let active = reported || output.is_some();
        let just_paused = last == Some(true) && !active;
        if last != Some(active) {
            notify(active);
            last = Some(active);
        }
        // Keep one quick recheck across a track gap, then return to idle polling.
        change = if reported {
            rx.recv().unwrap_or(Change::Stop)
        } else {
            let interval_ms = if active || just_paused { 150 } else { 1000 };
            match rx.recv_timeout(std::time::Duration::from_millis(interval_ms)) {
                Ok(event) => event,
                Err(mpsc::RecvTimeoutError::Timeout) => Change::Playback,
                Err(mpsc::RecvTimeoutError::Disconnected) => Change::Stop,
            }
        };
        if matches!(change, Change::Stop) {
            break Ok(());
        }
    };
    let _ = manager.RemoveSessionsChanged(token);
    result
}

#[derive(Default)]
pub struct MusicMonitor(Mutex<Option<mpsc::Sender<Change>>>);

impl MusicMonitor {
    pub fn stop(&self) {
        Self::stop_current(&mut self.0.lock().unwrap());
    }

    fn stop_current(current: &mut Option<mpsc::Sender<Change>>) {
        if let Some(old) = current.take() {
            let _ = old.send(Change::Stop);
        }
    }
}

#[tauri::command]
pub fn set_music_monitor(
    window: WebviewWindow,
    state: State<'_, MusicMonitor>,
    enabled: bool,
    generation: u32,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("只有桌宠主窗口可以切换音乐检测".into());
    }
    let mut current = state.0.lock().unwrap();
    MusicMonitor::stop_current(&mut current);
    if !enabled {
        return Ok(());
    }
    let (tx, rx) = mpsc::channel();
    let send = tx.clone();
    let app = window.app_handle().clone();
    std::thread::Builder::new()
        .name("music-sessions".into())
        .spawn(move || {
            // A dedicated MTA owns the manager, sessions and event tokens.
            if unsafe { RoInitialize(RO_INIT_MULTITHREADED) }.is_err() {
                return;
            }
            let notify = |playing| {
                let _ = app.emit_to("main", "pet-music", (generation, playing));
            };
            // A session manager may be temporarily unavailable at login or after resume.
            // Back off only on errors. A stop request interrupts the wait immediately.
            while let Err(error) = monitor(&send, &rx, notify) {
                notify(false);
                eprintln!("无法监听系统播放状态: {error}");
                if matches!(
                    rx.recv_timeout(std::time::Duration::from_secs(15)),
                    Ok(Change::Stop) | Err(mpsc::RecvTimeoutError::Disconnected)
                ) {
                    break;
                }
            }
            unsafe { RoUninitialize() };
        })
        .map_err(|e| e.to_string())?;
    *current = Some(tx);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognizes_players_but_not_browsers_or_substrings() {
        assert_eq!(
            player_id("1F8B0F94.122165AE053F_j2p0p5q0044a6!CLOUDMUSIC"),
            player_id("cloudmusic.exe")
        );
        for id in [
            r"C:\Music\CloudMusic.exe",
            "1F8B0F94.122165AE053F_j2p0p5q0044a6!CLOUDMUSIC",
            "QQMusic.exe",
            "KuGou.exe",
            "KwMusic.exe",
            "SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify",
            "AppleInc.AppleMusic_nzyj5cx40ttqa!App",
        ] {
            assert!(player_id(id).is_some(), "{id}");
        }
        for id in [
            "",
            "chrome.exe",
            "msedge.exe",
            "spotify-helper.exe",
            "notQQMusic.exe",
            "chrome!Spotify",
        ] {
            assert!(player_id(id).is_none(), "{id}");
        }
    }

    #[test]
    #[ignore = "requires a Windows desktop session with GSMTC"]
    fn observes_initial_state_and_unregisters() {
        unsafe { RoInitialize(RO_INIT_MULTITHREADED).unwrap() };
        assert!(supported());
        let (tx, rx) = mpsc::channel();
        let mut observed = 0;
        monitor(&tx, &rx, |_| {
            observed += 1;
            tx.send(Change::Stop).unwrap();
        })
        .unwrap();
        assert_eq!(observed, 1);
        unsafe { RoUninitialize() };
    }
}
