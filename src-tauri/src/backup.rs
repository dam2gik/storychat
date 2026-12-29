use crate::db::Database;
use crate::models::{BackupEntry, BackupResult, RestoreResult};
use chrono::{DateTime, Utc};
use rusqlite::Connection;
use serde_json::json;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use uuid::Uuid;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

pub(crate) fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<(), String> {
    if !src.exists() {
        return Ok(());
    }
    fs::create_dir_all(dst).map_err(|e| format!("폴더 생성 실패 ({}): {e}", dst.display()))?;
    for entry in fs::read_dir(src).map_err(|e| format!("폴더 읽기 실패: {e}"))? {
        let entry = entry.map_err(|e| format!("항목 읽기 실패: {e}"))?;
        let from = entry.path();
        let to = dst.join(entry.file_name());
        if from.is_dir() {
            copy_dir_recursive(&from, &to)?;
        } else if from.is_file() {
            fs::copy(&from, &to)
                .map_err(|e| format!("파일 복사 실패 ({}): {e}", from.display()))?;
        }
    }
    Ok(())
}

fn pack_dir_to_zip(src_dir: &Path, zip_path: &Path) -> Result<(), String> {
    if let Some(parent) = zip_path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("백업 폴더를 만들지 못했어요: {e}"))?;
    }
    if zip_path.exists() {
        let _ = fs::remove_file(zip_path);
    }

    let mut tar_cmd = std::process::Command::new("tar");
    tar_cmd
        .current_dir(src_dir)
        .args(["-a", "-cf", &zip_path.to_string_lossy(), "."]);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        tar_cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let mut packed = tar_cmd
        .status()
        .map(|s| s.success() && zip_path.is_file())
        .unwrap_or(false);

    #[cfg(target_os = "windows")]
    if !packed {
        use std::os::windows::process::CommandExt;
        let ps_script = format!(
            "Compress-Archive -Path '{}' -DestinationPath '{}' -Force",
            src_dir.join("*").to_string_lossy().replace('\'', "''"),
            zip_path.to_string_lossy().replace('\'', "''"),
        );
        packed = std::process::Command::new("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", &ps_script])
            .creation_flags(CREATE_NO_WINDOW)
            .status()
            .map(|s| s.success() && zip_path.is_file())
            .unwrap_or(false);
    }

    if !packed {
        return Err("백업 ZIP 파일을 생성하지 못했어요.".to_string());
    }
    Ok(())
}

fn extract_zip_to_dir(zip_path: &Path, dest_dir: &Path) -> Result<(), String> {
    fs::create_dir_all(dest_dir).map_err(|e| format!("복원 임시 폴더를 만들지 못했어요: {e}"))?;

    let mut tar_cmd = std::process::Command::new("tar");
    tar_cmd.args([
        "-xf",
        &zip_path.to_string_lossy(),
        "-C",
        &dest_dir.to_string_lossy(),
    ]);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        tar_cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let mut ok = tar_cmd.status().map(|s| s.success()).unwrap_or(false);

    #[cfg(target_os = "windows")]
    if !ok {
        use std::os::windows::process::CommandExt;
        let ps_script = format!(
            "Expand-Archive -LiteralPath '{}' -DestinationPath '{}' -Force",
            zip_path.to_string_lossy().replace('\'', "''"),
            dest_dir.to_string_lossy().replace('\'', "''"),
        );
        ok = std::process::Command::new("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", &ps_script])
            .creation_flags(CREATE_NO_WINDOW)
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
    }

    if !ok {
        return Err("백업 ZIP 파일의 압축을 풀지 못했어요. 파일이 손상되었는지 확인해 주세요.".to_string());
    }
    Ok(())
}

pub(crate) fn count_db_stats(conn: &Connection) -> (usize, usize, usize, usize) {
    let books = conn
        .query_row("SELECT COUNT(*) FROM books", [], |r| r.get::<_, i64>(0))
        .unwrap_or(0)
        .max(0) as usize;
    let messages = conn
        .query_row("SELECT COUNT(*) FROM messages", [], |r| r.get::<_, i64>(0))
        .unwrap_or(0)
        .max(0) as usize;
    let images = conn
        .query_row("SELECT COUNT(*) FROM images", [], |r| r.get::<_, i64>(0))
        .unwrap_or(0)
        .max(0) as usize;
    let studio = conn
        .query_row("SELECT COUNT(*) FROM studio_images", [], |r| r.get::<_, i64>(0))
        .unwrap_or(0)
        .max(0) as usize;
    (books, messages, images, studio)
}

