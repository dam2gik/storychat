use crate::backup::{count_db_stats, create_full_backup, rebase_db_file_paths, restore_full_backup};
use crate::db::Database;
use crate::models::{
    AppSettings, GoogleDriveDetectedFolder, GoogleDriveOAuthResult, GoogleDriveSyncResult,
};
use chrono::Utc;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::{Mutex as AsyncMutex, Notify};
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

    let scope = "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email";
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
    let refresh_token = token_json
        .get("refresh_token")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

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
    if !resp.status().is_success() {
        return Err(format!("Google Drive 조회 오류 (HTTP {})", resp.status()));
    }
    let val: Value = resp.json().await.map_err(|e| e.to_string())?;
    Ok(val
        .pointer("/files/0/id")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string()))
}

async fn gdrive_ensure_sync_folder(token: &str) -> Result<String, String> {
    if let Some(id) = gdrive_find_file(token, "StoryChat_Sync", None, true).await? {
        return Ok(id);
    }
    let resp = gdrive_http_client()
        .post("https://www.googleapis.com/drive/v3/files")
        .bearer_auth(token)
        .json(&json!({
            "name": "StoryChat_Sync",
            "mimeType": "application/vnd.google-apps.folder"
        }))
        .send()
        .await
        .map_err(|e| format!("Google Drive 폴더 생성 실패: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("Google Drive 폴더 생성 오류 (HTTP {})", resp.status()));
    }
    let val: Value = resp.json().await.map_err(|e| e.to_string())?;
    val.get("id")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .ok_or_else(|| "Google Drive 폴더 ID를 받지 못했어요.".to_string())
}

async fn gdrive_upload_or_update_file(
    token: &str,
    folder_id: &str,
    file_name: &str,
    content_type: &str,
    bytes: Vec<u8>,
) -> Result<(), String> {
    let client = gdrive_http_client();
    if let Some(existing_id) = gdrive_find_file(token, file_name, Some(folder_id), false).await? {
        let resp = client
            .patch(format!(
                "https://www.googleapis.com/upload/drive/v3/files/{existing_id}?uploadType=media"
            ))
            .bearer_auth(token)
            .header("Content-Type", content_type)
            .body(bytes)
            .send()
            .await
            .map_err(|e| format!("Google Drive 업로드 실패: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("Google Drive 파일 갱신 오류 (HTTP {})", resp.status()));
        }
        return Ok(());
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
        .post("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart")
        .bearer_auth(token)
        .header(
            "Content-Type",
            format!("multipart/related; boundary={boundary}"),
        )
        .body(body)
        .send()
        .await
        .map_err(|e| format!("Google Drive 파일 생성 실패: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("Google Drive 업로드 오류 (HTTP {})", resp.status()));
    }
    Ok(())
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
    if !resp.status().is_success() {
        return Err(format!("Google Drive 다운로드 오류 (HTTP {})", resp.status()));
    }
    resp.bytes()
        .await
        .map(|b| b.to_vec())
        .map_err(|e| format!("Google Drive 파일 읽기 실패: {e}"))
}

async fn sync_oauth_smart(
    db_mutex: &Mutex<Database>,
    settings: &AppSettings,
    direction: &str,
) -> Result<GoogleDriveSyncResult, String> {
    let token = refresh_oauth_access_token(settings).await?;
    let folder_id = gdrive_ensure_sync_folder(&token).await?;

    let remote_meta: Option<SyncMeta> =
        if let Some(meta_id) = gdrive_find_file(&token, "sync_meta.json", Some(&folder_id), false).await? {
            gdrive_download_file(&token, &meta_id)
                .await
                .ok()
                .and_then(|b| serde_json::from_slice(&b).ok())
        } else {
            None
        };

    let chosen_dir = if direction == "push" || direction == "pull" {
        direction
    } else {
        let local_latest_ts = {
            let db = db_mutex.lock().map_err(|_| "DB lock poisoned".to_string())?;
            latest_local_db_timestamp(&db.conn)
        };
        decide_auto_direction(
            remote_meta.as_ref(),
            &local_latest_ts,
            &settings.gdrive_last_synced_at,
            &current_device_id(),
        )
    };

    if chosen_dir == "pull" {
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

    // Push via ZIP backup
    let (zip_path, book_count, message_count, image_count, studio_count) = {
        let db = db_mutex.lock().map_err(|_| "DB lock poisoned".to_string())?;
        let bk = create_full_backup(&db, "backups", Some("gdrive_stage"))?;
        (
            PathBuf::from(bk.path),
            bk.book_count,
            bk.message_count,
            bk.image_count,
            bk.studio_image_count,
        )
    };
    let zip_bytes = fs::read(&zip_path).map_err(|e| format!("동기화 ZIP 읽기 실패: {e}"))?;
    let _ = fs::remove_file(&zip_path);

    let now = Utc::now().to_rfc3339();
    gdrive_upload_or_update_file(
        &token,
        &folder_id,
        "storychat_sync_latest.zip",
        "application/zip",
        zip_bytes,
    )
    .await?;

    let meta = SyncMeta {
        schema_version: 1,
        updated_at: now.clone(),
        device_id: current_device_id(),
        book_count,
        message_count,
        image_count,
        studio_image_count: studio_count,
    };
    let meta_bytes = serde_json::to_vec_pretty(&meta).unwrap_or_default();
    gdrive_upload_or_update_file(
        &token,
        &folder_id,
        "sync_meta.json",
        "application/json",
        meta_bytes,
    )
    .await?;

    if let Ok(db) = db_mutex.lock() {
        update_last_synced_in_settings(&db, &now);
    }

    Ok(GoogleDriveSyncResult {
        status: "ok".to_string(),
        mode: "oauth".to_string(),
        direction: "push".to_string(),
        detail: format!(
            "Google Drive 클라우드 업로드 완료 (책 {}권 · 이미지 {}장)",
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
}
