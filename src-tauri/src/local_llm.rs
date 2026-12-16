use crate::models::{
    EmbeddedPromptEngineStatus, EngineInstallProgressPayload, ModelDownloadProgressPayload,
};
use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tokio::process::Command;
use tokio::sync::Mutex as AsyncMutex;

pub const EMBEDDED_LLM_PORT: u16 = 11488;
pub const DEFAULT_LOCAL_CHAT_MODEL_FILE: &str = "gemma-2-9b-it-abliterated-Q4_K_M.gguf";

// Vulkan-enabled llama-server works on NVIDIA (RTX 4050), AMD, Intel GPUs AND falls back to CPU with -ngl 0!
const LLAMA_VULKAN_ZIP_URL: &str =
    "https://github.com/ggml-org/llama.cpp/releases/download/b13358/llama-b13358-bin-win-vulkan-x64.zip";
const DEFAULT_CHAT_GGUF_URL: &str =
    "https://huggingface.co/bartowski/gemma-2-9b-it-abliterated-GGUF/resolve/main/gemma-2-9b-it-abliterated-Q4_K_M.gguf";

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

static START_LOCK: OnceLock<AsyncMutex<()>> = OnceLock::new();
static CHILD_PID: OnceLock<Mutex<Option<u32>>> = OnceLock::new();
static ACTIVE_MODEL: OnceLock<Mutex<String>> = OnceLock::new();
static ACTIVE_GPU_LAYERS: OnceLock<Mutex<i32>> = OnceLock::new();

fn start_lock() -> &'static AsyncMutex<()> {
    START_LOCK.get_or_init(|| AsyncMutex::new(()))
}

fn child_pid_slot() -> &'static Mutex<Option<u32>> {
    CHILD_PID.get_or_init(|| Mutex::new(None))
}

fn active_model_slot() -> &'static Mutex<String> {
    ACTIVE_MODEL.get_or_init(|| Mutex::new(String::new()))
}

fn active_gpu_slot() -> &'static Mutex<i32> {
    ACTIVE_GPU_LAYERS.get_or_init(|| Mutex::new(0))
}

pub fn embedded_llm_base_url() -> String {
    format!("http://127.0.0.1:{EMBEDDED_LLM_PORT}/v1")
}

pub fn engine_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("engines").join("llama")
}

pub fn models_dir(data_dir: &Path, custom_dir: Option<&str>) -> PathBuf {
    if let Some(raw) = custom_dir.map(|s| s.trim()).filter(|s| !s.is_empty()) {
        PathBuf::from(raw)
    } else {
        engine_dir(data_dir)
    }
}

pub fn server_binary_path(data_dir: &Path) -> PathBuf {
    let dir = engine_dir(data_dir);
    let direct = dir.join("llama-server.exe");
    if direct.exists() {
        return direct;
    }
    if let Ok(entries) = fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let p = entry.path().join("llama-server.exe");
            if p.exists() {
                return p;
            }
        }
    }
    direct
}

pub fn has_vulkan_runtime(data_dir: &Path) -> bool {
    let bin = server_binary_path(data_dir);
    if !bin.exists() {
        return false;
    }
    if let Some(parent) = bin.parent() {
        if parent.join("ggml-vulkan.dll").exists() {
            return true;
        }
    }
    false
}

