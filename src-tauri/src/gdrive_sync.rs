use crate::backup::{count_db_stats, create_full_backup, rebase_db_file_paths, restore_full_backup};
use crate::db::Database;
use crate::models::{
    AppSettings, GoogleDriveDetectedFolder, GoogleDriveOAuthResult, GoogleDriveRemoteFolder,
    GoogleDriveSyncResult,
};
use chrono::Utc;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::{Mutex as AsyncMutex, Notify, Semaphore};
use tokio::task::JoinSet;
use uuid::Uuid;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

static SYNC_LOCK: OnceLock<AsyncMutex<()>> = OnceLock::new();
static SYNC_NOTIFY: OnceLock<Notify> = OnceLock::new();

fn sync_lock() -> &'static AsyncMutex<()> {
    SYNC_LOCK.get_or_init(|| AsyncMutex::new(()))
}

pub fn sync_notify() -> &'static Notify {
    SYNC_NOTIFY.get_or_init(Notify::new)
}

pub fn trigger_background_sync() {
    sync_notify().notify_one();
}

fn gdrive_http_client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(15))
            .timeout(Duration::from_secs(300))
            .build()
            .expect("gdrive http client")
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SyncMeta {
    schema_version: u32,
    updated_at: String,
    device_id: String,
    book_count: usize,
    message_count: usize,
    image_count: usize,
    studio_image_count: usize,
}

fn current_device_id() -> String {
    let host = std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .unwrap_or_else(|_| "StoryChatPC".to_string());
    let user = std::env::var("USERNAME")
        .or_else(|_| std::env::var("USER"))
        .unwrap_or_default();
    if user.is_empty() {
        host
    } else {
        format!("{host}/{user}")
    }
}

/// Detect installed Google Drive Desktop / cloud-synced folders on this PC.
pub fn detect_google_drive_folders() -> Vec<GoogleDriveDetectedFolder> {
    let mut found: Vec<GoogleDriveDetectedFolder> = Vec::new();
    let mut push_unique = |label: String, path: PathBuf| {
        let s = path.to_string_lossy().to_string();
        if !found.iter().any(|x| x.path.eq_ignore_ascii_case(&s)) {
            found.push(GoogleDriveDetectedFolder { label, path: s });
        }
    };

    #[cfg(target_os = "windows")]
    {
        for letter in 'D'..='Z' {
            let root = PathBuf::from(format!("{letter}:\\"));
            if !root.exists() {
                continue;
            }
            for sub in ["내 드라이브", "My Drive"] {
                let candidate = root.join(sub);
                if candidate.is_dir() {
                    push_unique(
                        format!("Google Drive ({letter}:\\{sub})"),
                        candidate.join("StoryChat_Sync"),
                    );
                }
            }
        }
    }

    if let Some(home) = dirs::home_dir() {
        for (label, sub) in [
            ("Google 드라이브 (홈 폴더)", "Google 드라이브"),
            ("Google Drive (홈 폴더)", "Google Drive"),
            ("내 드라이브 (홈 폴더)", "내 드라이브"),
            ("My Drive (홈 폴더)", "My Drive"),
            ("OneDrive (대체 클라우드)", "OneDrive"),
        ] {
            let candidate = home.join(sub);
            if candidate.is_dir() {
                push_unique(label.to_string(), candidate.join("StoryChat_Sync"));
            }
        }
    }

    found
}

/// Native Windows Folder Picker for choosing a Google Drive / cloud sync folder.
pub fn pick_sync_folder_dialog() -> Result<Option<String>, String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        let script = r#"
Add-Type -AssemblyName System.Windows.Forms
$dlg = New-Object System.Windows.Forms.FolderBrowserDialog
$dlg.Description = 'Google Drive 동기화 폴더를 선택하세요 (StoryChat_Sync 하위 폴더가 자동 사용돼요)'
$dlg.ShowNewFolderButton = $true
if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
    Write-Output $dlg.SelectedPath
}
"#;
        let out = std::process::Command::new("powershell")
            .args(["-NoProfile", "-STA", "-Command", script])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("폴더 선택 창을 열지 못했어요: {e}"))?;
        let chosen = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if chosen.is_empty() {
            Ok(None)
        } else {
            let p = PathBuf::from(&chosen);
            let final_path = if p
                .file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.eq_ignore_ascii_case("StoryChat_Sync"))
            {
                p
            } else {
                p.join("StoryChat_Sync")
            };
            Ok(Some(final_path.to_string_lossy().to_string()))
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        Err("이 환경에서는 폴더 선택 창을 지원하지 않아요.".to_string())
    }
}

/// Incrementally copy files from `src` to `dst`, skipping files whose size & modified time match.
fn sync_dir_incremental(src: &Path, dst: &Path) -> Result<usize, String> {
    if !src.is_dir() {
        return Ok(0);
    }
    fs::create_dir_all(dst).map_err(|e| format!("동기화 폴더 생성 실패: {e}"))?;
    let mut copied = 0usize;
    for entry in fs::read_dir(src).map_err(|e| format!("폴더 읽기 실패: {e}"))? {
        let entry = entry.map_err(|e| e.to_string())?;
        let from = entry.path();
        let to = dst.join(entry.file_name());
        if from.is_dir() {
            copied += sync_dir_incremental(&from, &to)?;
        } else if from.is_file() {
            let need_copy = match (fs::metadata(&from), fs::metadata(&to)) {
                (Ok(sm), Ok(dm)) => {
                    sm.len() != dm.len()
                        || sm.modified().ok().zip(dm.modified().ok()).is_some_and(|(s, d)| s > d)
                }
                _ => true,
            };
            if need_copy {
                fs::copy(&from, &to)
                    .map_err(|e| format!("파일 동기화 복사 실패 ({}): {e}", from.display()))?;
                copied += 1;
            }
        }
    }
    Ok(copied)
}

fn latest_local_db_timestamp(conn: &Connection) -> String {
    let mut best = String::new();
    for sql in [
        "SELECT MAX(updated_at) FROM books",
        "SELECT MAX(created_at) FROM messages",
        "SELECT MAX(created_at) FROM images",
        "SELECT MAX(created_at) FROM studio_images",
    ] {
        if let Ok(Some(ts)) = conn.query_row(sql, [], |r| r.get::<_, Option<String>>(0)) {
            if ts > best {
                best = ts;
            }
        }
    }
    best
}

fn update_last_synced_in_settings(db: &Database, timestamp: &str) {
    if let Ok(mut s) = db.get_settings() {
        s.gdrive_last_synced_at = timestamp.to_string();
        let path = db.settings_json_path();
        if let Ok(payload) = serde_json::to_string_pretty(&s) {
            let _ = fs::write(&path, payload.as_bytes());
        }
    }
}

fn preserve_local_cloud_settings_after_restore(
    db: &Database,
    prev_settings: &AppSettings,
    synced_at: &str,
) {
    if let Ok(mut s) = db.get_settings() {
        s.gdrive_sync_enabled = prev_settings.gdrive_sync_enabled;
        s.gdrive_sync_mode = prev_settings.gdrive_sync_mode.clone();
        s.gdrive_sync_folder = prev_settings.gdrive_sync_folder.clone();
        s.gdrive_sync_interval_mins = prev_settings.gdrive_sync_interval_mins;
        s.gdrive_oauth_client_id = prev_settings.gdrive_oauth_client_id.clone();
        s.gdrive_oauth_client_secret = prev_settings.gdrive_oauth_client_secret.clone();
        s.gdrive_oauth_refresh_token = prev_settings.gdrive_oauth_refresh_token.clone();
        s.gdrive_account_email = prev_settings.gdrive_account_email.clone();
        s.gdrive_last_synced_at = synced_at.to_string();
        s.gdrive_remote_folder_id = prev_settings.gdrive_remote_folder_id.clone();
        s.gdrive_remote_folder_name = prev_settings.gdrive_remote_folder_name.clone();
        // Also preserve local API keys if restored settings had them stripped
        if s.llm_api_key.is_empty() {
            s.llm_api_key = prev_settings.llm_api_key.clone();
        }
        if s.image_prompt_api_key.is_empty() {
            s.image_prompt_api_key = prev_settings.image_prompt_api_key.clone();
        }
        let path = db.settings_json_path();
        if let Ok(payload) = serde_json::to_string_pretty(&s) {
            let _ = fs::write(&path, payload.as_bytes());
        }
    }
}

// ---------------------------------------------------------------------------
// Mode 1: Google Drive Desktop Folder Sync (Incremental & Atomic)
// ---------------------------------------------------------------------------

