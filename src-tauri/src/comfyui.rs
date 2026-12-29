use crate::models::{
    AppSettings, Book, ComfyUiStatus, EngineInstallProgressPayload, ImageProgressPayload,
    LocalArtEngineStatus, ModelDownloadProgressPayload, StudioSampling,
};
use serde_json::{json, Value};
use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tokio::process::Command;
use tokio::sync::Mutex as AsyncMutex;
use uuid::Uuid;

static ENGINE_START_LOCK: OnceLock<AsyncMutex<()>> = OnceLock::new();
static CANCEL_IMAGE_REQUESTED: AtomicBool = AtomicBool::new(false);

pub(crate) fn clear_cancel_flag() {
    CANCEL_IMAGE_REQUESTED.store(false, Ordering::SeqCst);
}

pub(crate) fn is_cancel_requested() -> bool {
    CANCEL_IMAGE_REQUESTED.load(Ordering::SeqCst)
}

/// Interrupt the currently running ComfyUI workflow, remove a pending prompt from the queue,
/// optionally unload models & free GPU VRAM + system RAM, and clean up the failed history entry.
pub(crate) async fn abort_and_free_comfyui(
    client: &reqwest::Client,
    base: &str,
    prompt_id: Option<&str>,
    unload_models: bool,
) {
    if let Some(pid) = prompt_id {
        let _ = client
            .post(format!("{base}/queue"))
            .json(&json!({ "delete": [pid] }))
            .send()
            .await;
    }
    let _ = client.post(format!("{base}/interrupt")).send().await;
    if unload_models {
        let _ = client
            .post(format!("{base}/free"))
            .json(&json!({ "unload_models": true, "free_memory": true }))
            .send()
            .await;
    }
    if let Some(pid) = prompt_id {
        delete_comfyui_history_entry(client, base, pid).await;
    }
}

/// Check if `prompt_id` is still active (`queue_running`) or waiting (`queue_pending`) in ComfyUI.
pub(crate) async fn is_prompt_in_queue(
    client: &reqwest::Client,
    base: &str,
    prompt_id: &str,
) -> Option<bool> {
    let resp = client.get(format!("{base}/queue")).send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let q: Value = resp.json().await.ok()?;
    let contains = |key: &str| {
        q.get(key)
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter().any(|item| {
                    item.as_array()
                        .and_then(|row| row.get(1))
                        .and_then(|id| id.as_str())
                        .is_some_and(|s| s == prompt_id)
                })
            })
            .unwrap_or(false)
    };
    Some(contains("queue_running") || contains("queue_pending"))
}

/// User-triggered emergency stop: clears queue, interrupts running ComfyUI job, and frees GPU/RAM.
pub async fn cancel_all_comfyui_jobs(url: &str) -> Result<String, String> {
    CANCEL_IMAGE_REQUESTED.store(true, Ordering::SeqCst);
    let Some(base) = probe_comfyui_alive(url).await else {
        return Ok("실행 중인 로컬 이미지 엔진이 없어요.".to_string());
    };
    let client = comfy_probe_client();
    let _ = client
        .post(format!("{base}/queue"))
        .json(&json!({ "clear": true }))
        .send()
        .await;
    let _ = client.post(format!("{base}/interrupt")).send().await;
    let _ = client
        .post(format!("{base}/free"))
        .json(&json!({ "unload_models": true, "free_memory": true }))
        .send()
        .await;
    crate::local_llm::push_engine_log(
        "ComfyUI",
        "사용자 요청으로 진행 중인 이미지 작업을 중지하고 GPU/RAM 메모리를 비웠어요.",
    );
    Ok("이미지 생성을 중지하고 GPU·메모리를 비웠어요.".to_string())
}

/// Free ComfyUI GPU VRAM and system RAM without cancelling a queued job unless requested.
pub async fn free_comfyui_memory(url: &str) -> Result<String, String> {
    let Some(base) = probe_comfyui_alive(url).await else {
        return Ok("실행 중인 로컬 이미지 엔진이 없어요.".to_string());
    };
    let client = comfy_probe_client();
    let _ = client
        .post(format!("{base}/free"))
        .json(&json!({ "unload_models": true, "free_memory": true }))
        .send()
        .await;
    crate::local_llm::push_engine_log("ComfyUI", "GPU VRAM 및 시스템 RAM 메모리를 비웠어요.");
    Ok("로컬 이미지 엔진의 GPU·RAM 메모리를 비웠어요.".to_string())
}

/// Best-effort synchronous interrupt + memory free on application exit so ComfyUI never keeps
/// burning GPU/CPU/RAM after StoryChat closes.
pub fn shutdown_cleanup_comfyui_on_exit() {
    let _ = std::thread::spawn(|| {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build();
        if let Ok(rt) = rt {
            rt.block_on(async {
                if let Ok(client) = reqwest::Client::builder()
                    .timeout(Duration::from_millis(1200))
                    .build()
                {
                    let payload = json!({ "unload_models": true, "free_memory": true });
                    for base in ["http://127.0.0.1:8188", "http://127.0.0.1:8000"] {
                        let _ = client.post(format!("{base}/interrupt")).send().await;
                        let _ = client
                            .post(format!("{base}/free"))
                            .json(&payload)
                            .send()
                            .await;
                    }
                }
            });
        }
    })
    .join();
}

fn engine_start_lock() -> &'static AsyncMutex<()> {
    ENGINE_START_LOCK.get_or_init(|| AsyncMutex::new(()))
}

fn comfy_probe_client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .timeout(Duration::from_secs(4))
            .pool_idle_timeout(Duration::from_secs(60))
            .build()
            .expect("comfy probe client")
    })
}

pub(crate) fn comfy_api_client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(60))
            .pool_idle_timeout(Duration::from_secs(90))
            .build()
            .expect("comfy api client")
    })
}

async fn check_comfyui_queue(client: &reqwest::Client, base: &str) -> Result<bool, reqwest::Error> {
    let response = client.get(format!("{base}/queue")).send().await?;
    if !response.status().is_success() {
        return Ok(false);
    }

    let queue: Value = response.json().await?;
    Ok(queue["queue_running"].is_array() && queue["queue_pending"].is_array())
}

pub(crate) async fn probe_comfyui_alive(url: &str) -> Option<String> {
    let base = normalize_base_url(url);
    let client = comfy_probe_client();
    if matches!(check_comfyui_queue(client, &base).await, Ok(true)) {
        return Some(base);
    }
    if base.contains(":8188") {
        let alt = "http://127.0.0.1:8000";
        if matches!(check_comfyui_queue(client, alt).await, Ok(true)) {
            return Some(alt.to_string());
        }
    }
    None
}

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

fn configure_cmd(cmd: &mut Command) {
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
}

pub fn standalone_comfyui_dir() -> PathBuf {
    let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));
    home.join("ComfyUI")
}

/// Read ComfyUI Desktop's configured `basePath` from `%APPDATA%\ComfyUI\config.json` (if installed).
fn comfyui_desktop_base_path() -> Option<PathBuf> {
    let config_dir = dirs::config_dir()?;
    let cfg_path = config_dir.join("ComfyUI").join("config.json");
    let raw = fs::read_to_string(&cfg_path).ok()?;
    let val: Value = serde_json::from_str(&raw).ok()?;
    let base = val.get("basePath").and_then(|v| v.as_str())?.trim();
    if base.is_empty() {
        return None;
    }
    let p = PathBuf::from(base);
    if p.exists() {
        Some(p)
    } else {
        None
    }
}

fn is_standalone_comfyui_ready(dir: &Path) -> bool {
    dir.join("main.py").exists()
        && dir
            .join(".venv")
            .join("Scripts")
            .join("python.exe")
            .exists()
}

pub fn default_comfyui_dir() -> PathBuf {
    let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));
    let direct = home.join("ComfyUI");

    // 1) Prefer StoryChat's own standalone ComfyUI install when present & complete
    if is_standalone_comfyui_ready(&direct) {
        return direct;
    }

    // 2) If ComfyUI Desktop is configured via %APPDATA%\ComfyUI\config.json, match its exact basePath
    if let Some(desktop_base) = comfyui_desktop_base_path() {
        return desktop_base;
    }

    // 3) Check common ComfyUI Desktop default user folders (Documents & OneDrive\Documents)
    for candidate in [
        home.join("Documents").join("ComfyUI"),
        home.join("OneDrive").join("Documents").join("ComfyUI"),
    ] {
        if candidate.join("models").join("checkpoints").exists()
            || candidate.join("models").exists()
        {
            return candidate;
        }
    }

    // 4) Fallback to %USERPROFILE%\ComfyUI
    direct
}

fn comfyui_desktop_exe() -> Option<PathBuf> {
    let local_app = dirs::data_local_dir()?;
    let candidates = [
        local_app
            .join("Programs")
            .join("@comfyorgcomfyui-electron")
            .join("ComfyUI.exe"),
        local_app.join("Programs").join("ComfyUI").join("ComfyUI.exe"),
    ];
    candidates.into_iter().find(|p| p.exists())
}

fn is_comfyui_desktop_ready() -> bool {
    if comfyui_desktop_exe().is_none() {
        return false;
    }
    if let Some(base) = comfyui_desktop_base_path() {
        if base.join("models").exists() || base.join(".venv").exists() {
            return true;
        }
    }
    let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));
    for candidate in [
        home.join("Documents").join("ComfyUI"),
        home.join("OneDrive").join("Documents").join("ComfyUI"),
    ] {
        if candidate.join("models").exists() && candidate.join(".venv").exists() {
            return true;
        }
    }
    false
}

async fn has_nvidia_gpu() -> bool {
    let mut cmd = Command::new("nvidia-smi");
    cmd.args(["--query-gpu=name", "--format=csv,noheader"])
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    configure_cmd(&mut cmd);
    match cmd.output().await {
        Ok(out) => out.status.success() && !String::from_utf8_lossy(&out.stdout).trim().is_empty(),
        Err(_) => false,
    }
}

async fn has_command(bin: &str) -> bool {
    let mut cmd = Command::new(bin);
    cmd.arg("--version")
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    configure_cmd(&mut cmd);
    cmd.output()
        .await
        .map(|o| o.status.success())
        .unwrap_or(false)
}

pub fn scan_local_checkpoints(checkpoints_dir: &Path) -> Vec<String> {
    let mut found = Vec::new();
    let Ok(entries) = fs::read_dir(checkpoints_dir) else {
        return found;
    };
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_file() {
            let ext = p
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("")
                .to_lowercase();
            if matches!(ext.as_str(), "safetensors" | "ckpt") {
                if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
                    found.push(name.to_string());
                }
            }
        }
    }
    found.sort();
    found
}

pub async fn fetch_loras(client: &reqwest::Client, base: &str) -> Vec<String> {
    let url = format!("{base}/object_info/LoraLoader");
    let Ok(resp) = client.get(&url).send().await else {
        return Vec::new();
    };
    let Ok(val) = resp.json::<Value>().await else {
        return Vec::new();
    };
    val.pointer("/LoraLoader/input/required/lora_name/0")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x.as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default()
}

pub async fn fetch_diffusion_models(client: &reqwest::Client, base: &str) -> Vec<String> {
    let url = format!("{base}/object_info/UNETLoader");
    let Ok(resp) = client.get(&url).send().await else {
        return Vec::new();
    };
    let Ok(val) = resp.json::<Value>().await else {
        return Vec::new();
    };
    val.pointer("/UNETLoader/input/required/unet_name/0")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x.as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default()
}

pub async fn fetch_text_encoders(client: &reqwest::Client, base: &str) -> Vec<String> {
    let url = format!("{base}/object_info/CLIPLoader");
    let Ok(resp) = client.get(&url).send().await else {
        return Vec::new();
    };
    let Ok(val) = resp.json::<Value>().await else {
        return Vec::new();
    };
    val.pointer("/CLIPLoader/input/required/clip_name/0")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x.as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default()
}

pub async fn fetch_vaes(client: &reqwest::Client, base: &str) -> Vec<String> {
    let url = format!("{base}/object_info/VAELoader");
    let Ok(resp) = client.get(&url).send().await else {
        return Vec::new();
    };
    let Ok(val) = resp.json::<Value>().await else {
        return Vec::new();
    };
    val.pointer("/VAELoader/input/required/vae_name/0")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x.as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default()
}

async fn download_companion_file(
    app: &AppHandle,
    book_id: &str,
    message_id: Option<&str>,
    url: &str,
    dest_path: &Path,
    label: &str,
) -> Result<(), String> {
    if let Some(parent) = dest_path.parent() {
        fs::create_dir_all(parent).map_err(|_| "모델 보조 폴더를 만들지 못했어요.".to_string())?;
    }
    let _ = app.emit(
        "image-progress",
        ImageProgressPayload {
            book_id: book_id.to_string(),
            message_id: message_id.map(|s| s.to_string()),
            status: "generating".to_string(),
            detail: format!("Krea 2 필수 구성 파일({label})을 처음 1회 내려받는 중이에요..."),
        },
    );

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(1800))
        .user_agent("StoryChat/0.1")
        .build()
        .map_err(|_| "필수 파일 다운로드를 준비하지 못했어요.".to_string())?;

    let mut resp = client
        .get(url)
        .send()
        .await
        .map_err(|_| format!("{label} 다운로드에 실패했어요. 인터넷 연결을 확인해 주세요."))?;

    if !resp.status().is_success() {
        return Err(format!("{label} 파일을 받지 못했어요."));
    }

    let tmp = dest_path.with_extension("part");
    let mut file = File::create(&tmp).map_err(|_| "임시 파일을 만들지 못했어요.".to_string())?;
    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|_| format!("{label} 다운로드 중 연결이 끊어졌어요."))?
    {
        file.write_all(&chunk)
            .map_err(|_| "파일을 저장하지 못했어요. 디스크 용량을 확인해 주세요.".to_string())?;
    }
    file.flush().ok();
    drop(file);
    fs::rename(&tmp, dest_path).map_err(|_| "다운로드한 파일 정리에 실패했어요.".to_string())?;
    Ok(())
}