pub fn list_installed_gguf_models(data_dir: &Path, custom_dir: Option<&str>) -> Vec<String> {
    let primary = models_dir(data_dir, custom_dir);
    let fallback = engine_dir(data_dir);
    let mut dirs = vec![primary.clone()];
    if fallback != primary {
        dirs.push(fallback);
    }

    let mut found: Vec<(u64, String)> = Vec::new();
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();

    for dir in dirs {
        if let Ok(entries) = fs::read_dir(&dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.is_file() {
                    if let Some(ext) = p.extension().and_then(|e| e.to_str()) {
                        if ext.eq_ignore_ascii_case("gguf") {
                            let size = fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
                            if size > 200_000_000 {
                                if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
                                    if seen.insert(name.to_lowercase()) {
                                        found.push((size, name.to_string()));
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    // Larger chat models first (e.g. 30B/12B/9B before 7B)
    found.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    found.into_iter().map(|(_, name)| name).collect()
}

pub fn resolve_model_file(
    data_dir: &Path,
    custom_dir: Option<&str>,
    preferred: Option<&str>,
) -> Option<String> {
    let installed = list_installed_gguf_models(data_dir, custom_dir);
    if installed.is_empty() {
        return None;
    }
    if let Some(pref) = preferred.map(|s| s.trim()).filter(|s| !s.is_empty()) {
        if let Some(exact) = installed.iter().find(|m| m.eq_ignore_ascii_case(pref)) {
            return Some(exact.clone());
        }
    }
    // Always pick the largest installed model
    installed.into_iter().next()
}

pub fn friendly_model_label(file_name: &str) -> String {
    let lower = file_name.to_lowercase();
    if lower.contains("qwen3-30b") {
        "Qwen3 30B-A3B 무검열 (MoE)".to_string()
    } else if lower.contains("gemma-3-12b") {
        "Gemma 3 12B 무검열".to_string()
    } else if lower.contains("qwen3-14b") {
        "Qwen3 14B 무검열".to_string()
    } else if lower.contains("gemma-2-9b") && lower.contains("abliterated") {
        "Gemma 2 9B 무검열".to_string()
    } else if lower.contains("exaone-3.5-7.8b") {
        "LG EXAONE 3.5 7.8B".to_string()
    } else if lower.contains("qwen3-8b") {
        "Qwen3 8B".to_string()
    } else if lower.contains("mistral-nemo") {
        "Mistral Nemo 12B".to_string()
    } else {
        file_name.trim_end_matches(".gguf").to_string()
    }
}

pub fn model_file_path_for(data_dir: &Path, custom_dir: Option<&str>, file_name: &str) -> PathBuf {
    let primary = models_dir(data_dir, custom_dir).join(file_name);
    if primary.exists() {
        return primary;
    }
    let fallback = engine_dir(data_dir).join(file_name);
    if fallback.exists() {
        return fallback;
    }
    primary
}

pub async fn probe_embedded_alive() -> bool {
    let Ok(client) = reqwest::Client::builder()
        .timeout(Duration::from_secs(2))
        .build()
    else {
        return false;
    };
    let url = format!("http://127.0.0.1:{EMBEDDED_LLM_PORT}/health");
    match client.get(&url).send().await {
        Ok(resp) => resp.status().is_success(),
        Err(_) => false,
    }
}

pub async fn get_status(data_dir: &Path, custom_dir: Option<&str>) -> EmbeddedPromptEngineStatus {
    let bin_ready = server_binary_path(data_dir).exists();
    let gpu_supported = has_vulkan_runtime(data_dir);
    let installed_models = list_installed_gguf_models(data_dir, custom_dir);
    let installed = bin_ready && !installed_models.is_empty();
    let running = if installed {
        probe_embedded_alive().await
    } else {
        false
    };

    let active_file = active_model_slot()
        .lock()
        .ok()
        .map(|s| s.clone())
        .filter(|s| !s.is_empty())
        .or_else(|| installed_models.first().cloned())
        .unwrap_or_default();

    let active_ngl = active_gpu_slot().lock().ok().map(|v| *v).unwrap_or(0);
    let active_label = if active_file.is_empty() {
        "미설치".to_string()
    } else {
        friendly_model_label(&active_file)
    };

    let message = if running {
        let mode_label = if active_ngl > 0 {
            "GPU 가속"
        } else {
            "CPU 모드"
        };
        format!("내장 로컬 엔진 실행 중 ({active_label} · {mode_label})")
    } else if installed {
        format!(
            "준비 완료 · 설치된 모델 {}개 ({active_label})",
            installed_models.len()
        )
    } else {
        "외부 프로그램 없이 앱 안에서 바로 쓰는 내장 로컬 모델 엔진".to_string()
    };

    EmbeddedPromptEngineStatus {
        installed,
        running,
        gpu_supported,
        active_model_file: active_file,
        model_name: active_label,
        installed_models,
        install_dir: models_dir(data_dir, custom_dir).to_string_lossy().to_string(),
        message,
    }
}

/// Release GPU VRAM before ComfyUI starts drawing an image/video so 6GB VRAM laptops never OOM.
pub fn yield_gpu_for_comfyui() {
    let ngl = active_gpu_slot().lock().ok().map(|v| *v).unwrap_or(0);
    if ngl > 0 {
        shutdown_embedded_llm();
    }
}

pub async fn ensure_running(data_dir: &Path, custom_dir: Option<&str>) -> Result<String, String> {
    let model = resolve_model_file(data_dir, custom_dir, None).ok_or_else(|| {
        "설치된 내장 로컬 모델이 아직 없어요. 환경 설정에서 8B~12B 모델을 설치해 주세요."
            .to_string()
    })?;
    // For prompt-helper tasks alongside ComfyUI, run CPU mode (0 VRAM) so image generation never conflicts!
    ensure_running_model(data_dir, custom_dir, &model, false).await
}

pub async fn ensure_running_chat(
    data_dir: &Path,
    custom_dir: Option<&str>,
    preferred_model: Option<&str>,
    use_gpu: bool,
) -> Result<(String, String), String> {
    let model = resolve_model_file(data_dir, custom_dir, preferred_model).ok_or_else(|| {
        "설치된 내장 로컬 모델이 없어요. 환경 설정에서 로컬 대화 모델을 먼저 설치해 주세요."
            .to_string()
    })?;
    let url = ensure_running_model(data_dir, custom_dir, &model, use_gpu).await?;
    Ok((url, model))
}

pub fn delete_gguf_model(
    data_dir: &Path,
    custom_dir: Option<&str>,
    file_name: &str,
) -> Result<(), String> {
    let clean = Path::new(file_name)
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| "올바르지 않은 파일 이름이에요.".to_string())?;
    let path = model_file_path_for(data_dir, custom_dir, clean);
    let active = active_model_slot().lock().ok().map(|s| s.clone()).unwrap_or_default();
    if active.eq_ignore_ascii_case(clean) {
        shutdown_embedded_llm();
    }
    if path.exists() {
        fs::remove_file(&path).map_err(|_| "모델 파일을 삭제하지 못했어요. 잠시 후 다시 시도해 주세요.".to_string())?;
    }
    Ok(())
}

pub async fn ensure_running_model(
    data_dir: &Path,
    custom_dir: Option<&str>,
    model_file: &str,
    use_gpu: bool,
) -> Result<String, String> {
    let model_path_probe = model_file_path_for(data_dir, custom_dir, model_file);
    let model_size_bytes = fs::metadata(&model_path_probe).map(|m| m.len()).unwrap_or(0);
    // Smart VRAM-safe layer budget for 6GB–8GB laptop GPUs (auto-falls back lower if needed):
    // - >11GB (e.g. Qwen3-30B-A3B MoE 13.7GB): offload 12 layers to GPU + MoE experts in 32GB RAM
    // - 6.2~11GB (e.g. Gemma 3 12B / Qwen3 14B): offload 18 layers to GPU + rest in RAM
    // - <=6.2GB (e.g. 7B~9B): offload 28 layers to GPU
    let desired_ngl: i32 = if !use_gpu || !has_vulkan_runtime(data_dir) {
        0
    } else if model_size_bytes > 11_000_000_000 {
        12
    } else if model_size_bytes > 6_200_000_000 {
        18
    } else {
        28
    };

    let already_matching = {
        let cur_m = active_model_slot().lock().ok().map(|s| s.clone()).unwrap_or_default();
        let cur_g = active_gpu_slot().lock().ok().map(|v| *v).unwrap_or(-1);
        cur_m.eq_ignore_ascii_case(model_file) && cur_g == desired_ngl
    };

    if already_matching && probe_embedded_alive().await {
        return Ok(embedded_llm_base_url());
    }

    let _guard = start_lock().lock().await;

    let already_matching_2 = {
        let cur_m = active_model_slot().lock().ok().map(|s| s.clone()).unwrap_or_default();
        let cur_g = active_gpu_slot().lock().ok().map(|v| *v).unwrap_or(-1);
        cur_m.eq_ignore_ascii_case(model_file) && cur_g == desired_ngl
    };
    if already_matching_2 && probe_embedded_alive().await {
        return Ok(embedded_llm_base_url());
    }

    // Switching model or GPU mode: cleanly shut down previous llama-server instance
    if probe_embedded_alive().await {
        shutdown_embedded_llm();
        for _ in 0..15 {
            tokio::time::sleep(Duration::from_millis(200)).await;
            if !probe_embedded_alive().await {
                break;
            }
        }
    }

    let bin = server_binary_path(data_dir);
    let model_path = model_file_path_for(data_dir, custom_dir, model_file);
    if !bin.exists() || !model_path.exists() {
        return Err(
            "선택한 내장 로컬 모델이 아직 설치되지 않았어요. 환경 설정에서 설치해 주세요."
                .to_string(),
        );
    }

    let threads = std::thread::available_parallelism()
        .map(|n| (n.get() / 2).clamp(4, 10))
        .unwrap_or(6);

    // All modern 7B~30B-MoE local chat models support 32K–128K context.
    // Using 8192 context with Flash Attention + q8_0 KV cache keeps VRAM low while fitting long Korean stories!
    let ctx_size = "8192";

    let spawn_with_ngl = |ngl: i32| -> Result<tokio::process::Child, String> {
        let mut cmd = Command::new(&bin);
        if let Some(parent) = bin.parent() {
            cmd.current_dir(parent);
        }
        cmd.args([
            "-m",
            &model_path.to_string_lossy(),
            "--host",
            "127.0.0.1",
            "--port",
            &EMBEDDED_LLM_PORT.to_string(),
            "-c",
            ctx_size,
            "-fa",
            "on",
            "-ctk",
            "q8_0",
            "-ctv",
            "q8_0",
            "-ngl",
            &ngl.to_string(),
            "-t",
            &threads.to_string(),
            "--no-webui",
            "--no-jinja",
            "--skip-chat-parsing",
        ])
        .stdout(Stdio::null())
        .stderr(Stdio::null());

        #[cfg(target_os = "windows")]
        {
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        cmd.spawn()
            .map_err(|_| "내장 로컬 엔진을 실행하지 못했어요.".to_string())
    };

    let mut actual_ngl = desired_ngl;
    let mut child = spawn_with_ngl(actual_ngl)?;

    if let Some(pid) = child.id() {
        if let Ok(mut slot) = child_pid_slot().lock() {
            *slot = Some(pid);
        }
    }

    // Wait up to 45 seconds for 8B~9B model load
    let mut started = false;
    for _ in 0..90 {
        tokio::time::sleep(Duration::from_millis(500)).await;
        if probe_embedded_alive().await {
            started = true;
            break;
        }
        if let Ok(Some(_)) = child.try_wait() {
            break;
        }
    }

    // If GPU offload exited early (e.g. VRAM busy), automatically fall back to lighter offload or pure CPU!
    if !started && actual_ngl > 0 {
        for fallback_ngl in [8, 0] {
            if fallback_ngl >= actual_ngl {
                continue;
            }
            shutdown_embedded_llm();
            tokio::time::sleep(Duration::from_millis(300)).await;
            actual_ngl = fallback_ngl;
            if let Ok(mut retry_child) = spawn_with_ngl(actual_ngl) {
                if let Some(pid) = retry_child.id() {
                    if let Ok(mut slot) = child_pid_slot().lock() {
                        *slot = Some(pid);
                    }
                }
                for _ in 0..90 {
                    tokio::time::sleep(Duration::from_millis(500)).await;
                    if probe_embedded_alive().await {
                        started = true;
                        break;
                    }
                    if let Ok(Some(_)) = retry_child.try_wait() {
                        break;
                    }
                }
            }
            if started {
                break;
            }
        }
    }

    if started {
        if let Ok(mut m) = active_model_slot().lock() {
            *m = model_file.to_string();
        }
        if let Ok(mut g) = active_gpu_slot().lock() {
            *g = actual_ngl;
        }
        return Ok(embedded_llm_base_url());
    }

    Err("내장 로컬 모델 로딩에 시간이 오래 걸리고 있어요. 잠시 후 다시 시도해 주세요.".to_string())
}

pub fn shutdown_embedded_llm() {
    let pid_opt = child_pid_slot().lock().ok().and_then(|mut s| s.take());
    if let Ok(mut m) = active_model_slot().lock() {
        m.clear();
    }
    if let Ok(mut g) = active_gpu_slot().lock() {
        *g = 0;
    }
    if let Some(pid) = pid_opt {
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            let _ = std::process::Command::new("taskkill")
                .args(["/PID", &pid.to_string(), "/T", "/F"])
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .creation_flags(CREATE_NO_WINDOW)
                .status();
        }
    }
}

async fn download_file_with_progress(
    app: &AppHandle,
    step: &str,
    label: &str,
    url: &str,
    dest: &Path,
) -> Result<(), String> {
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).map_err(|_| "설치 폴더를 만들지 못했어요.".to_string())?;
    }

    let emit = |detail: String| {
        let _ = app.emit(
            "embedded-llm-progress",
            EngineInstallProgressPayload {
                status: "installing".to_string(),
                step: step.to_string(),
                detail,
            },
        );
    };

    emit(format!("{label} 내려받는 중이에요..."));

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(3600))
        .user_agent("StoryChat/0.3")
        .build()
        .map_err(|_| "다운로드를 준비하지 못했어요.".to_string())?;

    let mut resp = client
        .get(url)
        .send()
        .await
        .map_err(|_| format!("{label} 다운로드에 실패했어요. 인터넷 연결을 확인해 주세요."))?;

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
            .map_err(|_| "파일 저장 중 디스크 공간 부족 등의 문제가 생겼어요.".to_string())?;
        downloaded += chunk.len() as u64;
        if total > 0 {
            let pct = ((downloaded * 100) / total).min(100) as u8;
            if pct >= last_pct.saturating_add(2) || pct == 100 {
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
    fs::rename(&tmp, dest).map_err(|_| "다운로드 파일 정리에 실패했어요.".to_string())?;
    Ok(())
}

/// Ensures Vulkan-capable llama-server.exe is installed (automatically upgrades legacy CPU-only installs).
pub async fn ensure_vulkan_engine_installed(
    app: &AppHandle,
    data_dir: &Path,
) -> Result<(), String> {
    let dir = engine_dir(data_dir);
    fs::create_dir_all(&dir).map_err(|_| "내장 엔진 폴더를 만들지 못했어요.".to_string())?;

    if server_binary_path(data_dir).exists() && has_vulkan_runtime(data_dir) {
        return Ok(());
    }

    // Stop any running CPU llama-server before overwriting binaries with Vulkan build
    if probe_embedded_alive().await {
        shutdown_embedded_llm();
        tokio::time::sleep(Duration::from_millis(500)).await;
    }

    let zip_path = dir.join("llama-vulkan-bin.zip");
    download_file_with_progress(
        app,
        "엔진",
        "GPU 가속 로컬 실행 엔진(29MB)",
        LLAMA_VULKAN_ZIP_URL,
        &zip_path,
    )
    .await?;

    let _ = app.emit(
        "embedded-llm-progress",
        EngineInstallProgressPayload {
            status: "installing".to_string(),
            step: "엔진".to_string(),
            detail: "로컬 실행 엔진 압축을 푸는 중이에요...".to_string(),
        },
    );

    let mut tar_cmd = Command::new("tar");
    tar_cmd
        .args(["-xf", &zip_path.to_string_lossy(), "-C", &dir.to_string_lossy()])
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(target_os = "windows")]
    {
        tar_cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let extracted = tar_cmd
        .status()
        .await
        .map(|s| s.success())
        .unwrap_or(false);
    let _ = fs::remove_file(&zip_path);
    if !extracted || !server_binary_path(data_dir).exists() {
        return Err("로컬 실행 엔진 압축 해제에 실패했어요.".to_string());
    }
    Ok(())
}

pub async fn install_embedded_prompt_engine(
    app: &AppHandle,
    data_dir: &Path,
    custom_dir: Option<&str>,
) -> Result<EmbeddedPromptEngineStatus, String> {
    ensure_vulkan_engine_installed(app, data_dir).await?;

    let target_dir = models_dir(data_dir, custom_dir);
    fs::create_dir_all(&target_dir)
        .map_err(|_| "모델 저장 폴더를 만들지 못했어요. 경로를 확인해 주세요.".to_string())?;
    let model_path = target_dir.join(DEFAULT_LOCAL_CHAT_MODEL_FILE);
    let model_ok = model_path.exists()
        && fs::metadata(&model_path)
            .map(|m| m.len() > 1_000_000_000)
            .unwrap_or(false);

    if !model_ok {
        download_file_with_progress(
            app,
            "2/2",
            "Gemma 2 9B 무검열 모델 (5.4GB)",
            DEFAULT_CHAT_GGUF_URL,
            &model_path,
        )
        .await?;
    }

    let _ = app.emit(
        "embedded-llm-progress",
        EngineInstallProgressPayload {
            status: "done".to_string(),
            step: "완료".to_string(),
            detail: "내장 로컬 엔진 준비가 완료되었어요!".to_string(),
        },
    );

    Ok(get_status(data_dir, custom_dir).await)
}

/// Download any curated or user-supplied GGUF chat model into models_dir(data_dir, custom_dir)
/// with live progress wired into the global DownloadDock via `model-download-progress`.
pub async fn download_gguf_model(
    app: &AppHandle,
    data_dir: &Path,
    custom_dir: Option<&str>,
    model_id: &str,
    download_url: &str,
    file_name: &str,
) -> Result<String, String> {
    let trimmed_url = download_url.trim();
    if !trimmed_url.starts_with("https://") && !trimmed_url.starts_with("http://") {
        return Err("올바른 GGUF 다운로드 주소(https://...)를 입력해 주세요.".to_string());
    }

    // Ensure Vulkan-enabled llama-server.exe is present first
    ensure_vulkan_engine_installed(app, data_dir).await?;

    let mut clean_name = file_name
        .trim()
        .replace(['\\', '/', ':', '*', '?', '"', '<', '>', '|'], "_");
    if clean_name.is_empty() {
        clean_name = trimmed_url
            .split('?')
            .next()
            .unwrap_or("")
            .rsplit('/')
            .next()
            .unwrap_or("custom-local-model.gguf")
            .replace(['\\', '/', ':', '*', '?', '"', '<', '>', '|'], "_");
    }
    if !clean_name.to_lowercase().ends_with(".gguf") {
        clean_name.push_str(".gguf");
    }

    let target_dir = models_dir(data_dir, custom_dir);
    fs::create_dir_all(&target_dir)
        .map_err(|_| "모델 저장 폴더를 만들지 못했어요. 경로를 확인해 주세요.".to_string())?;
    let dest = target_dir.join(&clean_name);
    let label = friendly_model_label(&clean_name);

    let emit_dl = |status: &str, downloaded: u64, total: u64, percent: u8, detail: String| {
        let _ = app.emit(
            "model-download-progress",
            ModelDownloadProgressPayload {
                model_id: model_id.to_string(),
                file_name: clean_name.clone(),
                status: status.to_string(),
                downloaded_bytes: downloaded,
                total_bytes: total,
                percent,
                detail,
            },
        );
    };

    emit_dl("downloading", 0, 0, 0, format!("{label} 다운로드를 시작해요..."));

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(7200))
        .user_agent("StoryChat/0.3")
        .build()
        .map_err(|_| "다운로드를 준비하지 못했어요.".to_string())?;

    let mut resp = client
        .get(trimmed_url)
        .send()
        .await
        .map_err(|_| format!("{label} 다운로드에 실패했어요. 인터넷 연결이나 링크를 확인해 주세요."))?;

    if !resp.status().is_success() {
        let code = resp.status().as_u16();
        let msg = format!("{label} 파일을 받지 못했어요 (HTTP {code}).");
        emit_dl("error", 0, 0, 0, msg.clone());
        return Err(msg);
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
            .map_err(|_| "디스크 공간 부족 등으로 저장하지 못했어요.".to_string())?;
        downloaded += chunk.len() as u64;
        if total > 0 {
            let pct = ((downloaded * 100) / total).min(100) as u8;
            if pct >= last_pct.saturating_add(1) || pct == 100 {
                last_pct = pct;
                let mb_done = downloaded as f64 / (1024.0 * 1024.0 * 1024.0);
                let mb_total = total as f64 / (1024.0 * 1024.0 * 1024.0);
                emit_dl(
                    "downloading",
                    downloaded,
                    total,
                    pct,
                    format!("{label} 내려받는 중... {mb_done:.2} / {mb_total:.2} GB ({pct}%)"),
                );
            }
        }
    }
    file.flush().ok();
    drop(file);
    if dest.exists() {
        let _ = fs::remove_file(&dest);
    }
    fs::rename(&tmp, &dest).map_err(|_| "다운로드 파일 정리에 실패했어요.".to_string())?;

    emit_dl("done", downloaded, total, 100, format!("{label} 설치 완료!"));
    Ok(clean_name)
}