fn push_to_sync_folder(
    db_mutex: &Mutex<Database>,
    sync_root: &Path,
) -> Result<GoogleDriveSyncResult, String> {
    fs::create_dir_all(sync_root)
        .map_err(|e| format!("Google Drive 동기화 폴더를 열 수 없어요 ({}): {e}", sync_root.display()))?;

    let db = db_mutex.lock().map_err(|_| "DB lock poisoned".to_string())?;
    let now = Utc::now().to_rfc3339();

    let tmp_db = sync_root.join("storychat.db.tmp");
    let final_db = sync_root.join("storychat.db");
    if tmp_db.exists() {
        let _ = fs::remove_file(&tmp_db);
    }
    let escaped = tmp_db.to_string_lossy().replace('\'', "''");
    if db
        .conn
        .execute_batch(&format!("VACUUM INTO '{escaped}';"))
        .is_err()
    {
        let _ = db.conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
        fs::copy(db.data_dir.join("storychat.db"), &tmp_db)
            .map_err(|e| format!("DB 스냅샷 복사에 실패했어요: {e}"))?;
    }
    if final_db.exists() {
        let _ = fs::remove_file(&final_db);
    }
    fs::rename(&tmp_db, &final_db).map_err(|e| format!("동기화 DB 교체에 실패했어요: {e}"))?;

    // Sync sanitized settings (no secrets/tokens)
    if let Ok(mut s) = db.get_settings() {
        s.llm_api_key.clear();
        s.image_prompt_api_key.clear();
        s.gdrive_oauth_client_secret.clear();
        s.gdrive_oauth_refresh_token.clear();
        if let Ok(json_str) = serde_json::to_string_pretty(&s) {
            let _ = fs::write(sync_root.join("settings_sync.json"), json_str.as_bytes());
        }
    }

    let copied_books = sync_dir_incremental(&db.data_dir.join("books"), &sync_root.join("books"))?;
    let copied_studio = sync_dir_incremental(
        &db.data_dir.join("studio_images"),
        &sync_root.join("studio_images"),
    )?;

    let (book_count, message_count, image_count, studio_count) = count_db_stats(&db.conn);
    let meta = SyncMeta {
        schema_version: 1,
        updated_at: now.clone(),
        device_id: current_device_id(),
        book_count,
        message_count,
        image_count,
        studio_image_count: studio_count,
    };
    let meta_json = serde_json::to_string_pretty(&meta).unwrap_or_default();
    fs::write(sync_root.join("sync_meta.json"), meta_json.as_bytes())
        .map_err(|e| format!("동기화 메타 기록 실패: {e}"))?;

    update_last_synced_in_settings(&db, &now);

    Ok(GoogleDriveSyncResult {
        status: "ok".to_string(),
        mode: "folder".to_string(),
        direction: "push".to_string(),
        detail: format!(
            "Google Drive 폴더로 동기화 완료 (새 파일 {}개 · 책 {}권 · 이미지 {}장)",
            copied_books + copied_studio,
            book_count,
            image_count + studio_count
        ),
        last_synced_at: now,
        reloaded: false,
        book_count,
        message_count,
        image_count: image_count + studio_count,
    })
}

fn pull_from_sync_folder(
    db_mutex: &Mutex<Database>,
    sync_root: &Path,
) -> Result<GoogleDriveSyncResult, String> {
    let remote_db = sync_root.join("storychat.db");
    if !remote_db.is_file() {
        return Err("동기화 폴더에 저장된 StoryChat 백업(storychat.db)이 아직 없어요.".to_string());
    }

    // Validate remote SQLite before replacing local DB
    {
        let test_conn =
            Connection::open(&remote_db).map_err(|e| format!("클라우드 DB를 열 수 없어요: {e}"))?;
        let ok: bool = test_conn
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='books')",
                [],
                |r| r.get(0),
            )
            .unwrap_or(false);
        if !ok {
            return Err("클라우드 DB 파일이 유효하지 않아요.".to_string());
        }
    }

    let mut db_guard = db_mutex.lock().map_err(|_| "DB lock poisoned".to_string())?;
    let data_dir = db_guard.data_dir.clone();
    let prev_settings = db_guard.get_settings()?;

    // 1. Always create a local safety backup first!
    let _ = create_full_backup(&db_guard, "backups", Some("pre_restore"));

    // 2. Release file handle on storychat.db cleanly
    let dummy = Connection::open_in_memory().map_err(|e| e.to_string())?;
    let old_conn = std::mem::replace(&mut db_guard.conn, dummy);
    drop(old_conn);

    for name in ["storychat.db", "storychat.db-wal", "storychat.db-shm"] {
        let p = data_dir.join(name);
        if p.exists() {
            let _ = fs::remove_file(&p);
        }
    }
    fs::copy(&remote_db, data_dir.join("storychat.db"))
        .map_err(|e| format!("클라우드 DB 복사에 실패했어요: {e}"))?;

    let thumbs = data_dir.join("thumbs");
    if thumbs.is_dir() {
        let _ = fs::remove_dir_all(&thumbs);
    }

    let _ = sync_dir_incremental(&sync_root.join("books"), &data_dir.join("books"));
    let _ = sync_dir_incremental(&sync_root.join("studio_images"), &data_dir.join("studio_images"));

    let fresh_db = Database::init(data_dir.clone())?;
    rebase_db_file_paths(&fresh_db.conn, &data_dir);
    let now = Utc::now().to_rfc3339();
    preserve_local_cloud_settings_after_restore(&fresh_db, &prev_settings, &now);

    let (book_count, message_count, image_count, studio_count) = count_db_stats(&fresh_db.conn);
    *db_guard = fresh_db;

    Ok(GoogleDriveSyncResult {
        status: "ok".to_string(),
        mode: "folder".to_string(),
        direction: "pull".to_string(),
        detail: format!(
            "Google Drive 폴더에서 최신 데이터 불러오기 완료 (책 {}권 · 이미지 {}장)",
            book_count,
            image_count + studio_count
        ),
        last_synced_at: now,
        reloaded: true,
        book_count,
        message_count,
        image_count: image_count + studio_count,
    })
}

fn decide_auto_direction(
    remote_meta: Option<&SyncMeta>,
    local_latest_ts: &str,
    last_synced_at: &str,
    local_device: &str,
) -> &'static str {
    let Some(remote) = remote_meta else {
        return "push";
    };
    // If remote was updated MORE recently than both our last sync AND our local data edits,
    // AND it came from another PC (or our local DB is empty/older), pull!
    if remote.updated_at.as_str() > last_synced_at
        && remote.updated_at.as_str() > local_latest_ts
        && remote.device_id != local_device
    {
        return "pull";
    }
    if local_latest_ts.is_empty() && remote.book_count > 0 && last_synced_at.is_empty() {
        return "pull";
    }
    "push"
}

fn sync_folder_smart(
    db_mutex: &Mutex<Database>,
    sync_root: &Path,
    direction: &str,
) -> Result<GoogleDriveSyncResult, String> {
    if direction == "push" {
        return push_to_sync_folder(db_mutex, sync_root);
    }
    if direction == "pull" {
        return pull_from_sync_folder(db_mutex, sync_root);
    }

    let remote_meta: Option<SyncMeta> = fs::read_to_string(sync_root.join("sync_meta.json"))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok());
    let (local_latest_ts, last_synced_at) = {
        let db = db_mutex.lock().map_err(|_| "DB lock poisoned".to_string())?;
        let latest = latest_local_db_timestamp(&db.conn);
        let last = db
            .get_settings()
            .map(|s| s.gdrive_last_synced_at)
            .unwrap_or_default();
        (latest, last)
    };
    let dir = decide_auto_direction(
        remote_meta.as_ref(),
        &local_latest_ts,
        &last_synced_at,
        &current_device_id(),
    );
    if dir == "pull" {
        pull_from_sync_folder(db_mutex, sync_root)
    } else {
        push_to_sync_folder(db_mutex, sync_root)
    }
}

// ---------------------------------------------------------------------------
// Mode 2: Google Drive Direct OAuth 2.0 REST API v3 Sync
// ---------------------------------------------------------------------------

fn url_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len() * 2);
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char);
            }
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