async fn ensure_krea2_companions(
    app: &AppHandle,
    client: &reqwest::Client,
    base: &str,
    book_id: &str,
    message_id: Option<&str>,
) -> Result<(String, String), String> {
    let install_dir = default_comfyui_dir();
    let te_dir = install_dir.join("models").join("text_encoders");
    let vae_dir = install_dir.join("models").join("vae");

    // 1. Find or download Qwen3-VL-4B text encoder
    let mut te_candidates = scan_local_checkpoints(&te_dir);
    for t in fetch_text_encoders(client, base).await {
        if !te_candidates.iter().any(|x| x.eq_ignore_ascii_case(&t)) {
            te_candidates.push(t);
        }
    }
    let clip_name = if let Some(found) = te_candidates
        .iter()
        .find(|n| n.to_lowercase().contains("qwen3vl_4b") || n.to_lowercase().contains("qwen3-vl-4b"))
    {
        found.clone()
    } else {
        let fname = "qwen3vl_4b_fp8_scaled.safetensors";
        let dest = te_dir.join(fname);
        if !dest.exists() {
            download_companion_file(
                app,
                book_id,
                message_id,
                "https://huggingface.co/Comfy-Org/Krea-2/resolve/main/text_encoders/qwen3vl_4b_fp8_scaled.safetensors",
                &dest,
                "Qwen3-VL 텍스트 인코더",
            )
            .await?;
        }
        fname.to_string()
    };

    // 2. Find or download Qwen Image VAE
    let mut vae_candidates = scan_local_checkpoints(&vae_dir);
    for v in fetch_vaes(client, base).await {
        if !vae_candidates.iter().any(|x| x.eq_ignore_ascii_case(&v)) {
            vae_candidates.push(v);
        }
    }
    let vae_name = if let Some(found) = vae_candidates
        .iter()
        .find(|n| n.to_lowercase().contains("qwen_image_vae") || n.to_lowercase().contains("wan_2.1_vae"))
    {
        found.clone()
    } else {
        let fname = "qwen_image_vae.safetensors";
        let dest = vae_dir.join(fname);
        if !dest.exists() {
            download_companion_file(
                app,
                book_id,
                message_id,
                "https://huggingface.co/Comfy-Org/Krea-2/resolve/main/vae/qwen_image_vae.safetensors",
                &dest,
                "Qwen Image VAE",
            )
            .await?;
        }
        fname.to_string()
    };

    Ok((clip_name, vae_name))
}

pub async fn get_local_art_engine_status(url: &str) -> LocalArtEngineStatus {
    let install_dir = default_comfyui_dir();
    let checkpoints_dir = install_dir.join("models").join("checkpoints");
    let diffusion_dir = install_dir.join("models").join("diffusion_models");
    let loras_dir = install_dir.join("models").join("loras");
    let standalone_dir = standalone_comfyui_dir();
    let standalone_ready = is_standalone_comfyui_ready(&standalone_dir);
    let desktop_ready = is_comfyui_desktop_ready();

    let mut models = scan_local_checkpoints(&checkpoints_dir);
    for dm in scan_local_checkpoints(&diffusion_dir) {
        if !models.iter().any(|m| m.eq_ignore_ascii_case(&dm)) {
            models.push(dm);
        }
    }
    let mut loras = scan_local_checkpoints(&loras_dir);
    let mut active_url = normalize_base_url(url);
    let mut api_status = check_comfyui_status(url).await;
    // Also check ComfyUI Desktop's default port 8000 if 8188 wasn't reachable
    if !api_status.available && url.contains("8188") {
        let alt = check_comfyui_status("http://127.0.0.1:8000").await;
        if alt.available {
            active_url = "http://127.0.0.1:8000".to_string();
            api_status = alt;
        }
    }

    let installed = standalone_ready || desktop_ready || api_status.available;

    for ckpt in api_status.checkpoints {
        if !models.iter().any(|m| m.eq_ignore_ascii_case(&ckpt)) {
            models.push(ckpt);
        }
    }

    if api_status.available {
        if let Ok(client) = reqwest::Client::builder()
            .timeout(Duration::from_secs(4))
            .build()
        {
            for dm in fetch_diffusion_models(&client, &active_url).await {
                if !models.iter().any(|m| m.eq_ignore_ascii_case(&dm)) {
                    models.push(dm);
                }
            }
            for lora in fetch_loras(&client, &active_url).await {
                if !loras.iter().any(|l| l.eq_ignore_ascii_case(&lora)) {
                    loras.push(lora);
                }
            }
        }
    }
    models.retain(|m| {
        let lower = m.to_lowercase();
        !lower.contains("ltxv")
            && !lower.contains("ltx-video")
            && !lower.contains("wan2.2")
            && !lower.contains("wan2.1")
    });
    models.sort();
    loras.sort();

    let message = if api_status.available {
        format!("로컬 화풍 도우미가 실행 중이에요 · 설치된 화풍 {}개", models.len())
    } else if installed {
        format!("설치되어 있어요 (꺼짐) · 설치된 화풍 {}개", models.len())
    } else {
        "아직 로컬 화풍 도우미가 설치되지 않았어요. 버튼 한 번으로 간편하게 설치할 수 있어요."
            .to_string()
    };

    LocalArtEngineStatus {
        installed,
        running: api_status.available,
        install_dir: install_dir.to_string_lossy().to_string(),
        checkpoints_dir: checkpoints_dir.to_string_lossy().to_string(),
        loras_dir: loras_dir.to_string_lossy().to_string(),
        installed_models: models,
        installed_loras: loras,
        message,
    }
}

pub async fn start_local_art_engine(url: &str) -> Result<LocalArtEngineStatus, String> {
    // Serialize startup attempts so app auto-launch + user click + image generation
    // never spawn duplicate ComfyUI instances on port 8188.
    let _guard = engine_start_lock().lock().await;

    if probe_comfyui_alive(url).await.is_some() {
        return Ok(get_local_art_engine_status(url).await);
    }

    let status = get_local_art_engine_status(url).await;
    if status.running {
        return Ok(status);
    }
    if !status.installed {
        return Err("로컬 화풍 도우미가 아직 설치되어 있지 않아요. 먼저 설치해 주세요.".to_string());
    }

    let standalone_dir = standalone_comfyui_dir();
    let python_exe = standalone_dir.join(".venv").join("Scripts").join("python.exe");

    if python_exe.exists() && standalone_dir.join("main.py").exists() {
        let mut args = vec!["main.py", "--listen", "127.0.0.1", "--port", "8188"];
        if !has_nvidia_gpu().await {
            args.push("--cpu");
        }
        let mut cmd = Command::new(&python_exe);
        cmd.current_dir(&standalone_dir)
            .args(&args)
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        configure_cmd(&mut cmd);

        crate::local_llm::push_engine_log(
            "ComfyUI",
            format!("독립 엔진 시작: {} ({})", standalone_dir.display(), args.join(" ")),
        );
        cmd.spawn()
            .map_err(|_| "로컬 화풍 도우미를 시작하지 못했어요.".to_string())?;
    } else if is_comfyui_desktop_ready() {
        if let Some(desktop_exe) = comfyui_desktop_exe() {
            crate::local_llm::push_engine_log(
                "ComfyUI",
                format!("ComfyUI Desktop 실행: {}", desktop_exe.display()),
            );
            std::process::Command::new(&desktop_exe)
                .spawn()
                .map_err(|_| "ComfyUI 데스크톱 앱을 실행하지 못했어요.".to_string())?;
        } else {
            return Err("로컬 화풍 도우미 실행 파일을 찾지 못했어요.".to_string());
        }
    } else {
        return Err("로컬 화풍 도우미가 아직 설치되지 않았어요. 설정에서 독립 엔진을 설치해 주세요.".to_string());
    }

    // Wait up to 45s for cold boot (PyTorch + ComfyUI init on Windows can take 20-35s)
    for _ in 0..45 {
        tokio::time::sleep(Duration::from_secs(1)).await;
        if probe_comfyui_alive(url).await.is_some() {
            return Ok(get_local_art_engine_status(url).await);
        }
    }

    Ok(get_local_art_engine_status(url).await)
}

pub async fn ensure_local_art_engine_running(
    app: &AppHandle,
    url: &str,
    book_id: &str,
    message_id: Option<&str>,
) -> Result<String, String> {
    if let Some(active) = probe_comfyui_alive(url).await {
        crate::local_llm::push_engine_log("ComfyUI", format!("API 연결 완료: {active}"));
        return Ok(active);
    }

    let standalone_dir = standalone_comfyui_dir();
    let installed = is_standalone_comfyui_ready(&standalone_dir) || is_comfyui_desktop_ready();

    if !installed {
        return Err(
            "로컬 화풍 도우미가 아직 설치되어 있지 않아요. 설정에서 먼저 설치해 주세요."
                .to_string(),
        );
    }

    let _ = app.emit(
        "image-progress",
        ImageProgressPayload {
            book_id: book_id.to_string(),
            message_id: message_id.map(|s| s.to_string()),
            status: "generating".to_string(),
            detail: "로컬 화풍 도우미를 자동으로 켜는 중이에요... (잠시만 기다려 주세요)"
                .to_string(),
        },
    );

    let st = start_local_art_engine(url).await?;
    let _ = app.emit("local-art-engine-status", &st);

    if let Some(active) = probe_comfyui_alive(url).await {
        crate::local_llm::push_engine_log("ComfyUI", format!("API 연결 완료: {active}"));
        return Ok(active);
    }

    Err("로컬 화풍 도우미가 아직 준비 중이에요. 잠시 후 다시 시도해 주세요.".to_string())
}

const COMFYUI_SOURCE_ZIP_URL: &str =
    "https://github.com/comfyanonymous/ComfyUI/archive/refs/heads/master.zip";
const UV_WINDOWS_ZIP_URL: &str =
    "https://github.com/astral-sh/uv/releases/latest/download/uv-x86_64-pc-windows-msvc.zip";

async fn download_engine_archive(
    app: &AppHandle,
    step: &str,
    label: &str,
    url: &str,
    dest: &Path,
) -> Result<(), String> {
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).map_err(|_| "설치 임시 폴더를 만들지 못했어요.".to_string())?;
    }
    let emit = |detail: String| {
        let _ = app.emit(
            "engine-install-progress",
            EngineInstallProgressPayload {
                status: "installing".to_string(),
                step: step.to_string(),
                detail,
            },
        );
    };
    emit(format!("{label} 내려받는 중이에요..."));

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(900))
        .user_agent("StoryChat/0.5")
        .build()
        .map_err(|_| "다운로드를 준비하지 못했어요.".to_string())?;

    let mut resp = client
        .get(url)
        .send()
        .await
        .map_err(|_| format!("{label} 서버에 연결하지 못했어요. 인터넷 연결을 확인해 주세요."))?;

    if !resp.status().is_success() {
        return Err(format!("{label} 파일을 받지 못했어요."));
    }

    let total = resp.content_length().unwrap_or(0);
    let tmp = dest.with_extension("part");
    let mut file = File::create(&tmp).map_err(|_| "임시 파일을 만들지 못했어요.".to_string())?;
    let mut downloaded: u64 = 0;
    let mut last_pct: u8 = 0;

    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|_| format!("{label} 다운로드 중 연결이 끊어졌어요."))?
    {
        file.write_all(&chunk)
            .map_err(|_| "설치 파일 저장 중 문제가 생겼어요. 디스크 용량을 확인해 주세요.".to_string())?;
        downloaded += chunk.len() as u64;
        if total > 0 {
            let pct = ((downloaded * 100) / total).min(100) as u8;
            if pct >= last_pct.saturating_add(4) || pct == 100 {
                last_pct = pct;
                emit(format!("{label} 내려받는 중이에요... ({pct}%)"));
            }
        }
    }
    file.flush().ok();
    drop(file);
    if dest.exists() {
        let _ = fs::remove_file(dest);
    }
    fs::rename(&tmp, dest).map_err(|_| "다운로드한 파일을 정리하지 못했어요.".to_string())?;
    Ok(())
}

pub(crate) async fn extract_zip_archive(zip_path: &Path, dest_dir: &Path) -> Result<(), String> {
    fs::create_dir_all(dest_dir).map_err(|_| "압축 해제 폴더를 만들지 못했어요.".to_string())?;
    let mut tar_cmd = Command::new("tar");
    tar_cmd
        .args([
            "-xf",
            &zip_path.to_string_lossy(),
            "-C",
            &dest_dir.to_string_lossy(),
        ])
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    configure_cmd(&mut tar_cmd);

    let ok = tar_cmd
        .status()
        .await
        .map(|s| s.success())
        .unwrap_or(false);
    if ok {
        return Ok(());
    }

    // Fallback to PowerShell Expand-Archive if tar is unavailable
    #[cfg(target_os = "windows")]
    {
        let mut ps = Command::new("powershell");
        ps.args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            &format!(
                "Expand-Archive -LiteralPath '{}' -DestinationPath '{}' -Force",
                zip_path.to_string_lossy().replace('\'', "''"),
                dest_dir.to_string_lossy().replace('\'', "''")
            ),
        ])
        .stdout(Stdio::null())
        .stderr(Stdio::null());
        configure_cmd(&mut ps);
        if ps.status().await.map(|s| s.success()).unwrap_or(false) {
            return Ok(());
        }
    }
    Err("압축 해제에 실패했어요.".to_string())
}

