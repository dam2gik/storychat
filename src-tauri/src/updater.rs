use crate::models::{UpdateInfo, UpdateProgressPayload};
use serde_json::Value;
use std::fs::{self, File};
use std::io::Write;
use std::path::Path;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

const REPO_OWNER: &str = "dam2gik";
const REPO_NAME: &str = "storychat";

pub fn current_app_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

fn parse_semver_tuple(v: &str) -> (u64, u64, u64) {
    let cleaned = v.trim().trim_start_matches('v').trim_start_matches('V');
    let main_part = cleaned.split('-').next().unwrap_or(cleaned);
    let mut parts = main_part.split('.');
    let major = parts.next().and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
    let minor = parts.next().and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
    let patch = parts.next().and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
    (major, minor, patch)
}

pub fn is_newer_version(current: &str, latest: &str) -> bool {
    parse_semver_tuple(latest) > parse_semver_tuple(current)
}

fn select_windows_installer(assets: &[Value]) -> Option<(String, String, u64)> {
    // Prefer NSIS setup .exe first, then .msi, then any .exe
    let mut best_msi: Option<(String, String, u64)> = None;
    let mut best_any_exe: Option<(String, String, u64)> = None;

    for asset in assets {
        let name = asset
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let url = asset
            .get("browser_download_url")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let size = asset.get("size").and_then(|v| v.as_u64()).unwrap_or(0);

        if name.is_empty() || url.is_empty() {
            continue;
        }
        let lower = name.to_lowercase();
        if lower.ends_with(".exe") && (lower.contains("setup") || lower.contains("install")) {
            return Some((name, url, size));
        }
        if lower.ends_with(".msi") && best_msi.is_none() {
            best_msi = Some((name, url, size));
        } else if lower.ends_with(".exe") && best_any_exe.is_none() {
            best_any_exe = Some((name, url, size));
        }
    }

    best_msi.or(best_any_exe)
}

pub async fn check_for_updates() -> Result<UpdateInfo, String> {
    let current = current_app_version().to_string();
    let api_url = format!(
        "https://api.github.com/repos/{REPO_OWNER}/{REPO_NAME}/releases/latest"
    );

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .user_agent(format!("StoryChat/{current}"))
        .build()
        .map_err(|_| "업데이트를 확인하는 중 연결을 준비하지 못했어요.".to_string())?;

    let resp = client
        .get(&api_url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|_| "업데이트 서버에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.".to_string())?;

    if resp.status().as_u16() == 404 {
        return Ok(UpdateInfo {
            current_version: current.clone(),
            latest_version: current,
            has_update: false,
            release_name: String::new(),
            release_notes: String::new(),
            release_url: format!("https://github.com/{REPO_OWNER}/{REPO_NAME}/releases"),
            asset_name: None,
            asset_download_url: None,
            asset_size: 0,
            message: "현재 최신 버전을 사용 중이에요.".to_string(),
        });
    }

    if !resp.status().is_success() {
        return Err("업데이트 정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.".to_string());
    }

    let json: Value = resp
        .json()
        .await
        .map_err(|_| "업데이트 정보를 읽는 중 문제가 생겼어요.".to_string())?;

    let tag_name = json
        .get("tag_name")
        .and_then(|v| v.as_str())
        .unwrap_or(&current);
    let latest_clean = tag_name
        .trim()
        .trim_start_matches('v')
        .trim_start_matches('V')
        .to_string();

    let release_name = json
        .get("name")
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(tag_name)
        .to_string();
    let release_notes = json
        .get("body")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let release_url = json
        .get("html_url")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let assets = json
        .get("assets")
        .and_then(|v| v.as_array())
        .map(|a| a.as_slice())
        .unwrap_or(&[]);

    let chosen = select_windows_installer(assets);
    let has_update = is_newer_version(&current, &latest_clean);

    let message = if has_update {
        if chosen.is_some() {
            format!("새로운 버전(v{latest_clean})이 나왔어요! 지금 바로 업데이트할 수 있어요.")
        } else {
            format!("새로운 버전(v{latest_clean})이 출시되었어요. 릴리즈 페이지에서 확인해 보세요.")
        }
    } else {
        "현재 최신 버전을 사용 중이에요.".to_string()
    };

    Ok(UpdateInfo {
        current_version: current,
        latest_version: latest_clean,
        has_update,
        release_name,
        release_notes,
        release_url,
        asset_name: chosen.as_ref().map(|c| c.0.clone()),
        asset_download_url: chosen.as_ref().map(|c| c.1.clone()),
        asset_size: chosen.as_ref().map(|c| c.2).unwrap_or(0),
        message,
    })
}