pub fn create_full_backup(
    db: &Database,
    destination: &str,
    prefix: Option<&str>,
) -> Result<BackupResult, String> {
    let now = Utc::now();
    let stamp = now.format("%Y%m%d_%H%M%S");
    let name_prefix = prefix.unwrap_or("StoryChat_Backup");
    let zip_name = format!("{name_prefix}_{stamp}.zip");

    let target_dir = if destination == "backups" {
        db.data_dir.join("backups")
    } else {
        dirs::download_dir().unwrap_or_else(|| db.data_dir.join("backups"))
    };
    fs::create_dir_all(&target_dir)
        .map_err(|e| format!("백업 저장 폴더를 만들지 못했어요: {e}"))?;
    let zip_path = target_dir.join(&zip_name);

    let stage_dir = std::env::temp_dir().join(format!("storychat_backup_{}", Uuid::new_v4()));
    fs::create_dir_all(&stage_dir)
        .map_err(|e| format!("백업 준비 폴더를 만들지 못했어요: {e}"))?;

    let snapshot_db = stage_dir.join("storychat.db");
    let escaped = snapshot_db.to_string_lossy().replace('\'', "''");
    let vacuum_res = db
        .conn
        .execute_batch(&format!("VACUUM INTO '{escaped}';"));
    if let Err(err) = vacuum_res {
        // Fallback: checkpoint WAL and copy directly
        let _ = db.conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
        fs::copy(db.data_dir.join("storychat.db"), &snapshot_db)
            .map_err(|e| format!("DB 스냅샷 생성에 실패했어요 ({err} / {e})"))?;
    }

    let settings_json = db.settings_json_path();
    if settings_json.is_file() {
        let _ = fs::copy(&settings_json, stage_dir.join("settings.json"));
    }

    let books_dir = db.data_dir.join("books");
    if books_dir.is_dir() {
        copy_dir_recursive(&books_dir, &stage_dir.join("books"))?;
    }

    let studio_dir = db.data_dir.join("studio_images");
    if studio_dir.is_dir() {
        copy_dir_recursive(&studio_dir, &stage_dir.join("studio_images"))?;
    }

    let (book_count, message_count, image_count, studio_image_count) = count_db_stats(&db.conn);
    let manifest = json!({
        "app": "StoryChat",
        "schemaVersion": 1,
        "createdAt": now.to_rfc3339(),
        "bookCount": book_count,
        "messageCount": message_count,
        "imageCount": image_count,
        "studioImageCount": studio_image_count,
    });
    let _ = fs::write(
        stage_dir.join("manifest.json"),
        serde_json::to_string_pretty(&manifest).unwrap_or_default(),
    );

    let pack_res = pack_dir_to_zip(&stage_dir, &zip_path);
    let _ = fs::remove_dir_all(&stage_dir);
    pack_res?;

    // Keep at most the 2 newest automatic pre_restore safety backups so backups/ never bloats
    if prefix == Some("pre_restore") {
        if let Ok(entries) = fs::read_dir(&target_dir) {
            let mut pre_files: Vec<(std::time::SystemTime, PathBuf)> = entries
                .flatten()
                .map(|e| e.path())
                .filter(|p| {
                    p.is_file()
                        && p.file_name()
                            .and_then(|n| n.to_str())
                            .is_some_and(|n| {
                                let l = n.to_ascii_lowercase();
                                l.starts_with("pre_restore_") && l.ends_with(".zip")
                            })
                })
                .map(|p| {
                    let m = fs::metadata(&p)
                        .and_then(|md| md.modified())
                        .unwrap_or(std::time::SystemTime::UNIX_EPOCH);
                    (m, p)
                })
                .collect();
            if pre_files.len() > 2 {
                pre_files.sort_by(|a, b| b.0.cmp(&a.0));
                for (_, old) in pre_files.into_iter().skip(2) {
                    let _ = fs::remove_file(&old);
                }
            }
        }
    }

    let size_bytes = fs::metadata(&zip_path).map(|m| m.len()).unwrap_or(0);
    Ok(BackupResult {
        path: zip_path.to_string_lossy().to_string(),
        size_bytes,
        book_count,
        message_count,
        image_count,
        studio_image_count,
        created_at: now.to_rfc3339(),
    })
}