fn merge_dir_preserving_existing(src: &Path, dst: &Path) -> Result<(), String> {
    fs::create_dir_all(dst).map_err(|_| "설치 폴더를 만들지 못했어요.".to_string())?;
    let entries = fs::read_dir(src).map_err(|_| "압축 해제된 파일을 읽지 못했어요.".to_string())?;
    for entry in entries.flatten() {
        let from = entry.path();
        let to = dst.join(entry.file_name());
        if from.is_dir() {
            if !to.exists() {
                if fs::rename(&from, &to).is_err() {
                    merge_dir_preserving_existing(&from, &to)?;
                }
            } else {
                merge_dir_preserving_existing(&from, &to)?;
            }
        } else if !to.exists() || entry.file_name() == "main.py" || entry.file_name() == "requirements.txt" {
            if to.exists() {
                let _ = fs::remove_file(&to);
            }
            if fs::rename(&from, &to).is_err() {
                fs::copy(&from, &to)
                    .map_err(|_| "엔진 파일 복사에 실패했어요.".to_string())?;
            }
        }
    }
    Ok(())
}

fn find_file_recursive(dir: &Path, target_name: &str) -> Option<PathBuf> {
    let entries = fs::read_dir(dir).ok()?;
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_file() {
            if p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.eq_ignore_ascii_case(target_name))
            {
                return Some(p);
            }
        } else if p.is_dir() {
            if let Some(found) = find_file_recursive(&p, target_name) {
                return Some(found);
            }
        }
    }
    None
}

async fn ensure_uv_binary(app: &AppHandle, install_dir: &Path) -> Result<PathBuf, String> {
    if has_command("uv").await {
        return Ok(PathBuf::from("uv"));
    }
    let tools_dir = install_dir.join(".tools").join("uv");
    if let Some(existing) = find_file_recursive(&tools_dir, "uv.exe") {
        return Ok(existing);
    }

    let zip_path = tools_dir.join("uv-win64.zip");
    download_engine_archive(
        app,
        "2/4",
        "Python 자동 설치 도구(uv)",
        UV_WINDOWS_ZIP_URL,
        &zip_path,
    )
    .await?;

    extract_zip_archive(&zip_path, &tools_dir).await?;
    let _ = fs::remove_file(&zip_path);

    find_file_recursive(&tools_dir, "uv.exe")
        .ok_or_else(|| "Python 자동 설치 도구(uv.exe)를 찾지 못했어요.".to_string())
}

pub async fn install_local_art_engine(app: &AppHandle) -> Result<LocalArtEngineStatus, String> {
    // Always install StoryChat's self-contained standalone ComfyUI into `%USERPROFILE%\ComfyUI`
    // (requires ZERO pre-installed git/Python/ComfyUI Desktop — works cleanly on any fresh Windows PC!)
    let install_dir = standalone_comfyui_dir();
    let checkpoints_dir = install_dir.join("models").join("checkpoints");

    let emit = |status: &str, step: &str, detail: &str| {
        let _ = app.emit(
            "engine-install-progress",
            EngineInstallProgressPayload {
                status: status.to_string(),
                step: step.to_string(),
                detail: detail.to_string(),
            },
        );
    };

    // Step 1/4: Download ComfyUI source (git if available & folder empty, else zero-prereq ZIP)
    emit("installing", "1/4", "로컬 화풍 도우미(ComfyUI)를 내려받는 중이에요...");
    if !install_dir.join("main.py").exists() {
        let mut cloned = false;
        let dir_is_empty = !install_dir.exists()
            || fs::read_dir(&install_dir)
                .map(|mut d| d.next().is_none())
                .unwrap_or(false);
        if dir_is_empty && has_command("git").await {
            let mut git_cmd = Command::new("git");
            git_cmd
                .args([
                    "clone",
                    "--depth",
                    "1",
                    "https://github.com/comfyanonymous/ComfyUI.git",
                    &install_dir.to_string_lossy(),
                ])
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());
            configure_cmd(&mut git_cmd);
            if let Ok(out) = git_cmd.output().await {
                cloned = out.status.success() && install_dir.join("main.py").exists();
            }
        }

        if !cloned {
            let tmp_root = std::env::temp_dir().join(format!("storychat_comfy_{}", Uuid::new_v4()));
            let zip_path = tmp_root.join("comfyui-master.zip");
            let extract_dir = tmp_root.join("extracted");
            download_engine_archive(
                app,
                "1/4",
                "로컬 화풍 엔진(ComfyUI)",
                COMFYUI_SOURCE_ZIP_URL,
                &zip_path,
            )
            .await?;
            emit("installing", "1/4", "화풍 엔진 파일 압축을 푸는 중이에요...");
            extract_zip_archive(&zip_path, &extract_dir).await?;
            let source_root = if extract_dir.join("ComfyUI-master").join("main.py").exists() {
                extract_dir.join("ComfyUI-master")
            } else {
                find_file_recursive(&extract_dir, "main.py")
                    .and_then(|p| p.parent().map(|d| d.to_path_buf()))
                    .ok_or_else(|| "압축 해제된 ComfyUI 파일을 찾지 못했어요.".to_string())?
            };
            merge_dir_preserving_existing(&source_root, &install_dir)?;
            let _ = fs::remove_dir_all(&tmp_root);
        }
    }

    if !install_dir.join("main.py").exists() {
        return Err("로컬 화풍 도우미 설치 파일을 준비하지 못했어요. 인터넷 연결을 확인해 주세요.".to_string());
    }

    let _ = fs::create_dir_all(&checkpoints_dir);
    let _ = fs::create_dir_all(install_dir.join("models").join("diffusion_models"));
    let _ = fs::create_dir_all(install_dir.join("models").join("loras"));

    // Step 2/4: Ensure standalone `uv` (downloads ~18MB uv.exe automatically if not installed)
    let uv_bin = ensure_uv_binary(app, &install_dir).await?;

    // Step 3/4: Create isolated Python 3.12 virtual environment (uv downloads Python 3.12 automatically!)
    emit("installing", "3/4", "전용 Python 3.12 실행 환경을 준비하는 중이에요...");
    let venv_py = install_dir.join(".venv").join("Scripts").join("python.exe");
    if !venv_py.exists() {
        let mut uv_venv = Command::new(&uv_bin);
        uv_venv
            .current_dir(&install_dir)
            .args(["venv", ".venv", "--python", "3.12", "--python-preference", "managed"])
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        configure_cmd(&mut uv_venv);

        let uv_ok = uv_venv
            .output()
            .await
            .map(|o| o.status.success())
            .unwrap_or(false);

        if !uv_ok {
            // Retry allowing system Python if managed download was blocked
            let mut uv_venv_any = Command::new(&uv_bin);
            uv_venv_any
                .current_dir(&install_dir)
                .args(["venv", ".venv", "--python", "3.12"])
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());
            configure_cmd(&mut uv_venv_any);
            let out = uv_venv_any
                .output()
                .await
                .map_err(|_| "Python 실행 환경을 만들지 못했어요.".to_string())?;
            if !out.status.success() {
                let err_detail = String::from_utf8_lossy(&out.stderr);
                return Err(format!(
                    "Python 실행 환경을 만들지 못했어요. ({})",
                    err_detail.chars().take(120).collect::<String>()
                ));
            }
        }
    }

    // Step 4/4: Install PyTorch (CUDA for NVIDIA GPUs, CPU otherwise) + ComfyUI dependencies
    let has_nvidia = has_nvidia_gpu().await;
    emit(
        "installing",
        "4/4",
        if has_nvidia {
            "GPU 가속(PyTorch CUDA) 및 화풍 구성 요소를 설치하고 있어요... (처음 1회 2~5분 걸려요)"
        } else {
            "화풍 구성 요소(PyTorch)를 설치하고 있어요... (처음 1회 2~4분 걸려요)"
        },
    );

    let mut torch_args = vec![
        "pip",
        "install",
        "--python",
        ".venv\\Scripts\\python.exe",
        "torch",
        "torchvision",
        "torchaudio",
    ];
    if has_nvidia {
        torch_args.push("--index-url");
        torch_args.push("https://download.pytorch.org/whl/cu126");
    }

    let mut uv_torch = Command::new(&uv_bin);
    uv_torch
        .current_dir(&install_dir)
        .args(&torch_args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    configure_cmd(&mut uv_torch);
    let torch_out = uv_torch
        .output()
        .await
        .map_err(|_| "PyTorch 설치를 실행하지 못했어요.".to_string())?;
    if !torch_out.status.success() {
        let err_detail = String::from_utf8_lossy(&torch_out.stderr);
        return Err(format!(
            "화풍 그래픽 구성 요소(PyTorch) 설치에 실패했어요. ({})",
            err_detail.chars().take(140).collect::<String>()
        ));
    }

    emit("installing", "4/4", "ComfyUI 필수 패키지를 마무리 설치하고 있어요...");
    let mut uv_req = Command::new(&uv_bin);
    uv_req
        .current_dir(&install_dir)
        .args([
            "pip",
            "install",
            "--python",
            ".venv\\Scripts\\python.exe",
            "-r",
            "requirements.txt",
        ])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    configure_cmd(&mut uv_req);
    let req_out = uv_req
        .output()
        .await
        .map_err(|_| "필수 구성 요소 설치 중 문제가 생겼어요.".to_string())?;
    if !req_out.status.success() {
        let err_detail = String::from_utf8_lossy(&req_out.stderr);
        return Err(format!(
            "필수 구성 요소 설치를 완료하지 못했어요. ({})",
            err_detail.chars().take(140).collect::<String>()
        ));
    }

    let bat_path = install_dir.join("start-comfyui.bat");
    let cpu_flag = if has_nvidia { "" } else { " --cpu" };
    let _ = fs::write(
        bat_path,
        format!(
            "@echo off\r\ncd /d \"%~dp0\"\r\n\".venv\\Scripts\\python.exe\" main.py --listen 127.0.0.1 --port 8188{cpu_flag}\r\npause\r\n"
        ),
    );

    emit("installing", "4/4", "설치 완료! 로컬 화풍 도우미를 시작하고 있어요...");
    let _ = start_local_art_engine("http://127.0.0.1:8188").await;

    emit("done", "완료", "설치가 끝났어요! 이제 화풍 모델을 내려받아 바로 그릴 수 있어요.");
    Ok(get_local_art_engine_status("http://127.0.0.1:8188").await)
}

pub async fn download_comfyui_model(
    app: &AppHandle,
    model_id: &str,
    download_url: &str,
    suggested_file_name: &str,
    api_token: Option<&str>,
) -> Result<String, String> {
    let raw_url = download_url.trim();
    if !raw_url.starts_with("https://") && !raw_url.starts_with("http://") {
        return Err("올바른 다운로드 링크를 입력해 주세요.".to_string());
    }

    let lower_url = raw_url.to_lowercase();
    let lower_name = suggested_file_name.to_lowercase();
    let is_diffusion_download = lower_url.contains("/diffusion_models/")
        || lower_name.contains("krea2")
        || lower_name.contains("krea_2")
        || lower_name.contains("gonzalomo");
    let target_dir = if is_diffusion_download {
        default_comfyui_dir().join("models").join("diffusion_models")
    } else {
        default_comfyui_dir().join("models").join("checkpoints")
    };
    fs::create_dir_all(&target_dir)
        .map_err(|_| "화풍 모델 폴더를 준비하지 못했어요.".to_string())?;

    let mut clean_name: String = suggested_file_name
        .trim()
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == '.' || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();

    if clean_name.is_empty() {
        let from_url = raw_url
            .split('?')
            .next()
            .unwrap_or("")
            .rsplit('/')
            .next()
            .unwrap_or("custom_model.safetensors");
        clean_name = from_url.to_string();
    }
    if !clean_name.to_lowercase().ends_with(".safetensors")
        && !clean_name.to_lowercase().ends_with(".ckpt")
    {
        clean_name.push_str(".safetensors");
    }

    let final_path = target_dir.join(&clean_name);
    let part_path = target_dir.join(format!("{clean_name}.part"));

    let _ = app.emit(
        "model-download-progress",
        ModelDownloadProgressPayload {
            model_id: model_id.to_string(),
            file_name: clean_name.clone(),
            status: "downloading".to_string(),
            downloaded_bytes: 0,
            total_bytes: 0,
            percent: 0,
            detail: "화풍 파일을 내려받기 시작했어요...".to_string(),
        },
    );

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(1800))
        .user_agent("StoryChat/0.1")
        .build()
        .map_err(|_| "다운로드를 준비하지 못했어요.".to_string())?;

    let mut final_url = raw_url.to_string();
    let mut req = client.get(&final_url);

    if let Some(tok) = api_token.map(|t| t.trim()).filter(|t| !t.is_empty()) {
        if final_url.contains("civitai.com") {
            let sep = if final_url.contains('?') { "&" } else { "?" };
            final_url = format!("{final_url}{sep}token={tok}");
            req = client.get(&final_url);
        } else {
            req = req.header("Authorization", format!("Bearer {tok}"));
        }
    }

    let mut resp = req
        .send()
        .await
        .map_err(|_| "화풍 링크에 연결하지 못했어요. 주소를 확인해 주세요.".to_string())?;

    if !resp.status().is_success() {
        let code = resp.status().as_u16();
        let msg = if code == 401 || code == 403 {
            "로그인이 필요한 링크예요. 해당 사이트 토큰을 입력하거나 브라우저에서 받아 넣어 주세요."
        } else {
            "화풍 파일을 내려받지 못했어요. 다운로드 가능한 직접 링크인지 확인해 주세요."
        };
        let _ = app.emit(
            "model-download-progress",
            ModelDownloadProgressPayload {
                model_id: model_id.to_string(),
                file_name: clean_name.clone(),
                status: "error".to_string(),
                downloaded_bytes: 0,
                total_bytes: 0,
                percent: 0,
                detail: msg.to_string(),
            },
        );
        return Err(msg.to_string());
    }

    // Check content-type isn't an HTML login page
    if let Some(ct) = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
    {
        if ct.contains("text/html") {
            let msg = "파일 링크가 아니라 웹페이지 주소예요. 모델의 실제 다운로드 링크를 입력하거나 브라우저에서 내려받아 주세요.";
            let _ = app.emit(
                "model-download-progress",
                ModelDownloadProgressPayload {
                    model_id: model_id.to_string(),
                    file_name: clean_name.clone(),
                    status: "error".to_string(),
                    downloaded_bytes: 0,
                    total_bytes: 0,
                    percent: 0,
                    detail: msg.to_string(),
                },
            );
            return Err(msg.to_string());
        }
    }

    let total_bytes = resp.content_length().unwrap_or(0);
    let mut file = File::create(&part_path)
        .map_err(|_| "화풍 파일을 저장하지 못했어요.".to_string())?;

    let mut downloaded: u64 = 0;
    let mut last_percent: u8 = 0;

    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|_| "다운로드 중 연결이 끊어졌어요. 다시 시도해 주세요.".to_string())?
    {
        file.write_all(&chunk)
            .map_err(|_| "파일을 저장하는 중 공간 부족 등의 문제가 생겼어요.".to_string())?;
        downloaded += chunk.len() as u64;

        let percent = if total_bytes > 0 {
            ((downloaded * 100) / total_bytes).min(100) as u8
        } else {
            0
        };

        if percent >= last_percent.saturating_add(1) || percent == 100 {
            last_percent = percent;
            let _ = app.emit(
                "model-download-progress",
                ModelDownloadProgressPayload {
                    model_id: model_id.to_string(),
                    file_name: clean_name.clone(),
                    status: "downloading".to_string(),
                    downloaded_bytes: downloaded,
                    total_bytes,
                    percent,
                    detail: format!("화풍 모델을 설치하고 있어요... ({percent}%)"),
                },
            );
        }
    }

    file.flush().ok();
    drop(file);

    if final_path.exists() {
        let _ = fs::remove_file(&final_path);
    }
    fs::rename(&part_path, &final_path)
        .map_err(|_| "화풍 파일 마무리에 실패했어요.".to_string())?;

    let _ = app.emit(
        "model-download-progress",
        ModelDownloadProgressPayload {
            model_id: model_id.to_string(),
            file_name: clean_name.clone(),
            status: "done".to_string(),
            downloaded_bytes: downloaded,
            total_bytes,
            percent: 100,
            detail: "화풍 설치가 완료되었어요!".to_string(),
        },
    );

    Ok(clean_name)
}