pub fn open_browser_url(url: &str) -> Result<(), String> {
    if !url.starts_with("https://") && !url.starts_with("http://") {
        return Err("열 수 없는 주소예요.".to_string());
    }
    #[cfg(target_os = "windows")]
    {
        use std::ffi::OsStr;
        use std::os::windows::ffi::OsStrExt;
        use std::ptr;

        #[link(name = "shell32")]
        extern "system" {
            fn ShellExecuteW(
                hwnd: *mut std::ffi::c_void,
                lp_operation: *const u16,
                lp_file: *const u16,
                lp_parameters: *const u16,
                lp_directory: *const u16,
                n_show_cmd: i32,
            ) -> isize;
        }

        // Direct Win32 ShellExecuteW avoids cmd.exe `start` splitting the URL at `&` query separators!
        let op: Vec<u16> = OsStr::new("open").encode_wide().chain(Some(0)).collect();
        let target: Vec<u16> = OsStr::new(url).encode_wide().chain(Some(0)).collect();
        let res = unsafe {
            ShellExecuteW(
                ptr::null_mut(),
                op.as_ptr(),
                target.as_ptr(),
                ptr::null(),
                ptr::null(),
                1, // SW_SHOWNORMAL
            )
        };
        if res <= 32 {
            return Err(format!("브라우저를 열지 못했어요 (Win32 code: {res})."));
        }
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = url;
        Err("현재 Windows 환경에서만 브라우저 로그인을 지원해요.".to_string())
    }
}

fn parse_query_param(request_line: &str, key: &str) -> Option<String> {
    let path = request_line.split_whitespace().nth(1)?;
    let query = path.split_once('?')?.1;
    for pair in query.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            if k == key {
                return Some(url_decode(v));
            }
        }
    }
    None
}

fn url_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(val) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(val);
                i += 3;
                continue;
            }
        } else if bytes[i] == b'+' {
            out.push(b' ');
            i += 1;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

pub async fn start_gdrive_oauth_login(
    db_mutex: &Mutex<Database>,
    client_id: &str,
    client_secret: &str,
) -> Result<GoogleDriveOAuthResult, String> {
    let cid = client_id.trim();
    let csec = client_secret.trim();
    if cid.is_empty() {
        return Err("Google Cloud OAuth Client ID를 먼저 입력해 주세요.".to_string());
    }

    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| format!("로컬 인증 서버를 열지 못했어요: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| e.to_string())?
        .port();
    let redirect_uri = format!("http://127.0.0.1:{port}/callback");
    let state_token = Uuid::new_v4().to_string();

    // Request full `drive` scope so users can browse/select ANY existing folder in their Google Drive,
    // create subfolders, and upload individual PNG/JPG images directly into their chosen folder.
    let scope = "https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/userinfo.email";
    let auth_url = format!(
        "https://accounts.google.com/o/oauth2/v2/auth?client_id={}&redirect_uri={}&response_type=code&scope={}&access_type=offline&prompt=consent&state={}",
        url_encode(cid),
        url_encode(&redirect_uri),
        url_encode(scope),
        url_encode(&state_token),
    );
    open_browser_url(&auth_url)?;

    // Wait up to 3 minutes for Google OAuth redirect on /callback (ignoring browser /favicon.ico or empty preconnects)
    let deadline = tokio::time::Instant::now() + Duration::from_secs(180);
    let (code, returned_state, err_param) = loop {
        let remaining = deadline
            .checked_duration_since(tokio::time::Instant::now())
            .ok_or_else(|| {
                "구글 로그인 대기 시간(3분)이 초과되었어요. 다시 시도해 주세요.".to_string()
            })?;
        let (mut socket, _) = tokio::time::timeout(remaining, listener.accept())
            .await
            .map_err(|_| {
                "구글 로그인 대기 시간(3분)이 초과되었어요. 다시 시도해 주세요.".to_string()
            })?
            .map_err(|e| format!("인증 응답 수신 실패: {e}"))?;

        let mut buf = vec![0u8; 8192];
        let n = tokio::time::timeout(Duration::from_secs(5), socket.read(&mut buf))
            .await
            .ok()
            .and_then(|r| r.ok())
            .unwrap_or(0);
        if n == 0 {
            continue;
        }
        let req_str = String::from_utf8_lossy(&buf[..n]);
        let first_line = req_str.lines().next().unwrap_or("");
        let path = first_line.split_whitespace().nth(1).unwrap_or("");
        if !path.starts_with("/callback") {
            let not_found =
                "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
            let _ = socket.write_all(not_found.as_bytes()).await;
            let _ = socket.shutdown().await;
            continue;
        }

        let code = parse_query_param(first_line, "code");
        let returned_state = parse_query_param(first_line, "state");
        let err_param = parse_query_param(first_line, "error");

        let html_body = if code.is_some()
            && returned_state.as_deref() == Some(state_token.as_str())
        {
            "<!doctype html><html lang='ko'><meta charset='utf-8'><body style='background:#0f0f12;color:#f4f4f5;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0'><div style='text-align:center;padding:32px;border:1px solid #27272a;border-radius:16px;background:#18181b'><h2>StoryChat × Google Drive 연동 완료!</h2><p style='color:#a1a1aa'>이제 이 브라우저 탭을 닫고 StoryChat으로 돌아가셔도 됩니다.</p></div></body></html>"
        } else {
            "<!doctype html><html lang='ko'><meta charset='utf-8'><body style='background:#0f0f12;color:#fca5a5;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0'><div style='text-align:center;padding:32px;border:1px solid #3f3f46;border-radius:16px;background:#18181b'><h2>Google Drive 연동이 취소되었거나 실패했습니다.</h2><p style='color:#a1a1aa'>StoryChat으로 돌아가 다시 시도해 주세요.</p></div></body></html>"
        };
        let http_resp = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            html_body.len(),
            html_body
        );
        let _ = socket.write_all(http_resp.as_bytes()).await;
        let _ = socket.shutdown().await;
        break (code, returned_state, err_param);
    };

    if let Some(err) = err_param {
        return Err(format!("구글 로그인이 거부되었어요 ({err})."));
    }
    if returned_state.as_deref() != Some(state_token.as_str()) {
        return Err("보안 상태 값이 일치하지 않아요. 다시 시도해 주세요.".to_string());
    }
    let Some(auth_code) = code else {
        return Err("구글 인증 코드를 받지 못했어요.".to_string());
    };

    // Exchange authorization code for access_token & refresh_token
    let mut form_params = vec![
        ("code", auth_code.as_str()),
        ("client_id", cid),
        ("redirect_uri", redirect_uri.as_str()),
        ("grant_type", "authorization_code"),
    ];
    if !csec.is_empty() {
        form_params.push(("client_secret", csec));
    }

    let client = gdrive_http_client();
    let token_resp = client
        .post("https://oauth2.googleapis.com/token")
        .form(&form_params)
        .send()
        .await
        .map_err(|e| format!("구글 토큰 요청 실패: {e}"))?;
    let status = token_resp.status();
    let token_json: Value = token_resp
        .json()
        .await
        .map_err(|_| "구글 토큰 응답을 해석하지 못했어요.".to_string())?;
    if !status.is_success() {
        let msg = token_json
            .get("error_description")
            .or_else(|| token_json.get("error"))
            .and_then(|v| v.as_str())
            .unwrap_or("OAuth 토큰 교환 실패");
        return Err(format!("구글 인증 실패: {msg}"));
    }

    let access_token = token_json
        .get("access_token")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "액세스 토큰이 응답에 없어요.".to_string())?;
    let granted_scope = token_json
        .get("scope")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    if !granted_scope.is_empty() && !granted_scope.contains("drive") {
        return Err("구글 로그인 동의 화면에서 Google Drive 접근 권한이 체크되지 않았어요. 다시 로그인할 때 Google Drive 권한 체크박스를 꼭 선택해 주세요.".to_string());
    }
    let mut refresh_token = token_json
        .get("refresh_token")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    if refresh_token.is_empty() {
        if let Ok(db) = db_mutex.lock() {
            if let Ok(prev) = db.get_settings() {
                if prev.gdrive_oauth_client_id.trim() == cid
                    && !prev.gdrive_oauth_refresh_token.trim().is_empty()
                {
                    refresh_token = prev.gdrive_oauth_refresh_token;
                }
            }
        }
    }

    if refresh_token.is_empty() {
        return Err("구글 리프레시 토큰을 받지 못했어요. Google 계정 권한 설정에서 StoryChat을 해제한 뒤 다시 로그인해 주세요.".to_string());
    }

    // Fetch account email
    let email = match client
        .get("https://www.googleapis.com/oauth2/v2/userinfo")
        .bearer_auth(access_token)
        .send()
        .await
    {
        Ok(r) => r
            .json::<Value>()
            .await
            .ok()
            .and_then(|v| v.get("email").and_then(|e| e.as_str()).map(|s| s.to_string()))
            .unwrap_or_else(|| "Google 계정 연결됨".to_string()),
        Err(_) => "Google 계정 연결됨".to_string(),
    };

    // Persist credentials into settings.json
    {
        let db = db_mutex.lock().map_err(|_| "DB lock poisoned".to_string())?;
        let mut s = db.get_settings()?;
        s.gdrive_sync_mode = "oauth".to_string();
        s.gdrive_sync_enabled = true;
        s.gdrive_oauth_client_id = cid.to_string();
        s.gdrive_oauth_client_secret = csec.to_string();
        s.gdrive_oauth_refresh_token = refresh_token;
        s.gdrive_account_email = email.clone();
        if let Ok(payload) = serde_json::to_string_pretty(&s) {
            let _ = fs::write(db.settings_json_path(), payload.as_bytes());
        }
    }

    Ok(GoogleDriveOAuthResult {
        email: email.clone(),
        message: format!("{email} 계정과 Google Drive 자동 동기화가 연결되었어요!"),
    })
}