pub async fn download_and_install_update(
    app: &AppHandle,
    updates_dir: &Path,
    download_url: &str,
    asset_name: &str,
) -> Result<String, String> {
    if !download_url.starts_with("https://github.com/")
        && !download_url.starts_with("https://objects.githubusercontent.com/")
    {
        return Err("안전한 공식 릴리즈 주소가 아니에요.".to_string());
    }

    fs::create_dir_all(updates_dir)
        .map_err(|_| "업데이트 파일을 저장할 폴더를 준비하지 못했어요.".to_string())?;

    // Remove previously downloaded installer files so old .exe installers never pile up
    if let Ok(entries) = fs::read_dir(updates_dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_file() {
                let _ = fs::remove_file(&p);
            }
        }
    }

    let safe_name: String = asset_name
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == '.' || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let file_name = if safe_name.is_empty() {
        "StoryChat_Update.exe".to_string()
    } else {
        safe_name
    };
    let dest_path = updates_dir.join(&file_name);

    let _ = app.emit(
        "update-progress",
        UpdateProgressPayload {
            status: "downloading".to_string(),
            downloaded_bytes: 0,
            total_bytes: 0,
            percent: 0,
            detail: "새 버전 설치 파일을 내려받고 있어요...".to_string(),
        },
    );

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(600))
        .user_agent(format!("StoryChat/{}", current_app_version()))
        .build()
        .map_err(|_| "다운로드 준비 중 문제가 생겼어요.".to_string())?;

    let mut resp = client
        .get(download_url)
        .send()
        .await
        .map_err(|_| "업데이트 파일을 내려받지 못했어요. 인터넷 연결을 확인해 주세요.".to_string())?;

    if !resp.status().is_success() {
        return Err("업데이트 파일을 찾을 수 없어요. 잠시 후 다시 시도해 주세요.".to_string());
    }

    let total_bytes = resp.content_length().unwrap_or(0);
    let mut file = File::create(&dest_path)
        .map_err(|_| "업데이트 파일을 저장하지 못했어요.".to_string())?;

    let mut downloaded: u64 = 0;
    let mut last_emitted_percent: u8 = 0;

    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|_| "다운로드 도중 연결이 끊어졌어요. 다시 시도해 주세요.".to_string())?
    {
        file.write_all(&chunk)
            .map_err(|_| "업데이트 파일 저장 중 오류가 발생했어요.".to_string())?;
        downloaded += chunk.len() as u64;

        let percent = if total_bytes > 0 {
            ((downloaded * 100) / total_bytes).min(100) as u8
        } else {
            0
        };

        if percent >= last_emitted_percent.saturating_add(2) || percent == 100 {
            last_emitted_percent = percent;
            let _ = app.emit(
                "update-progress",
                UpdateProgressPayload {
                    status: "downloading".to_string(),
                    downloaded_bytes: downloaded,
                    total_bytes,
                    percent,
                    detail: format!("새 버전을 내려받는 중이에요... ({percent}%)"),
                },
            );
        }
    }

    file.flush().ok();
    drop(file);

    let _ = app.emit(
        "update-progress",
        UpdateProgressPayload {
            status: "installing".to_string(),
            downloaded_bytes: downloaded,
            total_bytes,
            percent: 100,
            detail: "설치 프로그램을 실행하고 있어요. 잠시 후 앱이 업데이트됩니다.".to_string(),
        },
    );

    #[cfg(target_os = "windows")]
    {
        let lower = file_name.to_lowercase();
        if lower.ends_with(".msi") {
            std::process::Command::new("msiexec")
                .args(["/i", &dest_path.to_string_lossy()])
                .spawn()
                .map_err(|_| "설치 프로그램을 실행하지 못했어요.".to_string())?;
        } else {
            std::process::Command::new(&dest_path)
                .spawn()
                .map_err(|_| "설치 프로그램을 실행하지 못했어요.".to_string())?;
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        return Err("자동 설치 실행은 현재 Windows에서만 지원해요.".to_string());
    }

    let app_handle = app.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(900)).await;
        app_handle.exit(0);
    });

    Ok(dest_path.to_string_lossy().to_string())
}