fn normalize_base_url(url: &str) -> String {
    let trimmed = url.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        "http://127.0.0.1:8188".to_string()
    } else if !trimmed.starts_with("http://") && !trimmed.starts_with("https://") {
        format!("http://{trimmed}")
    } else {
        trimmed.to_string()
    }
}

pub(crate) async fn fetch_checkpoints(client: &reqwest::Client, base_url: &str) -> Vec<String> {
    let url = format!("{base_url}/object_info/CheckpointLoaderSimple");
    let Ok(resp) = client.get(&url).send().await else {
        return Vec::new();
    };
    let Ok(val) = resp.json::<Value>().await else {
        return Vec::new();
    };

    val.pointer("/CheckpointLoaderSimple/input/required/ckpt_name/0")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|item| item.as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default()
}

pub async fn check_comfyui_status(url: &str) -> ComfyUiStatus {
    let base = normalize_base_url(url);
    let client = comfy_probe_client();

    let mut active_base = base.clone();
    let mut alive = check_comfyui_queue(client, &active_base).await;
    // Also probe ComfyUI Desktop's default port 8000 if 8188 isn't listening
    if !matches!(alive, Ok(true)) && active_base.contains(":8188") {
        let alt = "http://127.0.0.1:8000";
        if matches!(check_comfyui_queue(client, alt).await, Ok(true)) {
            active_base = alt.to_string();
            alive = Ok(true);
        }
    }

    match alive {
        Ok(true) => {
            let checkpoints = fetch_checkpoints(&client, &active_base).await;
            let msg = if checkpoints.is_empty() {
                "연결되었지만 사용할 화풍 파일이 아직 없어요.".to_string()
            } else {
                format!("연결 완료 · 사용할 수 있는 화풍 {}개를 찾았어요.", checkpoints.len())
            };
            ComfyUiStatus {
                available: true,
                url: active_base,
                message: msg,
                checkpoints,
            }
        }
        Ok(false) => ComfyUiStatus {
            available: false,
            url: active_base,
            message: "로컬 이미지 프로그램에서 응답을 받지 못했어요.".to_string(),
            checkpoints: Vec::new(),
        },
        Err(_) => ComfyUiStatus {
            available: false,
            url: active_base,
            message: "로컬 이미지 프로그램이 아직 켜져 있지 않아요.".to_string(),
            checkpoints: Vec::new(),
        },
    }
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DetailRepair {
    pub image_id: String,
    pub x: f64,
    pub y: f64,
    pub size: f64,
    pub target: String,
}

// Zoom a square with surrounding context, denoise only the selected area and composite
// the feathered result back onto the original. No third-party ComfyUI nodes are needed.
fn apply_repair(
    wf: &mut Value,
    r: &DetailRepair,
    uploaded: &str,
    w: u32,
    h: u32,
) -> Result<(), String> {
    let focus = match r.target.as_str() {
        "hand" => "anatomically correct hand, five distinct natural fingers, natural wrist",
        "face" => "natural face, symmetrical eyes, consistent features, detailed expression",
        "joint" => "natural human anatomy, correct joint alignment, believable limb proportions",
        _ => return Err("보정 종류를 확인해 주세요.".into()),
    };
    if w.min(h) < 64
        || !(0.0..=1.0).contains(&r.x)
        || !(0.0..=1.0).contains(&r.y)
        || !(0.12..=0.5).contains(&r.size)
    {
        return Err("보정 범위를 확인해 주세요.".into());
    }
    let dim = w.min(h);
    let size = (r.size * dim as f64).round() as u32;
    let side = (size * 2).min(dim);
    let axis = |p: f64, n: u32| {
        let start = ((p * n as f64).round() as u32)
            .saturating_sub(size / 2)
            .min(n - size);
        let crop = start.saturating_sub((side - size) / 2).min(n - side);
        (crop, start - crop)
    };
    let (cx, x) = axis(r.x, w);
    let (cy, y) = axis(r.y, h);
    let feather = (size / 9).max(2);
    let scale = |v: u32| (v * 640 + side / 2) / side;
    let node = |name: &str, inputs: Value| json!({"class_type":name,"inputs":inputs});
    wf["11"] = node("LoadImage", json!({"image":uploaded}));
    wf["12"] = node(
        "ImageCrop",
        json!({"image":["11",0],"x":cx,"y":cy,"width":side,"height":side}),
    );
    wf["13"] = node(
        "ImageScale",
        json!({"image":["12",0],"upscale_method":"bicubic","width":640,"height":640,"crop":"disabled"}),
    );
    wf["14"] = node("VAEEncode", json!({"pixels":["13",0],"vae":["4",2]}));
    wf["15"] = node("SolidMask", json!({"value":0.0,"width":640,"height":640}));
    wf["16"] = node(
        "SolidMask",
        json!({"value":1.0,"width":scale(size),"height":scale(size)}),
    );
    wf["17"] = node(
        "MaskComposite",
        json!({"destination":["15",0],"source":["16",0],"x":scale(x),"y":scale(y),"operation":"add"}),
    );
    wf["5"] = node(
        "SetLatentNoiseMask",
        json!({"samples":["14",0],"mask":["17",0]}),
    );
    wf["3"]["inputs"]["denoise"] = json!(if r.target == "face" { 0.38 } else { 0.56 });
    wf["3"]["inputs"]["steps"] = json!(16);
    let prompt = wf["6"]["inputs"]["text"].as_str().unwrap_or_default();
    wf["6"]["inputs"]["text"] = json!(format!("close-up, {focus}, {prompt}"));
    wf["18"] = node(
        "ImageScale",
        json!({"image":["8",0],"upscale_method":"lanczos","width":side,"height":side,"crop":"disabled"}),
    );
    wf["19"] = node(
        "ImageCrop",
        json!({"image":["18",0],"x":x,"y":y,"width":size,"height":size}),
    );
    wf["20"] = node("SolidMask", json!({"value":1.0,"width":size,"height":size}));
    wf["21"] = node(
        "FeatherMask",
        json!({"mask":["20",0],"left":feather,"right":feather,"top":feather,"bottom":feather}),
    );
    wf["22"] = node(
        "ImageCompositeMasked",
        json!({"destination":["11",0],"source":["19",0],"mask":["21",0],"x":cx+x,"y":cy+y,"resize_source":false}),
    );
    wf["9"]["inputs"]["images"] = json!(["22", 0]);
    Ok(())
}

fn add_sdxl_refiner(workflow: &mut Value, checkpoint: &str, switch_at: f64) {
    let mut base = workflow["3"]["inputs"].clone();
    let steps = base["steps"].as_u64().expect("KSampler steps");
    let split = ((steps as f64 * switch_at).round() as u64).clamp(1, steps - 1);
    base["noise_seed"] = base["seed"].take();
    if let Some(inputs) = base.as_object_mut() {
        inputs.remove("seed");
        inputs.remove("denoise");
    }
    base["add_noise"] = json!("enable");
    base["start_at_step"] = json!(0);
    base["end_at_step"] = json!(split);
    base["return_with_leftover_noise"] = json!("enable");
    let mut refiner = base.clone();
    refiner["add_noise"] = json!("disable");
    refiner["start_at_step"] = json!(split);
    refiner["end_at_step"] = json!(steps);
    refiner["return_with_leftover_noise"] = json!("disable");
    refiner["model"] = json!(["11", 0]);
    refiner["positive"] = json!(["12", 0]);
    refiner["negative"] = json!(["13", 0]);
    refiner["latent_image"] = json!(["3", 0]);

    let width = workflow["5"]["inputs"]["width"].clone();
    let height = workflow["5"]["inputs"]["height"].clone();
    workflow["11"] = json!({
        "class_type": "CheckpointLoaderSimple",
        "inputs": {"ckpt_name": checkpoint}
    });
    for (id, source, score) in [("12", "6", 6.0), ("13", "7", 2.5)] {
        let text = workflow[source]["inputs"]["text"].clone();
        workflow[id] = json!({
            "class_type": "CLIPTextEncodeSDXLRefiner",
            "inputs": {"text": text, "width": width, "height": height, "clip": ["11", 1], "ascore": score}
        });
    }
    workflow["3"] = json!({"class_type": "KSamplerAdvanced", "inputs": base});
    workflow["14"] = json!({"class_type": "KSamplerAdvanced", "inputs": refiner});
    workflow["8"]["inputs"]["samples"] = json!(["14", 0]);
}

#[allow(dead_code)]
pub async fn generate_image_via_comfyui(
    app: &AppHandle,
    settings: &AppSettings,
    book: &Book,
    message_id: Option<&str>,
    scene_prompt: &str,
    dest_images_dir: &Path,
) -> Result<(String, PathBuf), String> {
    generate_image_via_comfyui_with_face_ref(
        Some(app),
        settings,
        book,
        message_id,
        scene_prompt,
        dest_images_dir,
        None,
        None,
        None,
        None,
        None,
        None,
    )
    .await
}

pub async fn generate_image_via_comfyui_with_options(
    app: Option<&AppHandle>,
    settings: &AppSettings,
    book: &Book,
    message_id: Option<&str>,
    scene_prompt: &str,
    dest_images_dir: &Path,
    seed_override: Option<u64>,
    size_override: Option<(i64, i64)>,
    progress_detail: Option<&str>,
    repair: Option<(&Path, &DetailRepair)>,
    studio_sampling: Option<&StudioSampling>,
) -> Result<(String, PathBuf), String> {
    generate_image_via_comfyui_with_face_ref(
        app,
        settings,
        book,
        message_id,
        scene_prompt,
        dest_images_dir,
        seed_override,
        size_override,
        progress_detail,
        repair,
        studio_sampling,
        None,
    )
    .await
}

pub async fn generate_image_via_comfyui_with_face_ref(
    app: Option<&AppHandle>,
    settings: &AppSettings,
    book: &Book,
    message_id: Option<&str>,
    scene_prompt: &str,
    dest_images_dir: &Path,
    seed_override: Option<u64>,
    size_override: Option<(i64, i64)>,
    progress_detail: Option<&str>,
    repair: Option<(&Path, &DetailRepair)>,
    studio_sampling: Option<&StudioSampling>,
    face_ref: Option<&crate::comfyui_ext::FaceLockRef>,
) -> Result<(String, PathBuf), String> {
    let sampling = studio_sampling.cloned().unwrap_or_default();
    let studio_seed = sampling.seed.as_deref().filter(|seed| !seed.is_empty())
        .map(|seed| {
            seed.parse::<u64>().map_err(|_| {
                "시드는 0부터 18446744073709551615까지의 정수로 입력해 주세요."
            })
        })
        .transpose()?;
    let refiner_switch = sampling.refiner_switch.unwrap_or(0.8);
    if !(0.1..=0.95).contains(&refiner_switch) {
        return Err("Refiner 전환 시점은 10~95%로 설정해 주세요.".into());
    }
    let _device = crate::local_llm::reserve_for_comfyui().await;
    let base = if let Some(handle) = app {
        ensure_local_art_engine_running(handle, &settings.comfyui_url, &book.id, message_id).await?
    } else {
        probe_comfyui_alive(&settings.comfyui_url).await.ok_or("ComfyUI 연결 실패")?
    };
    let client = comfy_api_client();

    let _ = app.map(|app| app.emit(
        "image-progress",
        ImageProgressPayload {
            book_id: book.id.clone(),
            message_id: message_id.map(|s| s.to_string()),
            status: "generating".to_string(),
            detail: progress_detail
                .unwrap_or("장면에 어울리는 이미지를 그리는 중이에요...")
                .to_string(),
        },
    ));

    let checkpoint = if let Some(book_model) = book
        .image_model
        .as_deref()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
    {
        book_model.to_string()
    } else if !settings.comfyui_checkpoint.trim().is_empty() {
        settings.comfyui_checkpoint.trim().to_string()
    } else {
        let list = fetch_checkpoints(&client, &base).await;
        list.into_iter().next().ok_or_else(|| {
            "사용할 화풍 모델이 아직 없어요. 설정에서 화풍 모델을 선택해 주세요.".to_string()
        })?
    };

    let positive_prompt = if book.art_style.trim().is_empty() {
        format!(
            "masterpiece, best quality, consistent art style, {}",
            scene_prompt.trim()
        )
    } else {
        format!(
            "masterpiece, best quality, {}, {}",
            book.art_style.trim(),
            scene_prompt.trim()
        )
    };
    let negative_prompt = if settings.comfyui_negative_prompt.trim().is_empty() {
        "lowres, bad anatomy, bad hands, text, watermark, signature, blurry, worst quality, low quality".to_string()
    } else {
        settings.comfyui_negative_prompt.trim().to_string()
    };

    let negative_prompt = format!("{negative_prompt}, fused fingers, extra digits, missing fingers, extra limbs, dislocated joints, twisted wrists, malformed hands, distorted face");

    let (raw_w, raw_h) = size_override.unwrap_or((settings.comfyui_width, settings.comfyui_height));
    let width = raw_w.clamp(512, 1536);
    let height = raw_h.clamp(512, 1536);
    let steps = settings.comfyui_steps.clamp(4, 60);
    let cfg = settings.comfyui_cfg.clamp(1.0, 15.0);

    // Use fixed seed override when provided (e.g. character portrait lock), else 48-bit random seed
    let seed: u64 = studio_seed.or(seed_override.filter(|&s| s > 0)).unwrap_or_else(|| {
        let uuid_bytes = Uuid::new_v4();
        let b = uuid_bytes.as_bytes();
        u64::from_le_bytes([b[0], b[1], b[2], b[3], b[4], b[5], 0, 0])
    });

    // Resolve optional LoRA (per-book overrides global setting)
    let active_lora: Option<(String, f64)> = if let Some(bl) = book
        .lora_name
        .as_deref()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
    {
        Some((bl.to_string(), book.lora_strength.clamp(0.0, 1.5)))
    } else if !settings.comfyui_lora.trim().is_empty() {
        Some((
            settings.comfyui_lora.trim().to_string(),
            settings.comfyui_lora_strength.clamp(0.0, 1.5),
        ))
    } else {
        None
    };

    // Auto-relocate misplaced Krea 2 diffusion-only models dropped into models/checkpoints/
    let ckpt_lower = checkpoint.to_lowercase();
    let looks_like_krea_diffusion = ckpt_lower.contains("krea2")
        || ckpt_lower.contains("krea_2")
        || ckpt_lower.contains("gonzalomo");
    if looks_like_krea_diffusion {
        let install_dir = default_comfyui_dir();
        let wrong_path = install_dir.join("models").join("checkpoints").join(&checkpoint);
        let right_dir = install_dir.join("models").join("diffusion_models");
        let right_path = right_dir.join(&checkpoint);
        if wrong_path.is_file() && !right_path.exists() {
            let _ = fs::create_dir_all(&right_dir);
            if fs::rename(&wrong_path, &right_path).is_ok() {
                crate::local_llm::push_engine_log(
                    "ComfyUI",
                    format!("Krea 2 모델 위치를 diffusion_models 폴더로 자동 정리했어요: {checkpoint}"),
                );
            }
        }
    }

    // Detect whether the chosen model is a diffusion-only Krea 2 model (lives in models/diffusion_models/)
    let diffusion_models = fetch_diffusion_models(&client, &base).await;
    let is_diffusion_model = looks_like_krea_diffusion
        || diffusion_models
            .iter()
            .any(|m| m.eq_ignore_ascii_case(&checkpoint))
        || default_comfyui_dir()
            .join("models")
            .join("diffusion_models")
            .join(&checkpoint)
            .exists();

    if repair.is_some() && is_diffusion_model {
        return Err("부분 보정은 SDXL 체크포인트에서 사용할 수 있어요.".into());
    }
    let refiner = sampling.refiner.as_deref().map(str::trim).filter(|name| !name.is_empty());
    if let Some(refiner) = refiner {
        if is_diffusion_model || refiner.eq_ignore_ascii_case(&checkpoint) {
            return Err("Refiner에는 베이스 모델과 별도의 SDXL Refiner 체크포인트를 선택해 주세요.".into());
        }
        let installed = fetch_checkpoints(client, &base).await;
        if !refiner.to_lowercase().contains("refiner") || !installed.iter().any(|name| name == refiner) {
            return Err("선택한 SDXL Refiner가 ComfyUI에 설치되어 있는지 확인해 주세요.".into());
        }
    }
    let mut workflow = if is_diffusion_model {
        let (clip_name, vae_name) =
            ensure_krea2_companions(app.ok_or("Krea 2 준비가 필요해요.")?, &client, &base, &book.id, message_id).await?;

        // Honor user-chosen steps, CFG, and negative prompt in Image Studio without locking;
        // for Story Chat books still carrying SDXL global defaults (steps>=20 & cfg>=5.0), use safe Krea 2 defaults.
        let krea_prompt = if book.art_style.trim().is_empty() {
            scene_prompt.trim().to_string()
        } else {
            format!("{}, {}", book.art_style.trim(), scene_prompt.trim())
        };
        let is_studio_request = book.id == "studio";
        let (krea_steps, krea_cfg) = if is_studio_request {
            (steps.clamp(4, 60), cfg.clamp(1.0, 15.0))
        } else if steps >= 20 && cfg >= 5.0 {
            (8, 1.0)
        } else {
            (steps.clamp(4, 60), cfg.clamp(1.0, 15.0))
        };
        let krea_negative = if krea_cfg > 1.0 {
            negative_prompt.as_str()
        } else {
            ""
        };
        let model_src = if active_lora.is_some() {
            json!(["10", 0])
        } else {
            json!(["4", 0])
        };

        let mut wf = json!({
            "3": {
                "class_type": "KSampler",
                "inputs": {
                    "seed": seed,
                    "steps": krea_steps,
                    "cfg": krea_cfg,
                    "sampler_name": sampling.sampler.as_deref().unwrap_or("euler"),
                    "scheduler": sampling.scheduler.as_deref().unwrap_or("simple"),
                    "denoise": 1.0,
                    "model": model_src,
                    "positive": ["6", 0],
                    "negative": ["7", 0],
                    "latent_image": ["5", 0]
                }
            },
            "4": {
                "class_type": "UNETLoader",
                "inputs": {
                    "unet_name": checkpoint,
                    "weight_dtype": "default"
                }
            },
            "11": {
                "class_type": "CLIPLoader",
                "inputs": {
                    "clip_name": clip_name,
                    "type": "krea2"
                }
            },
            "12": {
                "class_type": "VAELoader",
                "inputs": {
                    "vae_name": vae_name
                }
            },
            "5": {
                "class_type": "EmptySD3LatentImage",
                "inputs": {
                    "width": width,
                    "height": height,
                    "batch_size": 1
                }
            },
            "6": {
                "class_type": "CLIPTextEncode",
                "inputs": {
                    "text": krea_prompt,
                    "clip": ["11", 0]
                }
            },
            "7": {
                "class_type": "CLIPTextEncode",
                "inputs": {
                    "text": krea_negative,
                    "clip": ["11", 0]
                }
            },
            "8": {
                "class_type": "VAEDecode",
                "inputs": {
                    "samples": ["3", 0],
                    "vae": ["12", 0]
                }
            },
            "9": {
                "class_type": "SaveImage",
                "inputs": {
                    "filename_prefix": "StoryChat_Krea2",
                    "images": ["8", 0]
                }
            }
        });

        if let Some((lora_file, lora_strength)) = active_lora {
            if let Some(map) = wf.as_object_mut() {
                map.insert(
                    "10".to_string(),
                    json!({
                        "class_type": "LoraLoaderModelOnly",
                        "inputs": {
                            "lora_name": lora_file,
                            "strength_model": lora_strength,
                            "model": ["4", 0]
                        }
                    }),
                );
            }
        }
        wf
    } else {
        let (model_src, clip_src) = if active_lora.is_some() {
            (json!(["10", 0]), json!(["10", 1]))
        } else {
            (json!(["4", 0]), json!(["4", 1]))
        };

        let mut wf = json!({
            "3": {
                "class_type": "KSampler",
                "inputs": {
                    "seed": seed,
                    "steps": steps,
                    "cfg": cfg,
                    "sampler_name": sampling.sampler.as_deref().unwrap_or("dpmpp_2m"),
                    "scheduler": sampling.scheduler.as_deref().unwrap_or("karras"),
                    "denoise": 1.0,
                    "model": model_src,
                    "positive": ["6", 0],
                    "negative": ["7", 0],
                    "latent_image": ["5", 0]
                }
            },
            "4": {
                "class_type": "CheckpointLoaderSimple",
                "inputs": {
                    "ckpt_name": checkpoint
                }
            },
            "5": {
                "class_type": "EmptyLatentImage",
                "inputs": {
                    "width": width,
                    "height": height,
                    "batch_size": 1
                }
            },
            "6": {
                "class_type": "CLIPTextEncode",
                "inputs": {
                    "text": positive_prompt,
                    "clip": clip_src
                }
            },
            "7": {
                "class_type": "CLIPTextEncode",
                "inputs": {
                    "text": negative_prompt,
                    "clip": clip_src
                }
            },
            "8": {
                "class_type": "VAEDecode",
                "inputs": {
                    "samples": ["3", 0],
                    "vae": ["4", 2]
                }
            },
            "9": {
                "class_type": "SaveImage",
                "inputs": {
                    "filename_prefix": "StoryChat",
                    "images": ["8", 0]
                }
            }
        });

        if let Some((lora_file, lora_strength)) = active_lora {
            if let Some(map) = wf.as_object_mut() {
                map.insert(
                    "10".to_string(),
                    json!({
                        "class_type": "LoraLoader",
                        "inputs": {
                            "lora_name": lora_file,
                            "strength_model": lora_strength,
                            "strength_clip": lora_strength,
                            "model": ["4", 0],
                            "clip": ["4", 1]
                        }
                    }),
                );
            }
        }
        wf
    };

    if let Some(refiner) = refiner {
        add_sdxl_refiner(&mut workflow, refiner, refiner_switch);
    }
    let mut _uploaded_input_guard: Option<ComfyInputCleanupGuard> = None;
    let mut _face_ref_guard: Option<ComfyInputCleanupGuard> = None;
    if let Some((source, region)) = repair {
        let (w,h) = image::image_dimensions(source).map_err(|_|"원본 해상도를 읽지 못했어요.")?;
        let uploaded = upload_image_to_comfyui(client, &base, source).await?;
        apply_repair(&mut workflow, region, &uploaded, w, h)?;
        _uploaded_input_guard = Some(ComfyInputCleanupGuard::new(uploaded));
    } else if !is_diffusion_model {
        if let Some(fref) = face_ref {
            if fref.image_path.is_file() {
                if let Some(mode) = crate::comfyui_ext::detect_live_face_lock_mode(client, &base).await {
                    if let Ok(uploaded) = upload_image_to_comfyui(client, &base, &fref.image_path).await {
                        if crate::comfyui_ext::apply_face_lock_to_workflow(
                            &mut workflow,
                            &uploaded,
                            mode,
                            fref.strength,
                        )
                        .is_ok()
                        {
                            crate::local_llm::push_engine_log(
                                "ComfyUI",
                                format!("얼굴 고정 적용 ({mode}, 강도 {:.2})", fref.strength),
                            );
                            _face_ref_guard = Some(ComfyInputCleanupGuard::new(uploaded));
                        }
                    }
                }
            }
        }
    }
    let client_id = Uuid::new_v4().to_string();
    let queue_resp = client
        .post(format!("{base}/prompt"))
        .json(&json!({
            "prompt": workflow,
            "client_id": client_id
        }))
        .send()
        .await
        .map_err(|_| {
            "로컬 이미지 프로그램이 꺼져 있는 것 같아요. 먼저 실행한 뒤 다시 시도해 주세요.".to_string()
        })?;

    if !queue_resp.status().is_success() {
        return Err("이미지 요청을 처리하지 못했어요. 설정에서 선택한 화풍을 확인해 주세요.".to_string());
    }

    let queue_json: Value = queue_resp
        .json()
        .await
        .map_err(|_| "이미지 응답을 확인하지 못했어요. 다시 시도해 주세요.".to_string())?;
    let prompt_id = queue_json
        .get("prompt_id")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "이미지 생성을 시작하지 못했어요. 다시 시도해 주세요.".to_string())?
        .to_string();

    let _ = app.map(|app| app.emit(
        "image-progress",
        ImageProgressPayload {
            book_id: book.id.clone(),
            message_id: message_id.map(|s| s.to_string()),
            status: "generating".to_string(),
            detail: "장면 일러스트를 정성스럽게 완성하고 있어요...".to_string(),
        },
    ));

    // Poll /history/{prompt_id} until output image is ready (up to 6 minutes to handle queued jobs safely)
    clear_cancel_flag();
    let mut image_meta: Option<(String, String, String)> = None;
    let mut missing_queue_streak: u8 = 0;
    for attempt in 0..450 {
        if is_cancel_requested() {
            abort_and_free_comfyui(client, &base, Some(&prompt_id), true).await;
            return Err("이미지 생성을 중지하고 GPU·메모리를 정리했어요.".to_string());
        }
        tokio::time::sleep(Duration::from_millis(800)).await;
        if is_cancel_requested() {
            abort_and_free_comfyui(client, &base, Some(&prompt_id), true).await;
            return Err("이미지 생성을 중지하고 GPU·메모리를 정리했어요.".to_string());
        }
        let hist_url = format!("{base}/history/{prompt_id}");
        let Ok(resp) = client.get(&hist_url).send().await else {
            continue;
        };
        let Ok(hist) = resp.json::<Value>().await else {
            continue;
        };
        let Some(entry) = hist.get(&prompt_id) else {
            // Periodically verify the job is still running or queued; abort early if ComfyUI dropped it
            if attempt >= 12 && attempt % 15 == 0 {
                if let Some(in_q) = is_prompt_in_queue(client, &base, &prompt_id).await {
                    if !in_q {
                        missing_queue_streak += 1;
                        if missing_queue_streak >= 2 {
                            abort_and_free_comfyui(client, &base, Some(&prompt_id), true).await;
                            return Err("로컬 이미지 엔진에서 작업이 중단되었어요. GPU·메모리를 정리했으니 다시 시도해 주세요.".to_string());
                        }
                    } else {
                        missing_queue_streak = 0;
                    }
                }
            }
            // If waiting in queue for >12s, check /queue and inform user gently
            if attempt == 15 {
                if let Ok(q_resp) = client.get(format!("{base}/queue")).send().await {
                    if let Ok(q_json) = q_resp.json::<Value>().await {
                        let pending_len = q_json
                            .get("queue_pending")
                            .and_then(|v| v.as_array())
                            .map(|a| a.len())
                            .unwrap_or(0);
                        if pending_len > 0 {
                            let _ = app.map(|app| app.emit(
                                "image-progress",
                                ImageProgressPayload {
                                    book_id: book.id.clone(),
                                    message_id: message_id.map(|s| s.to_string()),
                                    status: "generating".to_string(),
                                    detail: "앞선 그림이 끝나는 대로 순서대로 그리고 있어요..."
                                        .to_string(),
                                },
                            ));
                        }
                    }
                }
            }
            continue;
        };

        if let Some(status_str) = entry.pointer("/status/status_str").and_then(|v| v.as_str()) {
            if status_str == "error" {
                let err_detail = entry
                    .pointer("/status/messages")
                    .and_then(|v| v.as_array())
                    .and_then(|msgs| {
                        msgs.iter().find_map(|m| {
                            let arr = m.as_array()?;
                            if arr.first()?.as_str()? == "execution_error" {
                                arr.get(1)?
                                    .get("exception_message")?
                                    .as_str()
                                    .map(|s| s.to_string())
                            } else {
                                None
                            }
                        })
                    })
                    .unwrap_or_default();
                // Immediately interrupt and release GPU/RAM so failed jobs never linger in background
                abort_and_free_comfyui(client, &base, Some(&prompt_id), true).await;
                crate::local_llm::push_engine_log(
                    "ComfyUI",
                    format!("오류로 작업 중단 및 GPU/RAM 해제 완료: {}", err_detail.chars().take(120).collect::<String>()),
                );
                let lower = err_detail.to_lowercase();
                if lower.contains("clip input is invalid") || lower.contains("does not contain a valid clip") {
                    return Err("선택한 파일은 텍스트 인코더가 분리된 모델이거나 LoRA 파일이라 단독 실행할 수 없어요. SDXL 올인원 모델(RealVisXL, Juggernaut XL, Hassaku XL 등)을 선택해 주세요.".to_string());
                }
                if lower.contains("lora") || lower.contains("size mismatch") || lower.contains("shape") {
                    return Err("선택한 LoRA가 현재 화풍 모델과 기반이 맞지 않아요 (SDXL/Illustrious 모델은 같은 기반 LoRA만 호환돼요). LoRA를 끄거나 호환되는 LoRA를 선택해 주세요.".to_string());
                }
                if lower.contains("out of memory") || lower.contains("cuda") {
                    return Err("그래픽 메모리가 부족해 그림을 완성하지 못했어요. GPU·메모리를 비웠으니 비율·크기를 조금 줄여서(768×1024) 다시 시도해 주세요.".to_string());
                }
                return Err("이미지를 그리는 중 문제가 생겼어요. 백그라운드 작업을 중지하고 메모리를 정리했습니다.".to_string());
            }
        }

        if let Some(outputs) = entry.get("outputs").and_then(|v| v.as_object()) {
            for (_node_id, node_out) in outputs {
                if let Some(imgs) = node_out.get("images").and_then(|v| v.as_array()) {
                    if let Some(first) = imgs.first() {
                        let fname = first
                            .get("filename")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        let sub = first
                            .get("subfolder")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        let img_type = first
                            .get("type")
                            .and_then(|v| v.as_str())
                            .unwrap_or("output")
                            .to_string();
                        if !fname.is_empty() {
                            image_meta = Some((fname, sub, img_type));
                            break;
                        }
                    }
                }
            }
        }

        if image_meta.is_some() {
            break;
        }
    }

    let Some((filename, subfolder, img_type)) = image_meta else {
        abort_and_free_comfyui(client, &base, Some(&prompt_id), true).await;
        crate::local_llm::push_engine_log("ComfyUI", "시간 초과로 이미지 작업을 강제 중단하고 GPU/RAM을 비웠어요.");
        return Err("이미지 생성이 오래 걸려 강제 중단하고 GPU·메모리를 비웠어요. 다시 시도해 주세요.".to_string());
    };

    let view_resp = client
        .get(format!("{base}/view"))
        .query(&[
            ("filename", filename.as_str()),
            ("subfolder", subfolder.as_str()),
            ("type", img_type.as_str()),
        ])
        .send()
        .await
        .map_err(|_| "완성된 이미지를 불러오지 못했어요. 다시 시도해 주세요.".to_string())?;

    if !view_resp.status().is_success() {
        return Err("완성된 이미지를 불러오는 중 문제가 생겼어요.".to_string());
    }

    let bytes = view_resp
        .bytes()
        .await
        .map_err(|_| "이미지 파일을 읽는 중 문제가 생겼어요.".to_string())?;

    let ext = Path::new(&filename)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("png")
        .to_lowercase();
    let image_id = Uuid::new_v4().to_string();
    let dest_path = dest_images_dir.join(format!("{image_id}.{ext}"));

    fs::write(&dest_path, &bytes)
        .map_err(|_| "보관함에 이미지를 저장하지 못했어요.".to_string())?;

    // Clean up ComfyUI's temporary output file & history entry now that StoryChat saved its copy
    cleanup_comfyui_temp_file(&img_type, &subfolder, &filename);
    delete_comfyui_history_entry(client, &base, &prompt_id).await;

    let _ = app.map(|app| app.emit(
        "image-progress",
        ImageProgressPayload {
            book_id: book.id.clone(),
            message_id: message_id.map(|s| s.to_string()),
            status: "done".to_string(),
            detail: "이미지가 보관함에 저장되었어요.".to_string(),
        },
    ));

    Ok((image_id, dest_path))
}