async fn refresh_oauth_access_token(settings: &AppSettings) -> Result<String, String> {
    if settings.gdrive_oauth_client_id.trim().is_empty()
        || settings.gdrive_oauth_refresh_token.trim().is_empty()
    {
        return Err("Google 계정 로그인이 필요해요.".to_string());
    }
    let mut form_params = vec![
        ("client_id", settings.gdrive_oauth_client_id.as_str()),
        ("refresh_token", settings.gdrive_oauth_refresh_token.as_str()),
        ("grant_type", "refresh_token"),
    ];
    if !settings.gdrive_oauth_client_secret.trim().is_empty() {
        form_params.push(("client_secret", settings.gdrive_oauth_client_secret.as_str()));
    }
    let resp = gdrive_http_client()
        .post("https://oauth2.googleapis.com/token")
        .form(&form_params)
        .send()
        .await
        .map_err(|e| format!("구글 인증 갱신에 실패했어요: {e}"))?;
    let ok = resp.status().is_success();
    let val: Value = resp
        .json()
        .await
        .map_err(|_| "구글 인증 갱신 응답을 읽지 못했어요.".to_string())?;
    if !ok {
        return Err("구글 로그인 토큰이 만료되었어요. 다시 로그인해 주세요.".to_string());
    }
    val.get("access_token")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .ok_or_else(|| "액세스 토큰을 받지 못했어요.".to_string())
}

fn format_gdrive_api_error(action: &str, status: reqwest::StatusCode, body: &str) -> String {
    let parsed: Option<Value> = serde_json::from_str(body).ok();
    let reason = parsed
        .as_ref()
        .and_then(|v| v.pointer("/error/errors/0/reason"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let message = parsed
        .as_ref()
        .and_then(|v| v.pointer("/error/message"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let lower_msg = message.to_lowercase();

    if reason == "accessNotConfigured"
        || lower_msg.contains("has not been used in project")
        || lower_msg.contains("is disabled")
    {
        return format!(
            "{action} 실패 (403): Google Cloud 프로젝트에서 'Google Drive API'가 아직 사용 설정되지 않았어요. Google Cloud Console → API 및 서비스 → 라이브러리에서 'Google Drive API'를 [사용]으로 켠 뒤 1분 후 다시 시도해 주세요."
        );
    }
    if reason == "insufficientPermissions"
        || lower_msg.contains("insufficient authentication scopes")
    {
        return format!(
            "{action} 실패 (403): Google Drive 폴더 조회·업로드 권한이 부족해요. [연결 해제] 후 다시 로그인하면서 Google Drive 권한 체크박스를 모두 허용해 주세요."
        );
    }
    if reason == "storageQuotaExceeded" {
        return format!("{action} 실패 (403): Google Drive 저장 공간이 부족해요.");
    }
    if status.as_u16() == 404 || reason == "notFound" {
        return format!(
            "{action} 실패 (404): 지정한 Google Drive 폴더를 찾을 수 없어요. 폴더를 다시 선택해 주세요."
        );
    }
    if !message.is_empty() {
        return format!("{action} 오류 (HTTP {}): {message}", status);
    }
    format!("{action} 오류 (HTTP {})", status)
}

fn image_mime_type(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("gif") => "image/gif",
        Some("mp4") => "video/mp4",
        _ => "application/octet-stream",
    }
}

fn sanitize_drive_filename_prefix(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| {
            if matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') || c.is_control() {
                '_'
            } else {
                c
            }
        })
        .collect();
    cleaned.trim().chars().take(28).collect()
}

async fn gdrive_find_file(
    token: &str,
    name: &str,
    parent_id: Option<&str>,
    is_folder: bool,
) -> Result<Option<String>, String> {
    let mut q = format!("name = '{}' and trashed = false", name.replace('\'', "\\'"));
    if is_folder {
        q.push_str(" and mimeType = 'application/vnd.google-apps.folder'");
    }
    if let Some(pid) = parent_id {
        q.push_str(&format!(" and '{}' in parents", pid));
    }
    let resp = gdrive_http_client()
        .get("https://www.googleapis.com/drive/v3/files")
        .bearer_auth(token)
        .query(&[("q", q.as_str()), ("fields", "files(id,name)"), ("pageSize", "1")])
        .send()
        .await
        .map_err(|e| format!("Google Drive 조회 실패: {e}"))?;
    let status = resp.status();
    if !status.is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(format_gdrive_api_error("Google Drive 조회", status, &body));
    }
    let val: Value = resp.json().await.map_err(|e| e.to_string())?;
    Ok(val
        .pointer("/files/0/id")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string()))
}

async fn gdrive_create_folder_raw(
    token: &str,
    name: &str,
    parent_id: Option<&str>,
) -> Result<GoogleDriveRemoteFolder, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("만들 폴더 이름을 입력해 주세요.".to_string());
    }
    let mut payload = json!({
        "name": trimmed,
        "mimeType": "application/vnd.google-apps.folder"
    });
    if let Some(pid) = parent_id.filter(|s| !s.trim().is_empty() && *s != "root") {
        payload["parents"] = json!([pid]);
    }
    let resp = gdrive_http_client()
        .post("https://www.googleapis.com/drive/v3/files")
        .bearer_auth(token)
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("Google Drive 폴더 생성 실패: {e}"))?;
    let status = resp.status();
    if !status.is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(format_gdrive_api_error("Google Drive 폴더 생성", status, &body));
    }
    let val: Value = resp.json().await.map_err(|e| e.to_string())?;
    let id = val
        .get("id")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .ok_or_else(|| "Google Drive 폴더 ID를 받지 못했어요.".to_string())?;
    let created_name = val
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or(trimmed)
        .to_string();
    Ok(GoogleDriveRemoteFolder {
        id,
        name: created_name,
    })
}

pub async fn list_remote_folders(
    db_mutex: &Mutex<Database>,
    parent_id: Option<&str>,
) -> Result<Vec<GoogleDriveRemoteFolder>, String> {
    let settings = {
        let db = db_mutex.lock().map_err(|_| "DB lock poisoned".to_string())?;
        db.get_settings()?
    };
    let token = refresh_oauth_access_token(&settings).await?;
    let parent = parent_id
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or("root");
    let q = format!(
        "'{}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false",
        parent.replace('\'', "\\'")
    );
    let resp = gdrive_http_client()
        .get("https://www.googleapis.com/drive/v3/files")
        .bearer_auth(&token)
        .query(&[
            ("q", q.as_str()),
            ("orderBy", "name"),
            ("pageSize", "100"),
            ("fields", "files(id,name)"),
        ])
        .send()
        .await
        .map_err(|e| format!("Google Drive 폴더 목록 조회 실패: {e}"))?;
    let status = resp.status();
    if !status.is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(format_gdrive_api_error("Google Drive 폴더 목록 조회", status, &body));
    }
    let val: Value = resp.json().await.map_err(|e| e.to_string())?;
    let mut folders = Vec::new();
    if let Some(arr) = val.get("files").and_then(|f| f.as_array()) {
        for item in arr {
            if let (Some(id), Some(name)) = (
                item.get("id").and_then(|v| v.as_str()),
                item.get("name").and_then(|v| v.as_str()),
            ) {
                folders.push(GoogleDriveRemoteFolder {
                    id: id.to_string(),
                    name: name.to_string(),
                });
            }
        }
    }
    Ok(folders)
}