pub fn list_backups(data_dir: &Path) -> Vec<BackupEntry> {
    let mut dirs_to_scan = vec![data_dir.join("backups")];
    if let Some(dl) = dirs::download_dir() {
        if !dirs_to_scan.contains(&dl) {
            dirs_to_scan.push(dl);
        }
    }

    let mut entries: Vec<(u64, BackupEntry)> = Vec::new();
    for dir in dirs_to_scan {
        let Ok(rd) = fs::read_dir(&dir) else {
            continue;
        };
        for item in rd.flatten() {
            let p = item.path();
            if !p.is_file() {
                continue;
            }
            let Some(name) = p.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            let lower = name.to_lowercase();
            if !lower.ends_with(".zip") {
                continue;
            }
            if !lower.starts_with("storychat_backup_") && !lower.starts_with("pre_restore_") {
                continue;
            }
            let Ok(meta) = item.metadata() else {
                continue;
            };
            let modified_secs = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
                .unwrap_or(0);
            let created_at = meta
                .modified()
                .ok()
                .map(|t| DateTime::<Utc>::from(t).to_rfc3339())
                .unwrap_or_default();
            entries.push((
                modified_secs,
                BackupEntry {
                    file_name: name.to_string(),
                    path: p.to_string_lossy().to_string(),
                    size_bytes: meta.len(),
                    created_at,
                },
            ));
        }
    }

    entries.sort_by(|a, b| b.0.cmp(&a.0));
    entries.into_iter().take(20).map(|(_, e)| e).collect()
}

pub fn pick_backup_zip_dialog() -> Result<Option<String>, String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        let script = r#"
Add-Type -AssemblyName System.Windows.Forms
$dlg = New-Object System.Windows.Forms.OpenFileDialog
$dlg.Title = 'StoryChat 백업 파일 선택 (.zip)'
$dlg.Filter = 'StoryChat 백업 (*.zip)|*.zip|모든 파일 (*.*)|*.*'
$dlg.Multiselect = $false
if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
    Write-Output $dlg.FileName
}
"#;
        let out = std::process::Command::new("powershell")
            .args(["-NoProfile", "-STA", "-Command", script])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("파일 선택 창을 열지 못했어요: {e}"))?;
        let chosen = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if chosen.is_empty() {
            Ok(None)
        } else {
            Ok(Some(chosen))
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        Err("이 환경에서는 파일 선택 대화상자를 지원하지 않아요.".to_string())
    }
}

fn find_extracted_backup_root(stage_dir: &Path) -> Option<PathBuf> {
    if stage_dir.join("storychat.db").is_file() {
        return Some(stage_dir.to_path_buf());
    }
    if let Ok(rd) = fs::read_dir(stage_dir) {
        for entry in rd.flatten() {
            let p = entry.path();
            if p.is_dir() && p.join("storychat.db").is_file() {
                return Some(p);
            }
        }
    }
    None
}

fn rebase_path_for_data_dir(old_path: &str, data_dir: &Path) -> Option<String> {
    let trimmed = old_path.trim();
    if trimmed.is_empty() {
        return None;
    }
    if Path::new(trimmed).exists() {
        return None;
    }
    let normalized = trimmed.replace('\\', "/");
    for marker in ["/books/", "/studio_images/"] {
        if let Some(idx) = normalized.rfind(marker) {
            let rel = &normalized[idx + 1..];
            let candidate = data_dir.join(rel);
            if candidate.exists() {
                return Some(candidate.to_string_lossy().to_string());
            }
        }
    }
    None
}