fn read_image_dimensions_from_bytes(bytes: &[u8]) -> Option<(u32, u32)> {
    // PNG: 8-byte signature + IHDR chunk at bytes 16..24
    if bytes.len() >= 24 && &bytes[0..8] == b"\x89PNG\r\n\x1a\n" {
        let w = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
        let h = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
        if w > 0 && h > 0 {
            return Some((w, h));
        }
    }
    // JPEG: scan SOF0/SOF2 markers
    if bytes.len() >= 4 && bytes[0] == 0xFF && bytes[1] == 0xD8 {
        let mut i = 2usize;
        while i + 9 < bytes.len() {
            if bytes[i] != 0xFF {
                break;
            }
            let marker = bytes[i + 1];
            i += 2;
            if marker == 0xD9 || marker == 0xDA {
                break;
            }
            if i + 2 > bytes.len() {
                break;
            }
            let seg_len = u16::from_be_bytes([bytes[i], bytes[i + 1]]) as usize;
            if matches!(marker, 0xC0 | 0xC1 | 0xC2) && i + 7 < bytes.len() {
                let h = u16::from_be_bytes([bytes[i + 3], bytes[i + 4]]) as u32;
                let w = u16::from_be_bytes([bytes[i + 5], bytes[i + 6]]) as u32;
                if w > 0 && h > 0 {
                    return Some((w, h));
                }
            }
            if seg_len < 2 {
                break;
            }
            i += seg_len;
        }
    }
    // WebP (VP8X / VP8 / VP8L)
    if bytes.len() >= 30 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        if &bytes[12..16] == b"VP8X" {
            let w = 1 + u32::from_le_bytes([bytes[24], bytes[25], bytes[26], 0]);
            let h = 1 + u32::from_le_bytes([bytes[27], bytes[28], bytes[29], 0]);
            if w > 0 && h > 0 {
                return Some((w, h));
            }
        }
    }
    None
}