pub async fn create_remote_folder(
    db_mutex: &Mutex<Database>,
    name: &str,
    parent_id: Option<&str>,
) -> Result<GoogleDriveRemoteFolder, String> {
    let settings = {
        let db = db_mutex.lock().map_err(|_| "DB lock poisoned".to_string())?;
        db.get_settings()?
    };
    let token = refresh_oauth_access_token(&settings).await?;
    gdrive_create_folder_raw(&token, name, parent_id).await
}

async fn gdrive_list_existing_files(
    token: &str,
    folder_id: &str,
) -> Result<HashMap<String, (String, u64)>, String> {
    let mut map: HashMap<String, (String, u64)> = HashMap::new();
    let mut page_token: Option<String> = None;
    let q = format!(
        "'{}' in parents and trashed = false and mimeType != 'application/vnd.google-apps.folder'",
        folder_id.replace('\'', "\\'")
    );
    loop {
        let mut params = vec![
            ("q", q.clone()),
            ("pageSize", "1000".to_string()),
            ("fields", "nextPageToken,files(id,name,size)".to_string()),
        ];
        if let Some(ref pt) = page_token {
            params.push(("pageToken", pt.clone()));
        }
        let resp = gdrive_http_client()
            .get("https://www.googleapis.com/drive/v3/files")
            .bearer_auth(token)
            .query(&params)
            .send()
            .await
            .map_err(|e| format!("Google Drive 파일 목록 조회 실패: {e}"))?;
        let status = resp.status();
        if !status.is_success() {
            let body = resp.text().await.unwrap_or_default();
            return Err(format_gdrive_api_error("Google Drive 파일 목록 조회", status, &body));
        }
        let val: Value = resp.json().await.map_err(|e| e.to_string())?;
        if let Some(arr) = val.get("files").and_then(|f| f.as_array()) {
            for item in arr {
                if let (Some(id), Some(name)) = (
                    item.get("id").and_then(|v| v.as_str()),
                    item.get("name").and_then(|v| v.as_str()),
                ) {
                    let size = item
                        .get("size")
                        .and_then(|v| v.as_str())
                        .and_then(|s| s.parse::<u64>().ok())
                        .unwrap_or(0);
                    map.insert(name.to_string(), (id.to_string(), size));
                }
            }
        }
        match val.get("nextPageToken").and_then(|v| v.as_str()) {
            Some(next) if !next.is_empty() => page_token = Some(next.to_string()),
            _ => break,
        }
    }
    Ok(map)
}

async fn gdrive_ensure_target_image_folder(
    db_mutex: &Mutex<Database>,
    token: &str,
    settings: &AppSettings,
) -> Result<(String, String), String> {
    let saved_id = settings.gdrive_remote_folder_id.trim();
    if !saved_id.is_empty() {
        let resp = gdrive_http_client()
            .get(format!("https://www.googleapis.com/drive/v3/files/{saved_id}"))
            .bearer_auth(token)
            .query(&[("fields", "id,name,trashed")])
            .send()
            .await
            .map_err(|e| format!("Google Drive 폴더 확인 실패: {e}"))?;
        if resp.status().is_success() {
            if let Ok(val) = resp.json::<Value>().await {
                let trashed = val.get("trashed").and_then(|v| v.as_bool()).unwrap_or(false);
                if !trashed {
                    let label = if !settings.gdrive_remote_folder_name.trim().is_empty() {
                        settings.gdrive_remote_folder_name.trim().to_string()
                    } else {
                        val.get("name")
                            .and_then(|v| v.as_str())
                            .unwrap_or("StoryChat_Images")
                            .to_string()
                    };
                    return Ok((saved_id.to_string(), label));
                }
            }
        } else {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            if status.as_u16() == 403 {
                return Err(format_gdrive_api_error("Google Drive 폴더 확인", status, &body));
            }
        }
    }

    // Default folder: StoryChat_Images in root
    let folder_id = if let Some(existing) =
        gdrive_find_file(token, "StoryChat_Images", Some("root"), true).await?
    {
        existing
    } else {
        gdrive_create_folder_raw(token, "StoryChat_Images", Some("root"))
            .await?
            .id
    };
    let folder_label = "내 드라이브 / StoryChat_Images".to_string();
    if let Ok(db) = db_mutex.lock() {
        if let Ok(mut s) = db.get_settings() {
            s.gdrive_remote_folder_id = folder_id.clone();
            s.gdrive_remote_folder_name = folder_label.clone();
            if let Ok(payload) = serde_json::to_string_pretty(&s) {
                let _ = fs::write(db.settings_json_path(), payload.as_bytes());
            }
        }
    }
    Ok((folder_id, folder_label))
}

async fn gdrive_upload_file_bytes(
    token: &str,
    folder_id: &str,
    file_name: &str,
    content_type: &str,
    bytes: Vec<u8>,
    existing_id: Option<&str>,
) -> Result<String, String> {
    let client = gdrive_http_client();
    if let Some(eid) = existing_id {
        let resp = client
            .patch(format!(
                "https://www.googleapis.com/upload/drive/v3/files/{eid}?uploadType=media&fields=id"
            ))
            .bearer_auth(token)
            .header("Content-Type", content_type)
            .body(bytes)
            .send()
            .await
            .map_err(|e| format!("Google Drive 업로드 실패: {e}"))?;
        let status = resp.status();
        if !status.is_success() {
            let body = resp.text().await.unwrap_or_default();
            return Err(format_gdrive_api_error("Google Drive 파일 갱신", status, &body));
        }
        return Ok(eid.to_string());
    }

    let boundary = format!("storychat_boundary_{}", Uuid::new_v4().simple());
    let meta = json!({
        "name": file_name,
        "parents": [folder_id]
    });
    let mut body = Vec::with_capacity(bytes.len() + 512);
    body.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{}\r\n--{boundary}\r\nContent-Type: {content_type}\r\n\r\n",
            meta
        )
        .as_bytes(),
    );
    body.extend_from_slice(&bytes);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());

    let resp = client
        .post("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id")
        .bearer_auth(token)
        .header(
            "Content-Type",
            format!("multipart/related; boundary={boundary}"),
        )
        .body(body)
        .send()
        .await
        .map_err(|e| format!("Google Drive 파일 업로드 실패: {e}"))?;
    let status = resp.status();
    if !status.is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(format_gdrive_api_error("Google Drive 이미지 업로드", status, &body));
    }
    let val: Value = resp.json().await.unwrap_or(json!({}));
    Ok(val
        .get("id")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string())
}

async fn gdrive_delete_file(token: &str, file_id: &str) -> Result<(), String> {
    let resp = gdrive_http_client()
        .delete(format!("https://www.googleapis.com/drive/v3/files/{file_id}"))
        .bearer_auth(token)
        .send()
        .await
        .map_err(|e| format!("Google Drive 파일 삭제 실패: {e}"))?;
    let status = resp.status();
    // 200, 204, or 404 (already deleted on Drive) are all cleanly handled
    if status.is_success() || status.as_u16() == 404 {
        return Ok(());
    }
    let body = resp.text().await.unwrap_or_default();
    Err(format_gdrive_api_error("Google Drive 파일 삭제", status, &body))
}

async fn gdrive_download_file(token: &str, file_id: &str) -> Result<Vec<u8>, String> {
    let resp = gdrive_http_client()
        .get(format!(
            "https://www.googleapis.com/drive/v3/files/{file_id}?alt=media"
        ))
        .bearer_auth(token)
        .send()
        .await
        .map_err(|e| format!("Google Drive 다운로드 실패: {e}"))?;
    let status = resp.status();
    if !status.is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(format_gdrive_api_error("Google Drive 다운로드", status, &body));
    }
    resp.bytes()
        .await
        .map(|b| b.to_vec())
        .map_err(|e| format!("Google Drive 파일 읽기 실패: {e}"))
}