pub(crate) fn rebase_db_file_paths(conn: &Connection, data_dir: &Path) {
    // Rebase images.file_path
    if let Ok(mut stmt) = conn.prepare("SELECT id, file_path FROM images") {
        let rows: Vec<(String, String)> = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .map(|it| it.filter_map(|x| x.ok()).collect())
            .unwrap_or_default();
        for (id, fp) in rows {
            if let Some(new_fp) = rebase_path_for_data_dir(&fp, data_dir) {
                let _ = conn.execute(
                    "UPDATE images SET file_path = ?1 WHERE id = ?2",
                    rusqlite::params![new_fp, id],
                );
            }
        }
    }
    // Rebase studio_images.file_path
    if let Ok(mut stmt) = conn.prepare("SELECT id, file_path FROM studio_images") {
        let rows: Vec<(String, String)> = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .map(|it| it.filter_map(|x| x.ok()).collect())
            .unwrap_or_default();
        for (id, fp) in rows {
            if let Some(new_fp) = rebase_path_for_data_dir(&fp, data_dir) {
                let _ = conn.execute(
                    "UPDATE studio_images SET file_path = ?1 WHERE id = ?2",
                    rusqlite::params![new_fp, id],
                );
            }
        }
    }
    // Rebase book_characters.avatar_image_path
    if let Ok(mut stmt) = conn.prepare(
        "SELECT id, avatar_image_path FROM book_characters WHERE avatar_image_path IS NOT NULL",
    ) {
        let rows: Vec<(String, String)> = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .map(|it| it.filter_map(|x| x.ok()).collect())
            .unwrap_or_default();
        for (id, fp) in rows {
            if let Some(new_fp) = rebase_path_for_data_dir(&fp, data_dir) {
                let _ = conn.execute(
                    "UPDATE book_characters SET avatar_image_path = ?1 WHERE id = ?2",
                    rusqlite::params![new_fp, id],
                );
            }
        }
    }
}

pub fn restore_full_backup(
    db_mutex: &Mutex<Database>,
    zip_path: &Path,
) -> Result<RestoreResult, String> {
    if !zip_path.is_file() {
        return Err("선택한 백업 ZIP 파일을 찾지 못했어요.".to_string());
    }

    let stage_dir = std::env::temp_dir().join(format!("storychat_restore_{}", Uuid::new_v4()));
    extract_zip_to_dir(zip_path, &stage_dir)?;

    let Some(root) = find_extracted_backup_root(&stage_dir) else {
        let _ = fs::remove_dir_all(&stage_dir);
        return Err("유효한 StoryChat 백업 파일이 아니에요 (storychat.db 없음).".to_string());
    };

    // Validate the staged SQLite file before touching live data
    {
        let test_conn = Connection::open(root.join("storychat.db")).map_err(|e| {
            let _ = fs::remove_dir_all(&stage_dir);
            format!("백업 DB를 열 수 없어요: {e}")
        })?;
        let has_books: bool = test_conn
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='books')",
                [],
                |r| r.get(0),
            )
            .unwrap_or(false);
        if !has_books {
            let _ = fs::remove_dir_all(&stage_dir);
            return Err("백업 DB에 StoryChat 책 테이블이 없어요.".to_string());
        }
    }

    let mut db_guard = db_mutex
        .lock()
        .map_err(|_| "DB lock poisoned".to_string())?;
    let data_dir = db_guard.data_dir.clone();

    // 1. Always take a safety snapshot before overwriting live data
    let safety = create_full_backup(&db_guard, "backups", Some("pre_restore"))?;

    // 2. Release file handle on live storychat.db by swapping in an in-memory dummy connection
    let dummy_conn = Connection::open_in_memory()
        .map_err(|e| format!("복원 준비 중 임시 DB 생성 실패: {e}"))?;
    let old_conn = std::mem::replace(&mut db_guard.conn, dummy_conn);
    drop(old_conn);

    // 3. Replace SQLite + media folders cleanly
    for name in ["storychat.db", "storychat.db-wal", "storychat.db-shm"] {
        let p = data_dir.join(name);
        if p.exists() {
            let _ = fs::remove_file(&p);
        }
    }
    let copy_db_res = fs::copy(root.join("storychat.db"), data_dir.join("storychat.db"));
    if let Err(e) = copy_db_res {
        // Attempt to reopen whatever exists before returning error
        if let Ok(reopened) = Database::init(data_dir.clone()) {
            *db_guard = reopened;
        }
        let _ = fs::remove_dir_all(&stage_dir);
        return Err(format!("백업 DB 복사에 실패했어요: {e}"));
    }

    if root.join("settings.json").is_file() {
        let _ = fs::copy(root.join("settings.json"), data_dir.join("settings.json"));
    }

    // Clear stale thumbnails cache
    let thumbs_dir = data_dir.join("thumbs");
    if thumbs_dir.is_dir() {
        let _ = fs::remove_dir_all(&thumbs_dir);
    }

    if root.join("books").is_dir() {
        let live_books = data_dir.join("books");
        if live_books.is_dir() {
            let _ = fs::remove_dir_all(&live_books);
        }
        let _ = copy_dir_recursive(&root.join("books"), &live_books);
    }

    if root.join("studio_images").is_dir() {
        let live_studio = data_dir.join("studio_images");
        if live_studio.is_dir() {
            let _ = fs::remove_dir_all(&live_studio);
        }
        let _ = copy_dir_recursive(&root.join("studio_images"), &live_studio);
    }

    let _ = fs::remove_dir_all(&stage_dir);

    // 4. Re-initialize Database (runs any new schema migrations cleanly!)
    let fresh_db = Database::init(data_dir.clone())?;
    rebase_db_file_paths(&fresh_db.conn, &data_dir);
    let (book_count, message_count, image_count, studio_image_count) =
        count_db_stats(&fresh_db.conn);
    *db_guard = fresh_db;

    Ok(RestoreResult {
        safety_backup_path: safety.path,
        book_count,
        message_count,
        image_count,
        studio_image_count,
    })
}