fn choose_video_dimensions(src_path: &Path, engine: &str) -> (i64, i64) {
    let dims = fs::read(src_path)
        .ok()
        .and_then(|b| read_image_dimensions_from_bytes(&b));
    let (w, h) = dims.unwrap_or((768, 1024));
    if engine == "wan22_quality" {
        if w > h + 64 {
            (704, 480)
        } else if h > w + 64 {
            (480, 704)
        } else {
            (576, 576)
        }
    } else {
        // LTX-Video works best with dimensions divisible by 32
        if w > h + 64 {
            (704, 512)
        } else if h > w + 64 {
            (512, 704)
        } else {
            (576, 576)
        }
    }
}

fn comfyui_candidate_roots() -> Vec<PathBuf> {
    let mut roots = Vec::new();
    let mut push_unique = |p: PathBuf| {
        if !roots.iter().any(|existing: &PathBuf| existing == &p) {
            roots.push(p);
        }
    };
    push_unique(default_comfyui_dir());
    push_unique(standalone_comfyui_dir());
    if let Some(desktop) = comfyui_desktop_base_path() {
        push_unique(desktop);
    }
    roots
}

fn sanitize_comfy_rel_path(subfolder: &str, filename: &str) -> Option<PathBuf> {
    let clean_name = Path::new(filename.trim()).file_name()?.to_str()?;
    if clean_name.is_empty()
        || clean_name == "."
        || clean_name == ".."
        || filename.contains('/')
        || filename.contains('\\')
    {
        return None;
    }

    let mut rel = PathBuf::new();
    let trimmed_sub = subfolder.trim();
    if !trimmed_sub.is_empty() {
        for comp in Path::new(trimmed_sub).components() {
            match comp {
                std::path::Component::Normal(seg) => rel.push(seg),
                std::path::Component::CurDir => {}
                _ => return None,
            }
        }
    }
    rel.push(clean_name);
    Some(rel)
}

fn cleanup_comfyui_temp_file_in_roots(
    roots: &[PathBuf],
    folder_type: &str,
    subfolder: &str,
    filename: &str,
) -> bool {
    let bucket = match folder_type.trim().to_lowercase().as_str() {
        "output" | "" => "output",
        "temp" => "temp",
        "input" => "input",
        _ => return false,
    };
    let Some(rel) = sanitize_comfy_rel_path(subfolder, filename) else {
        return false;
    };
    let mut removed = false;
    for root in roots {
        let candidate = root.join(bucket).join(&rel);
        if candidate.is_file() && fs::remove_file(&candidate).is_ok() {
            removed = true;
        }
    }
    removed
}

pub(crate) fn cleanup_comfyui_temp_file(folder_type: &str, subfolder: &str, filename: &str) {
    let roots = comfyui_candidate_roots();
    let _ = cleanup_comfyui_temp_file_in_roots(&roots, folder_type, subfolder, filename);
}

/// Sweep stale StoryChat-prefixed temp outputs/inputs left behind in ComfyUI folders
/// (e.g., from cancelled/errored/timed-out generations). Skips files modified within 5 minutes
/// so any in-flight generation is never affected.
pub fn sweep_stale_comfyui_storychat_temp_files() -> usize {
    use std::time::{Duration, SystemTime};
    let min_age = Duration::from_secs(300);
    let now = SystemTime::now();
    let mut removed = 0usize;

    for root in comfyui_candidate_roots() {
        for (sub, prefix) in [("output", "storychat_"), ("input", "storychat_")] {
            let dir = root.join(sub);
            let Ok(entries) = fs::read_dir(&dir) else {
                continue;
            };
            for entry in entries.flatten() {
                let p = entry.path();
                if !p.is_file() {
                    continue;
                }
                let lower = p
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("")
                    .to_ascii_lowercase();
                if !lower.starts_with(prefix) {
                    continue;
                }
                let is_stale = fs::metadata(&p)
                    .and_then(|m| m.modified())
                    .ok()
                    .and_then(|m| now.duration_since(m).ok())
                    .is_some_and(|age| age >= min_age);
                if is_stale && fs::remove_file(&p).is_ok() {
                    removed += 1;
                }
            }
        }
    }
    removed
}

pub(crate) async fn delete_comfyui_history_entry(client: &reqwest::Client, base: &str, prompt_id: &str) {
    let _ = client
        .post(format!("{base}/history"))
        .json(&json!({ "delete": [prompt_id] }))
        .send()
        .await;
}

/// RAII guard that removes a temporary image uploaded into ComfyUI's `input/` folder
/// when the workflow finishes (whether it succeeded or failed).
pub(crate) struct ComfyInputCleanupGuard {
    filename: String,
}

impl ComfyInputCleanupGuard {
    pub(crate) fn new(filename: String) -> Self {
        Self { filename }
    }
}

impl Drop for ComfyInputCleanupGuard {
    fn drop(&mut self) {
        if !self.filename.trim().is_empty() {
            cleanup_comfyui_temp_file("input", "", &self.filename);
        }
    }
}