fn collect_local_images_for_upload(
    db: &Database,
    specific_paths: Option<&[String]>,
) -> Vec<(PathBuf, String)> {
    let mut items: Vec<(PathBuf, String)> = Vec::new();
    let mut seen_names: HashMap<String, usize> = HashMap::new();
    let mut push_file = |path: PathBuf, prefix: Option<&str>| {
        if !path.is_file() {
            return;
        }
        let Some(orig_name) = path.file_name().and_then(|n| n.to_str()) else {
            return;
        };
        let base_name = match prefix {
            Some(p) if !p.is_empty() && !orig_name.starts_with(p) => format!("{p}_{orig_name}"),
            _ => orig_name.to_string(),
        };
        let final_name = if let Some(count) = seen_names.get_mut(&base_name) {
            *count += 1;
            let stem = Path::new(&base_name)
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("image");
            let ext = Path::new(&base_name)
                .extension()
                .and_then(|s| s.to_str())
                .unwrap_or("png");
            format!("{stem}_{count}.{ext}")
        } else {
            seen_names.insert(base_name.clone(), 0);
            base_name
        };
        items.push((path, final_name));
    };

    if let Some(paths) = specific_paths {
        // Build deterministic lookup from DB so single-file uploads match full-sync filenames!
        let mut book_prefix_by_path: HashMap<String, String> = HashMap::new();
        if let Ok(mut stmt) = db.conn.prepare(
            "SELECT i.file_path, b.title FROM images i LEFT JOIN books b ON b.id = i.book_id",
        ) {
            if let Ok(rows) = stmt.query_map([], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?))
            }) {
                for (fp, title) in rows.flatten() {
                    if let Some(pref) = title
                        .as_deref()
                        .map(sanitize_drive_filename_prefix)
                        .filter(|s| !s.is_empty())
                    {
                        book_prefix_by_path.insert(fp, pref);
                    }
                }
            }
        }
        let studio_root = db.data_dir.join("studio_images");
        for raw in paths {
            let trimmed = raw.trim();
            let p = PathBuf::from(trimmed);
            let prefix = if p.starts_with(&studio_root) {
                Some("studio".to_string())
            } else {
                book_prefix_by_path.get(trimmed).cloned()
            };
            push_file(p, prefix.as_deref());
        }
        return items;
    }

    // 1. Studio images
    if let Ok(mut stmt) = db
        .conn
        .prepare("SELECT file_path FROM studio_images ORDER BY created_at ASC")
    {
        if let Ok(rows) = stmt.query_map([], |r| r.get::<_, String>(0)) {
            for fp in rows.flatten() {
                push_file(PathBuf::from(fp), Some("studio"));
            }
        }
    }

    // 2. Book images (prefix with book title for easy browsing in Google Drive)
    if let Ok(mut stmt) = db.conn.prepare(
        "SELECT i.file_path, b.title FROM images i LEFT JOIN books b ON b.id = i.book_id ORDER BY i.created_at ASC",
    ) {
        if let Ok(rows) = stmt.query_map([], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?))
        }) {
            for row in rows.flatten() {
                let prefix = row
                    .1
                    .as_deref()
                    .map(sanitize_drive_filename_prefix)
                    .filter(|s| !s.is_empty());
                push_file(PathBuf::from(row.0), prefix.as_deref());
            }
        }
    }

    items
}

async fn upload_images_via_oauth(
    db_mutex: &Mutex<Database>,
    settings: &AppSettings,
    specific_paths: Option<&[String]>,
) -> Result<GoogleDriveSyncResult, String> {
    let token = refresh_oauth_access_token(settings).await?;
    let (folder_id, folder_label) =
        gdrive_ensure_target_image_folder(db_mutex, &token, settings).await?;

    let (items, book_count, message_count, total_db_images) = {
        let db = db_mutex.lock().map_err(|_| "DB lock poisoned".to_string())?;
        let items = collect_local_images_for_upload(&db, specific_paths);
        let (bc, mc, ic, sc) = count_db_stats(&db.conn);
        (items, bc, mc, ic + sc)
    };

    if items.is_empty() {
        let now = Utc::now().to_rfc3339();
        return Ok(GoogleDriveSyncResult {
            status: "ok".to_string(),
            mode: "oauth".to_string(),
            direction: "push".to_string(),
            detail: "업로드할 이미지가 아직 없어요. 이미지를 먼저 생성해 주세요.".to_string(),
            last_synced_at: now,
            reloaded: false,
            book_count,
            message_count,
            image_count: total_db_images,
        });
    }

    let existing_map = gdrive_list_existing_files(&token, &folder_id).await?;
    let mut uploaded = 0usize;
    let mut skipped = 0usize;
    let mut tracked_updates: Vec<(String, String, String)> = Vec::new();
    let mut to_upload: Vec<(PathBuf, String, String, Option<String>)> = Vec::new();

    for (local_path, remote_name) in &items {
        let local_path_str = local_path.to_string_lossy().to_string();
        let local_size = fs::metadata(local_path).map(|m| m.len()).unwrap_or(0);
        let existing_id = match existing_map.get(remote_name) {
            Some((id, remote_size)) if *remote_size == local_size && local_size > 0 => {
                skipped += 1;
                tracked_updates.push((local_path_str, id.clone(), remote_name.clone()));
                continue;
            }
            Some((id, _)) => Some(id.clone()),
            None => None,
        };
        to_upload.push((
            local_path.clone(),
            local_path_str,
            remote_name.clone(),
            existing_id,
        ));
    }

    // Upload up to 4 images concurrently for 3-4x faster batch sync
    if !to_upload.is_empty() {
        let sem = Arc::new(Semaphore::new(4));
        let mut join_set: JoinSet<Result<(String, String, String), String>> = JoinSet::new();
        for (local_path, local_path_str, remote_name, existing_id) in to_upload {
            let permit = sem
                .clone()
                .acquire_owned()
                .await
                .map_err(|_| "동시 업로드 슬롯 획득 실패".to_string())?;
            let tok = token.clone();
            let fid = folder_id.clone();
            join_set.spawn(async move {
                let _permit = permit;
                let bytes = tokio::fs::read(&local_path)
                    .await
                    .map_err(|e| format!("이미지 파일 읽기 실패 ({}): {e}", local_path.display()))?;
                let mime = image_mime_type(&local_path);
                let drive_id = gdrive_upload_file_bytes(
                    &tok,
                    &fid,
                    &remote_name,
                    mime,
                    bytes,
                    existing_id.as_deref(),
                )
                .await?;
                Ok((local_path_str, drive_id, remote_name))
            });
        }
        let mut first_err: Option<String> = None;
        while let Some(res) = join_set.join_next().await {
            match res {
                Ok(Ok((lp, did, rname))) => {
                    if !did.is_empty() {
                        tracked_updates.push((lp, did, rname));
                    }
                    uploaded += 1;
                }
                Ok(Err(e)) => {
                    if first_err.is_none() {
                        first_err = Some(e);
                    }
                }
                Err(e) => {
                    if first_err.is_none() {
                        first_err = Some(format!("업로드 작업 오류: {e}"));
                    }
                }
            }
        }
        if let Some(err) = first_err {
            // Persist any already-succeeded uploads before surfacing the error
            let now = Utc::now().to_rfc3339();
            if let Ok(db) = db_mutex.lock() {
                let _ = db.upsert_gdrive_uploaded_files_batch(&tracked_updates, &folder_id, &now);
            }
            return Err(err);
        }
    }

    let now = Utc::now().to_rfc3339();
    if let Ok(db) = db_mutex.lock() {
        let _ = db.upsert_gdrive_uploaded_files_batch(&tracked_updates, &folder_id, &now);
        update_last_synced_in_settings(&db, &now);
    }

    let detail = if uploaded > 0 {
        if skipped > 0 {
            format!(
                "Google Drive 「{folder_label}」에 새 이미지 {uploaded}장 업로드 완료 (기존 {skipped}장 유지)"
            )
        } else {
            format!("Google Drive 「{folder_label}」에 이미지 {uploaded}장 업로드 완료!")
        }
    } else {
        format!("Google Drive 「{folder_label}」가 이미 최신 상태예요 (이미지 {skipped}장)")
    };

    Ok(GoogleDriveSyncResult {
        status: "ok".to_string(),
        mode: "oauth".to_string(),
        direction: "push".to_string(),
        detail,
        last_synced_at: now,
        reloaded: false,
        book_count,
        message_count,
        image_count: uploaded + skipped,
    })
}