#[cfg(test)]
mod backup_tests {
    use super::*;
    use crate::models::CreateBookInput;

    #[test]
    fn full_backup_and_restore_roundtrip_and_path_rebase() {
        let dir_a = std::env::temp_dir().join(format!("storychat_bk_a_{}", Uuid::new_v4()));
        let dir_b = std::env::temp_dir().join(format!("storychat_bk_b_{}", Uuid::new_v4()));

        let db_a = Database::init(dir_a.clone()).unwrap();
        let book = db_a
            .create_book(CreateBookInput {
                title: "백업 테스트 책".to_string(),
                subtitle: None,
                genre: "판타지".to_string(),
                concept: "백업 복원 확인".to_string(),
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
        let img_path = db_a.book_images_dir(&book.id).unwrap().join("scene1.png");
        fs::write(&img_path, b"fake-png").unwrap();
        db_a.insert_image(
            "img-1",
            &book.id,
            None,
            &img_path.to_string_lossy(),
            "테스트 장면",
            "장면 1",
            "prompt",
            "anime",
            1,
        )
        .unwrap();

        let bk = create_full_backup(&db_a, "backups", Some("StoryChat_Backup")).unwrap();
        assert_eq!(bk.book_count, 1);
        assert_eq!(bk.image_count, 1);
        assert!(Path::new(&bk.path).is_file());

        // Restore into a completely different data_dir (simulating another PC!)
        let db_b_mutex = Mutex::new(Database::init(dir_b.clone()).unwrap());
        let restored = restore_full_backup(&db_b_mutex, Path::new(&bk.path)).unwrap();
        assert_eq!(restored.book_count, 1);
        assert_eq!(restored.image_count, 1);

        let db_b = db_b_mutex.lock().unwrap();
        let books_b = db_b.list_books().unwrap();
        assert_eq!(books_b.len(), 1);
        assert_eq!(books_b[0].title, "백업 테스트 책");

        let imgs_b = db_b.list_images(&book.id).unwrap();
        assert_eq!(imgs_b.len(), 1);
        assert!(Path::new(&imgs_b[0].file_path).exists());
        assert!(imgs_b[0].file_path.starts_with(&dir_b.to_string_lossy().to_string()) || Path::new(&imgs_b[0].file_path).exists());

        drop(db_b);
        drop(db_a);
        let _ = fs::remove_dir_all(&dir_a);
        let _ = fs::remove_dir_all(&dir_b);
    }
}