pub(crate) async fn upload_image_to_comfyui(
    client: &reqwest::Client,
    base: &str,
    src_path: &Path,
) -> Result<String, String> {
    let bytes =
        fs::read(src_path).map_err(|_| "원본 이미지 파일을 읽지 못했어요.".to_string())?;
    let ext = src_path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("png")
        .to_lowercase();
    let mime = match ext.as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        _ => "image/png",
    };
    let upload_name = format!("storychat_i2v_{}.{ext}", Uuid::new_v4().simple());
    let boundary = format!("----StoryChatBoundary{}", Uuid::new_v4().simple());

    let mut body: Vec<u8> = Vec::with_capacity(bytes.len() + 512);
    body.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"overwrite\"\r\n\r\ntrue\r\n"
        )
        .as_bytes(),
    );
    body.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"image\"; filename=\"{upload_name}\"\r\nContent-Type: {mime}\r\n\r\n"
        )
        .as_bytes(),
    );
    body.extend_from_slice(&bytes);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());

    let resp = client
        .post(format!("{base}/upload/image"))
        .header(
            reqwest::header::CONTENT_TYPE,
            format!("multipart/form-data; boundary={boundary}"),
        )
        .body(body)
        .send()
        .await
        .map_err(|_| "로컬 화풍 도우미로 원본 이미지를 보내지 못했어요.".to_string())?;

    if !resp.status().is_success() {
        return Err("원본 이미지를 불러오지 못했어요. 다시 시도해 주세요.".to_string());
    }

    let val: Value = resp
        .json()
        .await
        .map_err(|_| "이미지 업로드 응답을 확인하지 못했어요.".to_string())?;
    Ok(val
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or(&upload_name)
        .to_string())
}

async fn download_video_asset_with_progress(
    app: &AppHandle,
    book_id: &str,
    message_id: Option<&str>,
    url: &str,
    dest_path: &Path,
    label: &str,
) -> Result<(), String> {
    if dest_path.exists()
        && fs::metadata(dest_path)
            .map(|m| m.len() > 50_000_000)
            .unwrap_or(false)
    {
        return Ok(());
    }
    if let Some(parent) = dest_path.parent() {
        fs::create_dir_all(parent)
            .map_err(|_| "모션 모델 폴더를 만들지 못했어요.".to_string())?;
    }

    let _ = app.emit(
        "image-progress",
        ImageProgressPayload {
            book_id: book_id.to_string(),
            message_id: message_id.map(|s| s.to_string()),
            status: "generating".to_string(),
            detail: format!("움직이는 이미지 모델({label})을 처음 1회 내려받는 중이에요..."),
        },
    );

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(3600))
        .user_agent("StoryChat/0.2")
        .build()
        .map_err(|_| "모델 다운로드를 준비하지 못했어요.".to_string())?;

    let mut resp = client
        .get(url)
        .send()
        .await
        .map_err(|_| format!("{label} 다운로드에 실패했어요. 인터넷 연결을 확인해 주세요."))?;
    if !resp.status().is_success() {
        return Err(format!("{label} 파일을 내려받지 못했어요."));
    }

    let total = resp.content_length().unwrap_or(0);
    let tmp = dest_path.with_extension("part");
    let mut file =
        File::create(&tmp).map_err(|_| "임시 파일을 만들지 못했어요.".to_string())?;
    let mut downloaded: u64 = 0;
    let mut last_pct: u8 = 0;

    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|_| format!("{label} 다운로드 중 연결이 끊어졌어요."))?
    {
        file.write_all(&chunk)
            .map_err(|_| "디스크 공간이 부족하거나 파일 저장에 실패했어요.".to_string())?;
        downloaded += chunk.len() as u64;
        if total > 0 {
            let pct = ((downloaded * 100) / total).min(100) as u8;
            if pct >= last_pct.saturating_add(5) || pct == 100 {
                last_pct = pct;
                let _ = app.emit(
                    "image-progress",
                    ImageProgressPayload {
                        book_id: book_id.to_string(),
                        message_id: message_id.map(|s| s.to_string()),
                        status: "generating".to_string(),
                        detail: format!("모션 모델({label}) 설치 중... ({pct}%)"),
                    },
                );
            }
        }
    }
    file.flush().ok();
    drop(file);
    if dest_path.exists() {
        let _ = fs::remove_file(dest_path);
    }
    fs::rename(&tmp, dest_path)
        .map_err(|_| "다운로드한 모션 파일 정리에 실패했어요.".to_string())?;
    Ok(())
}

async fn ensure_ltxv_models(
    app: &AppHandle,
    book_id: &str,
    message_id: Option<&str>,
) -> Result<(String, String), String> {
    let models_dir = default_comfyui_dir().join("models");
    let ckpt_name = "ltxv-2b-0.9.8-distilled-fp8.safetensors";
    let clip_name = "t5xxl_fp8_e4m3fn_scaled.safetensors";

    download_video_asset_with_progress(
        app,
        book_id,
        message_id,
        "https://huggingface.co/Lightricks/LTX-Video/resolve/main/ltxv-2b-0.9.8-distilled-fp8.safetensors",
        &models_dir.join("checkpoints").join(ckpt_name),
        "LTX-Video 2B 본체",
    )
    .await?;

    download_video_asset_with_progress(
        app,
        book_id,
        message_id,
        "https://huggingface.co/comfyanonymous/flux_text_encoders/resolve/main/t5xxl_fp8_e4m3fn_scaled.safetensors",
        &models_dir.join("text_encoders").join(clip_name),
        "T5 텍스트 인코더",
    )
    .await?;

    Ok((ckpt_name.to_string(), clip_name.to_string()))
}

async fn ensure_wan22_models(
    app: &AppHandle,
    book_id: &str,
    message_id: Option<&str>,
) -> Result<(String, String, String), String> {
    let models_dir = default_comfyui_dir().join("models");
    let unet_name = "wan2.2_ti2v_5B_fp16.safetensors";
    let clip_name = "umt5_xxl_fp8_e4m3fn_scaled.safetensors";
    let vae_name = "wan2.2_vae.safetensors";

    download_video_asset_with_progress(
        app,
        book_id,
        message_id,
        "https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files/diffusion_models/wan2.2_ti2v_5B_fp16.safetensors",
        &models_dir.join("diffusion_models").join(unet_name),
        "Wan 2.2 5B 본체",
    )
    .await?;

    download_video_asset_with_progress(
        app,
        book_id,
        message_id,
        "https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files/text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors",
        &models_dir.join("text_encoders").join(clip_name),
        "UMT5 텍스트 인코더",
    )
    .await?;

    download_video_asset_with_progress(
        app,
        book_id,
        message_id,
        "https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/resolve/main/split_files/vae/wan2.2_vae.safetensors",
        &models_dir.join("vae").join(vae_name),
        "Wan 2.2 VAE",
    )
    .await?;

    Ok((
        unet_name.to_string(),
        clip_name.to_string(),
        vae_name.to_string(),
    ))
}

pub async fn animate_image_via_comfyui(
    app: &AppHandle,
    settings: &AppSettings,
    book_id: &str,
    message_id: Option<&str>,
    source_image_path: &Path,
    motion_prompt: &str,
    engine: &str,
    duration_secs: u32,
    dest_dir: &Path,
) -> Result<(String, PathBuf, i64, i64), String> {
    if !source_image_path.exists() {
        return Err("원본 이미지 파일을 찾을 수 없어요.".to_string());
    }

    let _device = crate::local_llm::reserve_for_comfyui().await;
    let base =
        ensure_local_art_engine_running(app, &settings.comfyui_url, book_id, message_id).await?;
    let client = comfy_api_client();

    let use_wan = engine.trim().eq_ignore_ascii_case("wan22_quality");
    let (width, height) = choose_video_dimensions(
        source_image_path,
        if use_wan { "wan22_quality" } else { "ltxv_fast" },
    );

    let clean_prompt = if motion_prompt.trim().is_empty() {
        "gentle natural motion, soft wind moving hair and clothes, subtle breathing, smooth cinematic camera drift, high quality animation".to_string()
    } else {
        format!("{}, smooth natural motion, fluid cinematic movement", motion_prompt.trim())
    };

    let uuid_bytes = Uuid::new_v4();
    let b = uuid_bytes.as_bytes();
    let seed: u64 = u64::from_le_bytes([b[0], b[1], b[2], b[3], b[4], b[5], 0, 0]);

    let mut _uploaded_input_guard: Option<ComfyInputCleanupGuard> = None;
    let workflow = if use_wan {
        let (unet_name, clip_name, vae_name) =
            ensure_wan22_models(app, book_id, message_id).await?;
        let uploaded_name = upload_image_to_comfyui(&client, &base, source_image_path).await?;
        _uploaded_input_guard = Some(ComfyInputCleanupGuard::new(uploaded_name.clone()));
        let length: i64 = if duration_secs >= 4 { 73 } else { 49 };

        let _ = app.emit(
            "image-progress",
            ImageProgressPayload {
                book_id: book_id.to_string(),
                message_id: message_id.map(|s| s.to_string()),
                status: "generating".to_string(),
                detail: "고화질 모션(Wan 2.2)으로 움직이는 이미지를 만들고 있어요...".to_string(),
            },
        );

        json!({
            "1": {
                "class_type": "UNETLoader",
                "inputs": {
                    "unet_name": unet_name,
                    "weight_dtype": "fp8_e4m3fn"
                }
            },
            "2": {
                "class_type": "ModelSamplingSD3",
                "inputs": {
                    "model": ["1", 0],
                    "shift": 8.0
                }
            },
            "3": {
                "class_type": "CLIPLoader",
                "inputs": {
                    "clip_name": clip_name,
                    "type": "wan"
                }
            },
            "4": {
                "class_type": "VAELoader",
                "inputs": {
                    "vae_name": vae_name
                }
            },
            "5": {
                "class_type": "LoadImage",
                "inputs": {
                    "image": uploaded_name
                }
            },
            "6": {
                "class_type": "CLIPTextEncode",
                "inputs": {
                    "text": clean_prompt,
                    "clip": ["3", 0]
                }
            },
            "7": {
                "class_type": "CLIPTextEncode",
                "inputs": {
                    "text": "static, blurry, low quality, worst quality, deformed, distorted, bad anatomy, extra fingers, watermark, text, flickering, artifacts",
                    "clip": ["3", 0]
                }
            },
            "8": {
                "class_type": "Wan22ImageToVideoLatent",
                "inputs": {
                    "vae": ["4", 0],
                    "width": width,
                    "height": height,
                    "length": length,
                    "batch_size": 1,
                    "start_image": ["5", 0]
                }
            },
            "9": {
                "class_type": "KSampler",
                "inputs": {
                    "seed": seed,
                    "steps": 18,
                    "cfg": 5.0,
                    "sampler_name": "uni_pc",
                    "scheduler": "simple",
                    "denoise": 1.0,
                    "model": ["2", 0],
                    "positive": ["6", 0],
                    "negative": ["7", 0],
                    "latent_image": ["8", 0]
                }
            },
            "10": {
                "class_type": "VAEDecode",
                "inputs": {
                    "samples": ["9", 0],
                    "vae": ["4", 0]
                }
            },
            "11": {
                "class_type": "SaveAnimatedWEBP",
                "inputs": {
                    "images": ["10", 0],
                    "filename_prefix": "StoryChat_Motion",
                    "fps": 24.0,
                    "lossless": false,
                    "quality": 86,
                    "method": "default"
                }
            }
        })
    } else {
        let (ckpt_name, clip_name) = ensure_ltxv_models(app, book_id, message_id).await?;
        let uploaded_name = upload_image_to_comfyui(&client, &base, source_image_path).await?;
        _uploaded_input_guard = Some(ComfyInputCleanupGuard::new(uploaded_name.clone()));
        // LTXV requires length = 8*k + 1 (57 frames @ 24fps ≈ 2.4s, 89 frames ≈ 3.7s)
        let length: i64 = if duration_secs >= 4 { 89 } else { 57 };

        let _ = app.emit(
            "image-progress",
            ImageProgressPayload {
                book_id: book_id.to_string(),
                message_id: message_id.map(|s| s.to_string()),
                status: "generating".to_string(),
                detail: "빠른 모션(LTX-Video 2B)으로 움직이는 이미지를 만들고 있어요...".to_string(),
            },
        );

        json!({
            "1": {
                "class_type": "CheckpointLoaderSimple",
                "inputs": {
                    "ckpt_name": ckpt_name
                }
            },
            "2": {
                "class_type": "CLIPLoader",
                "inputs": {
                    "clip_name": clip_name,
                    "type": "ltxv"
                }
            },
            "3": {
                "class_type": "LoadImage",
                "inputs": {
                    "image": uploaded_name
                }
            },
            "4": {
                "class_type": "CLIPTextEncode",
                "inputs": {
                    "text": clean_prompt,
                    "clip": ["2", 0]
                }
            },
            "5": {
                "class_type": "CLIPTextEncode",
                "inputs": {
                    "text": "low quality, worst quality, deformed, distorted, disfigured, motion smear, motion artifacts, fused fingers, bad anatomy, ugly, watermark, text",
                    "clip": ["2", 0]
                }
            },
            "6": {
                "class_type": "LTXVImgToVideo",
                "inputs": {
                    "positive": ["4", 0],
                    "negative": ["5", 0],
                    "vae": ["1", 2],
                    "image": ["3", 0],
                    "width": width,
                    "height": height,
                    "length": length,
                    "batch_size": 1,
                    "strength": 0.9
                }
            },
            "7": {
                "class_type": "LTXVConditioning",
                "inputs": {
                    "positive": ["6", 0],
                    "negative": ["6", 1],
                    "frame_rate": 24.0
                }
            },
            "8": {
                "class_type": "LTXVScheduler",
                "inputs": {
                    "steps": 8,
                    "max_shift": 2.05,
                    "base_shift": 0.95,
                    "stretch": true,
                    "terminal": 0.1,
                    "latent": ["6", 2]
                }
            },
            "9": {
                "class_type": "KSamplerSelect",
                "inputs": {
                    "sampler_name": "euler"
                }
            },
            "10": {
                "class_type": "SamplerCustom",
                "inputs": {
                    "model": ["1", 0],
                    "add_noise": true,
                    "noise_seed": seed,
                    "cfg": 1.0,
                    "positive": ["7", 0],
                    "negative": ["7", 1],
                    "sampler": ["9", 0],
                    "sigmas": ["8", 0],
                    "latent_image": ["6", 2]
                }
            },
            "11": {
                "class_type": "VAEDecode",
                "inputs": {
                    "samples": ["10", 0],
                    "vae": ["1", 2]
                }
            },
            "12": {
                "class_type": "SaveAnimatedWEBP",
                "inputs": {
                    "images": ["11", 0],
                    "filename_prefix": "StoryChat_Motion",
                    "fps": 24.0,
                    "lossless": false,
                    "quality": 86,
                    "method": "default"
                }
            }
        })
    };

    let client_id = Uuid::new_v4().to_string();
    let queue_resp = client
        .post(format!("{base}/prompt"))
        .json(&json!({
            "prompt": workflow,
            "client_id": client_id
        }))
        .send()
        .await
        .map_err(|_| "로컬 화풍 도우미에 모션 생성을 요청하지 못했어요.".to_string())?;

    if !queue_resp.status().is_success() {
        let err_body = queue_resp.text().await.unwrap_or_default();
        return Err(format!(
            "모션 생성 요청을 처리하지 못했어요. ({})",
            err_body.chars().take(160).collect::<String>()
        ));
    }

    let queue_json: Value = queue_resp
        .json()
        .await
        .map_err(|_| "모션 생성 응답을 확인하지 못했어요.".to_string())?;
    let prompt_id = queue_json
        .get("prompt_id")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "모션 생성을 시작하지 못했어요.".to_string())?
        .to_string();

    // Poll up to 12 minutes for video rendering
    clear_cancel_flag();
    let mut out_meta: Option<(String, String, String)> = None;
    for _ in 0..900 {
        if is_cancel_requested() {
            abort_and_free_comfyui(client, &base, Some(&prompt_id), true).await;
            return Err("모션 생성을 중지하고 GPU·메모리를 비웠어요.".to_string());
        }
        tokio::time::sleep(Duration::from_millis(800)).await;
        if is_cancel_requested() {
            abort_and_free_comfyui(client, &base, Some(&prompt_id), true).await;
            return Err("모션 생성을 중지하고 GPU·메모리를 비웠어요.".to_string());
        }
        let Ok(resp) = client.get(format!("{base}/history/{prompt_id}")).send().await else {
            continue;
        };
        let Ok(hist) = resp.json::<Value>().await else {
            continue;
        };
        let Some(entry) = hist.get(&prompt_id) else {
            continue;
        };

        if let Some(status_str) = entry.pointer("/status/status_str").and_then(|v| v.as_str()) {
            if status_str == "error" {
                let err_detail = entry
                    .pointer("/status/messages")
                    .and_then(|v| v.as_array())
                    .and_then(|msgs| {
                        msgs.iter().find_map(|m| {
                            let arr = m.as_array()?;
                            if arr.first()?.as_str()? == "execution_error" {
                                arr.get(1)?
                                    .get("exception_message")?
                                    .as_str()
                                    .map(|s| s.to_string())
                            } else {
                                None
                            }
                        })
                    })
                    .unwrap_or_default();
                abort_and_free_comfyui(client, &base, Some(&prompt_id), true).await;
                let lower = err_detail.to_lowercase();
                if lower.contains("out of memory") || lower.contains("cuda") {
                    return Err("그래픽 메모리가 부족해 모션을 완성하지 못했어요. GPU·메모리를 비웠으니 '짧게' 길이 또는 '빠른 모션(LTX-Video 2B)'으로 다시 시도해 주세요.".to_string());
                }
                return Err(format!(
                    "움직이는 이미지를 만드는 중 문제가 생겨 작업을 중지하고 메모리를 정리했어요. {}",
                    err_detail.chars().take(120).collect::<String>()
                ));
            }
        }

        if let Some(outputs) = entry.get("outputs").and_then(|v| v.as_object()) {
            for (_node_id, node_out) in outputs {
                if let Some(imgs) = node_out.get("images").and_then(|v| v.as_array()) {
                    if let Some(first) = imgs.first() {
                        let fname = first
                            .get("filename")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        let sub = first
                            .get("subfolder")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        let img_type = first
                            .get("type")
                            .and_then(|v| v.as_str())
                            .unwrap_or("output")
                            .to_string();
                        if !fname.is_empty() {
                            out_meta = Some((fname, sub, img_type));
                            break;
                        }
                    }
                }
            }
        }

        if out_meta.is_some() {
            break;
        }
    }

    let Some((filename, subfolder, img_type)) = out_meta else {
        abort_and_free_comfyui(client, &base, Some(&prompt_id), true).await;
        return Err("모션 생성 시간이 오래 걸려 강제 중단하고 GPU·메모리를 비웠어요. 다시 시도해 주세요.".to_string());
    };

    let view_resp = client
        .get(format!("{base}/view"))
        .query(&[
            ("filename", filename.as_str()),
            ("subfolder", subfolder.as_str()),
            ("type", img_type.as_str()),
        ])
        .send()
        .await
        .map_err(|_| "완성된 움직이는 이미지를 불러오지 못했어요.".to_string())?;

    if !view_resp.status().is_success() {
        return Err("완성된 움직이는 이미지를 내려받지 못했어요.".to_string());
    }

    let bytes = view_resp
        .bytes()
        .await
        .map_err(|_| "움직이는 이미지 파일을 읽지 못했어요.".to_string())?;

    fs::create_dir_all(dest_dir)
        .map_err(|_| "저장 폴더를 준비하지 못했어요.".to_string())?;
    let ext = Path::new(&filename)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("webp")
        .to_lowercase();
    let new_id = Uuid::new_v4().to_string();
    let dest_path = dest_dir.join(format!("{new_id}.{ext}"));

    fs::write(&dest_path, &bytes)
        .map_err(|_| "움직이는 이미지를 보관함에 저장하지 못했어요.".to_string())?;

    // Clean up ComfyUI's temporary animated output & history entry once saved in StoryChat
    cleanup_comfyui_temp_file(&img_type, &subfolder, &filename);
    delete_comfyui_history_entry(&client, &base, &prompt_id).await;

    let _ = app.emit(
        "image-progress",
        ImageProgressPayload {
            book_id: book_id.to_string(),
            message_id: message_id.map(|s| s.to_string()),
            status: "done".to_string(),
            detail: "움직이는 이미지가 완성되었어요!".to_string(),
        },
    );

    Ok((new_id, dest_path, width, height))
}