async fn sync_oauth_smart(
    db_mutex: &Mutex<Database>,
    settings: &AppSettings,
    direction: &str,
) -> Result<GoogleDriveSyncResult, String> {
    if direction == "pull" {
        let token = refresh_oauth_access_token(settings).await?;
        let Some(folder_id) = gdrive_find_file(&token, "StoryChat_Sync", None, true).await? else {
            return Err("Google Drive에 저장된 전체 백업(StoryChat_Sync)이 아직 없어요.".to_string());
        };
        let Some(zip_id) =
            gdrive_find_file(&token, "storychat_sync_latest.zip", Some(&folder_id), false).await?
        else {
            return Err("Google Drive에 저장된 백업 파일이 아직 없어요.".to_string());
        };
        let bytes = gdrive_download_file(&token, &zip_id).await?;
        let tmp_zip =
            std::env::temp_dir().join(format!("storychat_gdrive_pull_{}.zip", Uuid::new_v4()));
        fs::write(&tmp_zip, &bytes).map_err(|e| format!("임시 ZIP 저장 실패: {e}"))?;
        let restore_res = restore_full_backup(db_mutex, &tmp_zip);
        let _ = fs::remove_file(&tmp_zip);
        let restored = restore_res?;
        let now = Utc::now().to_rfc3339();
        if let Ok(db) = db_mutex.lock() {
            preserve_local_cloud_settings_after_restore(&db, settings, &now);
        }
        return Ok(GoogleDriveSyncResult {
            status: "ok".to_string(),
            mode: "oauth".to_string(),
            direction: "pull".to_string(),
            detail: format!(
                "Google Drive에서 최신 데이터 불러오기 완료 (책 {}권 · 이미지 {}장)",
                restored.book_count,
                restored.image_count + restored.studio_image_count
            ),
            last_synced_at: now,
            reloaded: true,
            book_count: restored.book_count,
            message_count: restored.message_count,
            image_count: restored.image_count + restored.studio_image_count,
        });
    }

    // Default ("auto" or "push"): upload actual image files (PNG/JPG/WebP) directly into the user's chosen Drive folder!
    upload_images_via_oauth(db_mutex, settings, None).await
}

/// Upload specific image files (or all local images when `file_paths` is None) straight to Google Drive.
pub async fn upload_images_to_gdrive(
    db_mutex: &Mutex<Database>,
    file_paths: Option<Vec<String>>,
) -> Result<GoogleDriveSyncResult, String> {
    let _guard = sync_lock().lock().await;
    let settings = {
        let db = db_mutex.lock().map_err(|_| "DB lock poisoned".to_string())?;
        db.get_settings()?
    };

    let res = if settings.gdrive_sync_mode == "oauth"
        || !settings.gdrive_oauth_refresh_token.trim().is_empty()
    {
        upload_images_via_oauth(db_mutex, &settings, file_paths.as_deref()).await
    } else {
        let folder = settings.gdrive_sync_folder.trim().to_string();
        if folder.is_empty() {
            return Err("먼저 환경 설정 → 일반에서 Google 계정 로그인 또는 Google Drive 폴더를 설정해 주세요.".to_string());
        }
        if let Some(ref paths) = file_paths {
            let target_dir = PathBuf::from(&folder).join("images");
            fs::create_dir_all(&target_dir)
                .map_err(|e| format!("Google Drive 이미지 폴더 생성 실패: {e}"))?;
            let mut copied = 0usize;
            for raw in paths {
                let p = PathBuf::from(raw.trim());
                if p.is_file() {
                    if let Some(name) = p.file_name() {
                        fs::copy(&p, target_dir.join(name))
                            .map_err(|e| format!("이미지 복사 실패: {e}"))?;
                        copied += 1;
                    }
                }
            }
            let now = Utc::now().to_rfc3339();
            if let Ok(db) = db_mutex.lock() {
                for raw in paths {
                    let p = PathBuf::from(raw.trim());
                    if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
                        let _ = db.upsert_gdrive_uploaded_file(
                            raw.trim(),
                            &target_dir.join(name).to_string_lossy(),
                            name,
                            &folder,
                            &now,
                        );
                    }
                }
            }
            Ok(GoogleDriveSyncResult {
                status: "ok".to_string(),
                mode: "folder".to_string(),
                direction: "push".to_string(),
                detail: format!("Google Drive 폴더에 이미지 {copied}장 저장 완료!"),
                last_synced_at: now,
                reloaded: false,
                book_count: 0,
                message_count: 0,
                image_count: copied,
            })
        } else {
            push_to_sync_folder(db_mutex, Path::new(&folder))
        }
    };

    if let Ok(ref ok) = res {
        crate::local_llm::push_engine_log("GoogleDrive", ok.detail.clone());
    } else if let Err(ref err) = res {
        crate::local_llm::push_engine_log("GoogleDrive", format!("업로드 실패: {err}"));
    }
    res
}

/// Delete specific images from Google Drive (leaves local files untouched; caller deletes local separately if desired).
pub async fn delete_images_from_gdrive(
    db_mutex: &Mutex<Database>,
    file_paths: Vec<String>,
) -> Result<GoogleDriveSyncResult, String> {
    if file_paths.is_empty() {
        return Err("삭제할 이미지를 선택해 주세요.".to_string());
    }
    let _guard = sync_lock().lock().await;
    let settings = {
        let db = db_mutex.lock().map_err(|_| "DB lock poisoned".to_string())?;
        db.get_settings()?
    };

    let mut deleted = 0usize;
    let now = Utc::now().to_rfc3339();

    if settings.gdrive_sync_mode == "oauth"
        || !settings.gdrive_oauth_refresh_token.trim().is_empty()
    {
        let token = refresh_oauth_access_token(&settings).await?;
        let mut to_lookup_in_folder: Vec<(String, String)> = Vec::new();
        let mut direct_targets: Vec<(String, String)> = Vec::new();

        {
            let db = db_mutex.lock().map_err(|_| "DB lock poisoned".to_string())?;
            let resolved_items = collect_local_images_for_upload(&db, Some(&file_paths));
            let name_by_path: HashMap<String, String> = resolved_items
                .into_iter()
                .map(|(p, n)| (p.to_string_lossy().to_string(), n))
                .collect();

            for raw in &file_paths {
                let fp = raw.trim().to_string();
                if let Some((did, _)) = db.get_gdrive_uploaded_file_id(&fp) {
                    if !did.is_empty() && !did.contains('\\') && !did.contains('/') {
                        direct_targets.push((fp, did));
                        continue;
                    }
                }
                if let Some(rname) = name_by_path.get(&fp) {
                    to_lookup_in_folder.push((fp, rname.clone()));
                } else if let Some(fname) = Path::new(&fp)
                    .file_name()
                    .and_then(|n| n.to_str())
                    .map(|s| s.to_string())
                {
                    to_lookup_in_folder.push((fp, fname));
                }
            }
        }

        let mut all_delete_targets: Vec<(String, String)> = direct_targets;

        if !to_lookup_in_folder.is_empty() && !settings.gdrive_remote_folder_id.trim().is_empty() {
            let existing =
                gdrive_list_existing_files(&token, settings.gdrive_remote_folder_id.trim()).await?;
            for (fp, rname) in &to_lookup_in_folder {
                let fallback_orig = Path::new(fp)
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("");
                let matched_id = existing
                    .get(rname)
                    .or_else(|| existing.get(fallback_orig))
                    .map(|(id, _)| id.clone());
                if let Some(did) = matched_id {
                    all_delete_targets.push((fp.clone(), did));
                } else if let Ok(db) = db_mutex.lock() {
                    let _ = db.delete_gdrive_uploaded_record(fp);
                }
            }
        }

        if !all_delete_targets.is_empty() {
            let sem = Arc::new(Semaphore::new(4));
            let mut join_set: JoinSet<Result<String, String>> = JoinSet::new();
            for (fp, did) in all_delete_targets {
                let permit = sem
                    .clone()
                    .acquire_owned()
                    .await
                    .map_err(|_| "동시 삭제 슬롯 획득 실패".to_string())?;
                let tok = token.clone();
                join_set.spawn(async move {
                    let _permit = permit;
                    gdrive_delete_file(&tok, &did).await?;
                    Ok(fp)
                });
            }
            let mut deleted_paths: Vec<String> = Vec::new();
            let mut first_err: Option<String> = None;
            while let Some(res) = join_set.join_next().await {
                match res {
                    Ok(Ok(fp)) => {
                        deleted += 1;
                        deleted_paths.push(fp);
                    }
                    Ok(Err(e)) => {
                        if first_err.is_none() {
                            first_err = Some(e);
                        }
                    }
                    Err(e) => {
                        if first_err.is_none() {
                            first_err = Some(format!("삭제 작업 오류: {e}"));
                        }
                    }
                }
            }
            if let Ok(db) = db_mutex.lock() {
                for fp in &deleted_paths {
                    let _ = db.delete_gdrive_uploaded_record(fp);
                }
            }
            if let Some(err) = first_err {
                return Err(err);
            }
        }

        let detail = if deleted > 0 {
            format!("Google Drive에서 이미지 {deleted}장 삭제 완료!")
        } else {
            "Google Drive에 해당 이미지가 이미 없어요.".to_string()
        };
        crate::local_llm::push_engine_log("GoogleDrive", detail.clone());
        return Ok(GoogleDriveSyncResult {
            status: "ok".to_string(),
            mode: "oauth".to_string(),
            direction: "delete".to_string(),
            detail,
            last_synced_at: now,
            reloaded: false,
            book_count: 0,
            message_count: 0,
            image_count: deleted,
        });
    }

    // Folder sync mode
    let folder = settings.gdrive_sync_folder.trim().to_string();
    if folder.is_empty() {
        return Err("Google Drive가 아직 연결되지 않았어요.".to_string());
    }
    let sync_root = PathBuf::from(&folder);
    for raw in &file_paths {
        let fp = raw.trim();
        let name = Path::new(fp).file_name();
        if let Some(fname) = name {
            for candidate in [
                sync_root.join("images").join(fname),
                sync_root.join("studio_images").join(fname),
            ] {
                if candidate.is_file() && fs::remove_file(&candidate).is_ok() {
                    deleted += 1;
                }
            }
        }
        if let Ok(db) = db_mutex.lock() {
            if let Some((tracked_path, _)) = db.get_gdrive_uploaded_file_id(fp) {
                let tp = PathBuf::from(&tracked_path);
                if tp.is_file() && fs::remove_file(&tp).is_ok() {
                    deleted += 1;
                }
            }
            let _ = db.delete_gdrive_uploaded_record(fp);
        }
    }

    Ok(GoogleDriveSyncResult {
        status: "ok".to_string(),
        mode: "folder".to_string(),
        direction: "delete".to_string(),
        detail: format!("Google Drive 폴더에서 이미지 {deleted}장 삭제 완료!"),
        last_synced_at: now,
        reloaded: false,
        book_count: 0,
        message_count: 0,
        image_count: deleted,
    })
}

/// Unified entry point for both Folder and OAuth Google Drive sync (`direction`: "auto" | "push" | "pull").
pub async fn run_gdrive_sync(
    db_mutex: &Mutex<Database>,
    direction: &str,
) -> Result<GoogleDriveSyncResult, String> {
    let _guard = sync_lock().lock().await;
    let settings = {
        let db = db_mutex.lock().map_err(|_| "DB lock poisoned".to_string())?;
        db.get_settings()?
    };

    let res = if settings.gdrive_sync_mode == "oauth" {
        sync_oauth_smart(db_mutex, &settings, direction).await
    } else {
        let folder = settings.gdrive_sync_folder.trim().to_string();
        if folder.is_empty() {
            return Err("Google Drive 동기화 폴더를 먼저 선택해 주세요.".to_string());
        }
        sync_folder_smart(db_mutex, Path::new(&folder), direction)
    };

    if let Ok(ref ok) = res {
        crate::local_llm::push_engine_log("GoogleDrive", ok.detail.clone());
    } else if let Err(ref err) = res {
        crate::local_llm::push_engine_log("GoogleDrive", format!("동기화 실패: {err}"));
    }
    res
}

#[cfg(test)]
mod gdrive_tests {
    use super::*;
    use crate::models::CreateBookInput;

    #[test]
    fn incremental_folder_sync_pushes_and_pulls_across_pcs() {
        let dir_pc1 = std::env::temp_dir().join(format!("sc_gd_pc1_{}", Uuid::new_v4()));
        let dir_pc2 = std::env::temp_dir().join(format!("sc_gd_pc2_{}", Uuid::new_v4()));
        let drive_dir = std::env::temp_dir().join(format!("sc_gd_cloud_{}", Uuid::new_v4()));

        let db1_mutex = Mutex::new(Database::init(dir_pc1.clone()).unwrap());
        {
            let db1 = db1_mutex.lock().unwrap();
            let book = db1
                .create_book(CreateBookInput {
                    title: "구글드라이브 동기화 소설".to_string(),
                    subtitle: None,
                    genre: "로맨스".to_string(),
                    concept: "클라우드 동기화 테스트".to_string(),
                    characters: None,
                    art_style: "anime".to_string(),
                    narrator_tone: None,
                    auto_image: Some(false),
                    is_adult: Some(false),
                    adult_intensity: None,
                    player_gender: None,
                    player_name: None,
                    player_persona: None,
                    image_provider: None,
                    image_model: None,
                    lora_name: None,
                    lora_strength: None,
                    chat_provider: None,
                    chat_model: None,
                    agy_model: None,
                })
                .unwrap();
            let img = db1.book_images_dir(&book.id).unwrap().join("c1.png");
            fs::write(&img, b"img-bytes-1").unwrap();
            db1.insert_image(
                "img-sync-1",
                &book.id,
                None,
                &img.to_string_lossy(),
                "장면",
                "첫 장면",
                "prompt",
                "anime",
                1,
            )
            .unwrap();
        }

        // Push from PC1 to Drive folder
        let push_res = push_to_sync_folder(&db1_mutex, &drive_dir).unwrap();
        assert_eq!(push_res.direction, "push");
        assert_eq!(push_res.book_count, 1);
        assert_eq!(push_res.image_count, 1);

        // Second push should copy 0 unchanged files (incremental!)
        let copied_second =
            sync_dir_incremental(&dir_pc1.join("books"), &drive_dir.join("books")).unwrap();
        assert_eq!(copied_second, 0);

        // Pull into brand new PC2
        let db2_mutex = Mutex::new(Database::init(dir_pc2.clone()).unwrap());
        let pull_res = pull_from_sync_folder(&db2_mutex, &drive_dir).unwrap();
        assert_eq!(pull_res.direction, "pull");
        assert!(pull_res.reloaded);
        assert_eq!(pull_res.book_count, 1);

        let db2 = db2_mutex.lock().unwrap();
        let books2 = db2.list_books().unwrap();
        assert_eq!(books2[0].title, "구글드라이브 동기화 소설");
        let imgs2 = db2.list_images(&books2[0].id).unwrap();
        assert!(Path::new(&imgs2[0].file_path).exists());

        drop(db2);
        drop(db2_mutex);
        drop(db1_mutex);
        let _ = fs::remove_dir_all(&dir_pc1);
        let _ = fs::remove_dir_all(&dir_pc2);
        let _ = fs::remove_dir_all(&drive_dir);
    }

    #[test]
    fn auto_direction_picks_pull_when_other_device_is_newer() {
        let remote = SyncMeta {
            schema_version: 1,
            updated_at: "2026-12-28T10:00:00Z".to_string(),
            device_id: "OTHER_PC/user".to_string(),
            book_count: 3,
            message_count: 20,
            image_count: 5,
            studio_image_count: 2,
        };
        assert_eq!(
            decide_auto_direction(
                Some(&remote),
                "2026-12-28T09:00:00Z",
                "2026-12-28T09:05:00Z",
                "MY_PC/user"
            ),
            "pull"
        );
        assert_eq!(
            decide_auto_direction(
                Some(&remote),
                "2026-12-28T11:00:00Z",
                "2026-12-28T09:05:00Z",
                "MY_PC/user"
            ),
            "push"
        );
    }

    #[test]
    fn formats_google_drive_403_errors_and_detects_image_mimes() {
        let disabled_body = r#"{"error":{"code":403,"message":"Google Drive API has not been used in project 123 before or it is disabled.","errors":[{"reason":"accessNotConfigured"}]}}"#;
        let msg1 = format_gdrive_api_error(
            "Google Drive 조회",
            reqwest::StatusCode::FORBIDDEN,
            disabled_body,
        );
        assert!(msg1.contains("Google Drive API"));
        assert!(msg1.contains("사용"));

        let scope_body = r#"{"error":{"code":403,"message":"Request had insufficient authentication scopes.","errors":[{"reason":"insufficientPermissions"}]}}"#;
        let msg2 = format_gdrive_api_error(
            "Google Drive 폴더 목록 조회",
            reqwest::StatusCode::FORBIDDEN,
            scope_body,
        );
        assert!(msg2.contains("권한"));
        assert!(msg2.contains("연결 해제"));

        assert_eq!(image_mime_type(Path::new("a.png")), "image/png");
        assert_eq!(image_mime_type(Path::new("b.JPG")), "image/jpeg");
        assert_eq!(image_mime_type(Path::new("c.webp")), "image/webp");
    }
}