#[cfg(test)]
mod detail_tests {
    use super::*;

    #[test]
    fn comfyui_temp_file_cleanup_removes_safe_targets_and_blocks_traversal() {
        let root = std::env::temp_dir().join(format!("storychat_cleanup_test_{}", Uuid::new_v4()));
        let out_dir = root.join("output").join("sub");
        let in_dir = root.join("input");
        let outside = root.join("keep.png");
        fs::create_dir_all(&out_dir).unwrap();
        fs::create_dir_all(&in_dir).unwrap();

        let out_file = out_dir.join("StoryChat_00001_.png");
        let in_file = in_dir.join("storychat_i2v_abc.png");
        fs::write(&out_file, b"png").unwrap();
        fs::write(&in_file, b"png").unwrap();
        fs::write(&outside, b"keep").unwrap();

        let roots = vec![root.clone()];
        assert!(cleanup_comfyui_temp_file_in_roots(&roots, "output", "sub", "StoryChat_00001_.png"));
        assert!(!out_file.exists());

        assert!(cleanup_comfyui_temp_file_in_roots(&roots, "input", "", "storychat_i2v_abc.png"));
        assert!(!in_file.exists());

        // Path traversal must be rejected and outside file untouched
        assert!(!cleanup_comfyui_temp_file_in_roots(&roots, "output", "..", "keep.png"));
        assert!(!cleanup_comfyui_temp_file_in_roots(&roots, "output", "", "../keep.png"));
        assert!(outside.exists());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn sdxl_refiner_continues_at_switch_without_restarting_noise() {
        let mut workflow = json!({
            "3": {"inputs": {
                "seed": 1485445455_u64, "steps": 45, "cfg": 6.5, "denoise": 1.0,
                "sampler_name": "dpmpp_2m", "scheduler": "karras", "model": ["10", 0],
                "positive": ["6", 0], "negative": ["7", 0], "latent_image": ["5", 0]
            }},
            "5": {"inputs": {"width": 768, "height": 1344}},
            "6": {"inputs": {"text": "watercolor"}},
            "7": {"inputs": {"text": "watermark"}},
            "8": {"inputs": {"vae": ["4", 2], "samples": ["3", 0]}}
        });
        add_sdxl_refiner(&mut workflow, "sd_xl_refiner_1.0.safetensors", 0.8);
        let base = &workflow["3"]["inputs"];
        let refiner = &workflow["14"]["inputs"];
        assert_eq!(base["noise_seed"], 1485445455_u64);
        assert_eq!(base["model"], json!(["10", 0]));
        assert_eq!(base["end_at_step"], 36);
        assert_eq!(base["return_with_leftover_noise"], "enable");
        assert_eq!(refiner["start_at_step"], 36);
        assert_eq!(refiner["end_at_step"], 45);
        assert_eq!(refiner["add_noise"], "disable");
        assert_eq!(refiner["latent_image"], json!(["3", 0]));
        assert_eq!(workflow["12"]["inputs"]["height"], 1344);
        assert_eq!(workflow["8"]["inputs"]["samples"], json!(["14", 0]));
    }

    #[test]
    fn repair_clips_to_canvas_and_rejects_invalid_selection() {
        let mut region = DetailRepair {
            image_id: "sample".into(),
            x: 1.,
            y: 0.,
            size: 0.25,
            target: "joint".into(),
        };
        let mut wf = json!({});
        apply_repair(&mut wf, &region, "test.png", 896, 640).unwrap();
        assert_eq!(wf["22"]["inputs"]["x"], 736);
        assert_eq!(wf["22"]["inputs"]["y"], 0);
        assert_eq!(wf["9"]["inputs"]["images"], json!(["22", 0]));
        region.size = 1.1;
        assert!(apply_repair(&mut wf, &region, "test.png", 896, 640).is_err());
    }

    #[tokio::test]
    #[ignore = "requires local ComfyUI and Hassaku SDXL"]
    async fn live_scene_and_repair() {
        let root = std::env::temp_dir().join(format!("storychat_render_{}", Uuid::new_v4()));
        let db = crate::Database::init(root.clone()).unwrap();
        let mut settings = db.get_settings().unwrap();
        settings.comfyui_url = "http://127.0.0.1:8188".into();
        settings.comfyui_checkpoint = "hassakuSDXLV0_4b.safetensors".into();
        settings.comfyui_steps = 16;
        settings.comfyui_cfg = 6.5;
        let book=db.create_book(serde_json::from_value(json!({
            "title":"등대지기","genre":"미스터리","concept":"등대의 편지","artStyle":"watercolor illustration"
        })).unwrap()).unwrap();
        let dir = db.book_images_dir(&book.id).unwrap();
        let prompt="one adult lighthouse keeper in a navy coat and cap, close up portrait centered, smiling face, raising one hand in greeting, distant lighthouse, sunrise, blue ocean";
        let timer = std::time::Instant::now();
        let studio_sampling = StudioSampling {
            seed: Some("1485445455".into()),
            sampler: Some("euler".into()),
            scheduler: Some("normal".into()),
            ..StudioSampling::default()
        };
        let (id, original) = generate_image_via_comfyui_with_options(
            None,
            &settings,
            &book,
            None,
            prompt,
            &dir,
            Some(42),
            Some((896, 640)),
            None,
            None,
            Some(&studio_sampling),
        )
        .await
        .unwrap();
        println!(
            "scene_ms={} original={}",
            timer.elapsed().as_millis(),
            original.display()
        );
        let region = DetailRepair {
            image_id: id,
            x: 0.5,
            y: 0.4,
            size: 0.4,
            target: "face".into(),
        };
        let timer = std::time::Instant::now();
        let (_, output) = generate_image_via_comfyui_with_options(
            None,
            &settings,
            &book,
            None,
            prompt,
            &dir,
            Some(44),
            None,
            None,
            Some((&original, &region)),
            None,
        )
        .await
        .unwrap();
        let before = image::open(original).unwrap().to_rgb8();
        let after = image::open(&output).unwrap().to_rgb8();
        assert_eq!(before.dimensions(), (896, 640));
        assert_eq!(before.dimensions(), after.dimensions());
        let mut inside = 0;
        let mut outside = 0;
        for (x, y, p) in before.enumerate_pixels() {
            if p != after.get_pixel(x, y) {
                if (320..576).contains(&x) && (128..384).contains(&y) {
                    inside += 1
                } else {
                    outside += 1
                }
            }
        }
        println!(
            "repair_ms={} changed_inside={inside} changed_outside={outside} output={}",
            timer.elapsed().as_millis(),
            output.display()
        );
        assert!(inside > 0);
        assert_eq!(outside, 0);
        let hand = DetailRepair {
            target: "hand".into(),
            x: 0.12,
            y: 0.75,
            size: 0.4,
            ..region
        };
        let (_, output) = generate_image_via_comfyui_with_options(
            None,
            &settings,
            &book,
            None,
            prompt,
            &dir,
            Some(45),
            None,
            None,
            Some((&output, &hand)),
            None,
        )
        .await
        .unwrap();
        let fixed = image::open(&output).unwrap().to_rgb8();
        assert_eq!(fixed.dimensions(), after.dimensions());
        let count = fixed
            .enumerate_pixels()
            .filter(|(x, y, p)| {
                let changed = after.get_pixel(*x, *y) != *p;
                if changed {
                    assert!(*x < 256 && (352..608).contains(y));
                }
                changed
            })
            .count();
        assert!(count > 0);
        println!("hand_pixels={count} output={}", output.display());
    }
}
