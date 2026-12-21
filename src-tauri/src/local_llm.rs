use crate::models::{
    EmbeddedPromptEngineStatus, EngineInstallProgressPayload, HardwareProfile,
    ModelDownloadProgressPayload,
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
pub const DEFAULT_LOCAL_CHAT_MODEL_FILE: &str = "EXAONE-3.5-7.8B-Instruct-Q4_K_M.gguf";

// Vulkan-enabled llama-server works on NVIDIA (RTX 4050), AMD, Intel GPUs AND falls back to CPU with -ngl 0!
const LLAMA_VULKAN_ZIP_URL: &str =
    "https://github.com/ggml-org/llama.cpp/releases/download/b13358/llama-b13358-bin-win-vulkan-x64.zip";
const DEFAULT_CHAT_GGUF_URL: &str =
    "https://huggingface.co/LGAI-EXAONE/EXAONE-3.5-7.8B-Instruct-GGUF/resolve/main/EXAONE-3.5-7.8B-Instruct-Q4_K_M.gguf";

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

// A chat waiter keeps the priority gate until it acquires the device.
// Background jobs requeue behind it after the current inference finishes.
static CHAT_GATE: AsyncMutex<()> = AsyncMutex::const_new(());
static INFERENCE_LOCK: OnceLock<AsyncMutex<()>> = OnceLock::new();
static BEST_VULKAN_DEVICE: OnceLock<Option<String>> = OnceLock::new();
static HARDWARE_PROFILE: OnceLock<HardwareProfile> = OnceLock::new();
static CHILD_PID: OnceLock<Mutex<Option<u32>>> = OnceLock::new();
static ACTIVE_MODEL: OnceLock<Mutex<String>> = OnceLock::new();
static ACTIVE_GPU_LAYERS: OnceLock<Mutex<i32>> = OnceLock::new();
static ACTIVE_PRESET: OnceLock<Mutex<String>> = OnceLock::new();
static ENGINE_LOGS: OnceLock<Mutex<std::collections::VecDeque<String>>> = OnceLock::new();

pub fn push_engine_log(source: &str, message: impl AsRef<str>) {
    let slot = ENGINE_LOGS.get_or_init(|| Mutex::new(std::collections::VecDeque::with_capacity(128)));
    if let Ok(mut buf) = slot.lock() {
        let ts = chrono::Local::now().format("%H:%M:%S");
        if buf.len() >= 120 {
            buf.pop_front();
        }
        buf.push_back(format!("[{ts}] [{source}] {}", message.as_ref().trim()));
    }
}

pub fn get_engine_logs() -> Vec<String> {
    let slot = ENGINE_LOGS.get_or_init(|| Mutex::new(std::collections::VecDeque::with_capacity(128)));
    slot.lock()
        .map(|buf| buf.iter().cloned().collect())
        .unwrap_or_default()
}

pub fn active_runtime_snapshot() -> (String, i32, String) {
    let model = active_model_slot()
        .lock()
        .ok()
        .map(|s| s.clone())
        .unwrap_or_default();
    let layers = active_gpu_slot().lock().ok().map(|v| *v).unwrap_or(0);
    let preset = active_preset_slot()
        .lock()
        .ok()
        .map(|s| s.clone())
        .unwrap_or_default();
    (model, layers, preset)
}

/// Live NVIDIA VRAM usage (used_mb, total_mb). Returns (0, total) if nvidia-smi is unavailable.
pub fn query_live_vram_usage(fallback_total_mb: u64) -> (u64, u64) {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        if let Ok(out) = std::process::Command::new("nvidia-smi")
            .args([
                "--query-gpu=memory.used,memory.total",
                "--format=csv,noheader,nounits",
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
        {
            if out.status.success() {
                let text = String::from_utf8_lossy(&out.stdout);
                if let Some(first) = text.lines().find(|l| !l.trim().is_empty()) {
                    let parts: Vec<&str> = first.split(',').collect();
                    if parts.len() >= 2 {
                        let used = parts[0].trim().parse::<u64>().unwrap_or(0);
                        let total = parts[1].trim().parse::<u64>().unwrap_or(fallback_total_mb);
                        return (used, total);
                    }
                }
            }
        }
    }
    (0, fallback_total_mb)
}

fn inference_lock() -> &'static AsyncMutex<()> {
    INFERENCE_LOCK.get_or_init(|| AsyncMutex::new(()))
}

fn active_preset_slot() -> &'static Mutex<String> {
    ACTIVE_PRESET.get_or_init(|| Mutex::new(String::new()))
}

#[cfg(target_os = "windows")]
fn detect_total_ram_gb() -> u64 {
    #[repr(C)]
    struct MemoryStatusEx {
        dw_length: u32,
        dw_memory_load: u32,
        ull_total_phys: u64,
        ull_avail_phys: u64,
        ull_total_page_file: u64,
        ull_avail_page_file: u64,
        ull_total_virtual: u64,
        ull_avail_virtual: u64,
        ull_avail_extended_virtual: u64,
    }
    extern "system" {
        fn GlobalMemoryStatusEx(lpBuffer: *mut MemoryStatusEx) -> i32;
    }
    let mut mem = MemoryStatusEx {
        dw_length: std::mem::size_of::<MemoryStatusEx>() as u32,
        dw_memory_load: 0,
        ull_total_phys: 0,
        ull_avail_phys: 0,
        ull_total_page_file: 0,
        ull_avail_page_file: 0,
        ull_total_virtual: 0,
        ull_avail_virtual: 0,
        ull_avail_extended_virtual: 0,
    };
    let ok = unsafe { GlobalMemoryStatusEx(&mut mem) };
    if ok != 0 && mem.ull_total_phys > 0 {
        ((mem.ull_total_phys as f64) / (1024.0 * 1024.0 * 1024.0)).round() as u64
    } else {
        16
    }
}

#[cfg(not(target_os = "windows"))]
fn detect_total_ram_gb() -> u64 {
    16
}

fn detect_gpu_and_vram(data_dir: &Path) -> (String, u64, bool) {
    // 1) Fast & exact NVIDIA probe via nvidia-smi
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        if let Ok(out) = std::process::Command::new("nvidia-smi")
            .args([
                "--query-gpu=name,memory.total",
                "--format=csv,noheader,nounits",
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
        {
            if out.status.success() {
                let text = String::from_utf8_lossy(&out.stdout);
                if let Some(first_line) = text.lines().find(|l| !l.trim().is_empty()) {
                    let parts: Vec<&str> = first_line.split(',').collect();
                    if parts.len() >= 2 {
                        let name = parts[0].trim().to_string();
                        let vram = parts[1].trim().parse::<u64>().unwrap_or(0);
                        if !name.is_empty() && vram > 0 {
                            return (name, vram, true);
                        }
                    }
                }
            }
        }
    }

    // 2) Fallback: probe llama-server --list-devices (works for AMD Radeon RX / Intel Arc too)
    let bin = server_binary_path(data_dir);
    if bin.exists() {
        let mut cmd = std::process::Command::new(&bin);
        if let Some(parent) = bin.parent() {
            cmd.current_dir(parent);
        }
        cmd.arg("--list-devices");
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }
        if let Ok(out) = cmd.output() {
            let text = format!(
                "{}\n{}",
                String::from_utf8_lossy(&out.stdout),
                String::from_utf8_lossy(&out.stderr)
            );
            let mut fallback_dev: Option<(String, u64, bool)> = None;
            for line in text.lines() {
                let trimmed = line.trim();
                if let Some((dev, desc)) = trimmed.split_once(':') {
                    if !dev.trim().starts_with("Vulkan") {
                        continue;
                    }
                    let d_lower = desc.to_lowercase();
                    let discrete = d_lower.contains("nvidia")
                        || d_lower.contains("geforce")
                        || d_lower.contains("rtx")
                        || d_lower.contains("gtx")
                        || d_lower.contains("radeon rx");
                    let name = desc.split('(').next().unwrap_or(desc).trim().to_string();
                    let vram_mb = desc
                        .split('(')
                        .nth(1)
                        .and_then(|s| s.split("MiB").next())
                        .and_then(|s| s.trim().parse::<u64>().ok())
                        .unwrap_or(0);
                    if discrete {
                        return (name, vram_mb, true);
                    }
                    if fallback_dev.is_none() {
                        fallback_dev = Some((name, vram_mb, false));
                    }
                }
            }
            if let Some(fb) = fallback_dev {
                return fb;
            }
        }
    }

    ("내장 그래픽 / CPU 모드".to_string(), 0, false)
}

pub fn detect_hardware_profile(data_dir: &Path) -> HardwareProfile {
    HARDWARE_PROFILE
        .get_or_init(|| {
            let ram_gb = detect_total_ram_gb();
            let cpu_cores = std::thread::available_parallelism()
                .map(|n| n.get())
                .unwrap_or(8);
            let (gpu_name, vram_mb, has_discrete_gpu) = detect_gpu_and_vram(data_dir);

            let recommended_tier = if has_discrete_gpu && vram_mb >= 10_000 {
                "high".to_string()
            } else if has_discrete_gpu && vram_mb >= 7_168 {
                "balanced".to_string()
            } else {
                "low".to_string()
            };

            let vram_gb = (vram_mb as f64) / 1024.0;
            let summary = if has_discrete_gpu && vram_mb >= 10_000 {
                format!(
                    "고성능 외장 GPU({vram_gb:.1}GB VRAM · {ram_gb}GB RAM) 감지! 긴 대화에는 8K 모드를 사용할 수 있어요."
                )
            } else if has_discrete_gpu && vram_mb >= 7_168 {
                format!(
                    "외장 GPU({vram_gb:.1}GB VRAM · {ram_gb}GB RAM) 감지! 대화 길이와 여유 메모리에 맞춰 GPU 사용량을 조절해요."
                )
            } else {
                format!(
                    "경량 환경({ram_gb}GB RAM) 감지! 가벼운 4~5GB 모델이나 설치가 필요 없는 기본 Gemini 작가를 추천해요."
                )
            };

            HardwareProfile {
                gpu_name,
                vram_mb,
                ram_gb,
                cpu_cores,
                has_discrete_gpu,
                recommended_tier,
                summary,
            }
        })
        .clone()
}

pub fn resolve_effective_preset(preset: &str, data_dir: &Path) -> String {
    match preset.trim().to_lowercase().as_str() {
        "low" => "low".to_string(),
        "balanced" => "balanced".to_string(),
        "high" => "high".to_string(),
        _ => detect_hardware_profile(data_dir).recommended_tier,
    }
}

/// Detect the best discrete Vulkan GPU (e.g. NVIDIA RTX / AMD Radeon RX) over slow integrated Intel graphics.
/// Prevents dual-GPU laptops from defaulting to `Vulkan0` (Intel iGPU) instead of `Vulkan1` (RTX GPU).
fn detect_best_vulkan_device(bin: &Path) -> Option<String> {
    BEST_VULKAN_DEVICE
        .get_or_init(|| {
            let mut cmd = std::process::Command::new(bin);
            if let Some(parent) = bin.parent() {
                cmd.current_dir(parent);
            }
            cmd.arg("--list-devices");
            #[cfg(target_os = "windows")]
            {
                use std::os::windows::process::CommandExt;
                cmd.creation_flags(CREATE_NO_WINDOW);
            }
            let output = cmd.output().ok()?;
            let text = format!(
                "{}\n{}",
                String::from_utf8_lossy(&output.stdout),
                String::from_utf8_lossy(&output.stderr)
            );
            let mut candidates: Vec<(String, String)> = Vec::new();
            for line in text.lines() {
                let trimmed = line.trim();
                if let Some((dev, desc)) = trimmed.split_once(':') {
                    let dev_clean = dev.trim();
                    if dev_clean.starts_with("Vulkan") {
                        candidates.push((dev_clean.to_string(), desc.to_lowercase()));
                    }
                }
            }
            // Strongly prefer discrete NVIDIA / AMD Radeon RX GPUs over integrated Intel graphics
            if let Some((dev, _)) = candidates.iter().find(|(_, d)| {
                d.contains("nvidia")
                    || d.contains("geforce")
                    || d.contains("rtx")
                    || d.contains("gtx")
                    || d.contains("radeon rx")
            }) {
                return Some(dev.clone());
            }
            candidates.into_iter().next().map(|(dev, _)| dev)
        })
        .clone()
}

fn fast_local_http_client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .timeout(Duration::from_secs(2))
            .pool_idle_timeout(Duration::from_secs(60))
            .build()
            .expect("local HTTP probe client")
    })
}

/// Ask local ComfyUI (if running on either standalone 8188 or Desktop 8000) to unload cached
/// diffusion models from VRAM so the local LLM gets full discrete GPU memory.
pub async fn free_comfyui_vram() {
    let client = fast_local_http_client();
    let payload = serde_json::json!({
        "unload_models": true,
        "free_memory": true
    });
    let _ = tokio::join!(
        client.post("http://127.0.0.1:8188/free").json(&payload).send(),
        client.post("http://127.0.0.1:8000/free").json(&payload).send(),
    );
}

pub type DeviceGuard = tokio::sync::MutexGuard<'static, ()>;

pub async fn reserve_device(chat: bool) -> DeviceGuard {
    if chat {
        let _priority = CHAT_GATE.lock().await;
        return inference_lock().lock().await;
    }
    loop {
        let device = inference_lock().lock().await;
        if CHAT_GATE.try_lock().is_ok() {
            return device;
        }
        drop(device);
        drop(CHAT_GATE.lock().await);
    }
}

pub fn is_moe_model(file_name: &str) -> bool {
    let lower = file_name.to_lowercase();
    lower.contains("a3b")
        || lower.contains("moe")
        || lower.contains("mixtral")
        || lower.contains("8x7b")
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
    // The smallest fallback is last.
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
    // Prefer the smallest available model when no explicit selection is installed.
    installed.into_iter().last()
}

pub fn friendly_model_label(file_name: &str) -> String {
    let lower = file_name.to_lowercase();
    if lower.contains("amadeus") {
        "Qwen3.5 4B Amadeus".into()
    } else if lower.contains("hauhaucs") {
        "Qwen3 4B HauhauCS".into()
    } else if lower.contains("exaone-3.5-7.8b") && lower.contains("abliterated") {
        "EXAONE 3.5 7.8B Abliterated".into()
    } else if lower.contains("qwen3-30b") && lower.contains("erotic") {
        "Qwen3 30B-A3B 무검열 성인소설 (MoE)".to_string()
    } else if lower.contains("qwen3-30b") {
        "Qwen3 30B-A3B 무검열 (MoE)".to_string()
    } else if lower.contains("fallen-gemma3-12b") {
        "Fallen Gemma 3 12B RP (무검열)".to_string()
    } else if lower.contains("gemma-3-12b") {
        "Gemma 3 12B 무검열".to_string()
    } else if lower.contains("qwen3-14b") {
        "Qwen3 14B 무검열".to_string()
    } else if lower.contains("gemma-2-9b") && lower.contains("abliterated") {
        "Gemma 2 9B 무검열".to_string()
    } else if lower.contains("exaone-3.5-7.8b") {
        "LG EXAONE 3.5 7.8B".to_string()
    } else if lower.contains("qwen3-4b") {
        "Qwen3 4B".to_string()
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
    let client = fast_local_http_client();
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
        .or_else(|| installed_models.last().cloned())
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

pub async fn reserve_for_comfyui() -> DeviceGuard {
    let guard = reserve_device(false).await;
    if active_gpu_slot().lock().is_ok_and(|v| *v > 0) {
        shutdown_embedded_llm();
    }
    guard
}

pub async fn ensure_running_chat(
    data_dir: &Path,
    custom_dir: Option<&str>,
    preferred_model: Option<&str>,
    use_gpu: bool,
    performance_preset: &str,
    chat: bool,
) -> Result<(String, String, DeviceGuard), String> {
    let guard = reserve_device(chat).await;
    let model = resolve_model_file(data_dir, custom_dir, preferred_model).ok_or_else(|| {
        "설치된 내장 로컬 모델이 없어요. 환경 설정에서 로컬 대화 모델을 먼저 설치해 주세요."
            .to_string()
    })?;
    let url =
        ensure_running_model(data_dir, custom_dir, &model, use_gpu, performance_preset).await?;
    Ok((url, model, guard))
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

async fn ensure_running_model(
    data_dir: &Path,
    custom_dir: Option<&str>,
    model_file: &str,
    use_gpu: bool,
    performance_preset: &str,
) -> Result<String, String> {
    let eff_preset = resolve_effective_preset(performance_preset, data_dir);
    let is_moe = is_moe_model(model_file);
    let gpu = use_gpu && has_vulkan_runtime(data_dir);
    let same_model = active_model_slot().lock().is_ok_and(|m| m.eq_ignore_ascii_case(model_file));
    let same_mode = active_gpu_slot().lock().is_ok_and(|g| (*g > 0) == gpu);
    let same_preset = active_preset_slot().lock().is_ok_and(|p| *p == eff_preset);
    if same_model && same_mode && same_preset && probe_embedded_alive().await {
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

    // Free ComfyUI cached diffusion models from VRAM before loading llama-server onto discrete GPU
    if gpu {
        free_comfyui_vram().await;
    }

    let best_gpu_dev = if gpu {
        detect_best_vulkan_device(&bin)
    } else {
        None
    };

    let threads = std::thread::available_parallelism()
        .map(|n| (n.get() / 2).clamp(4, 10))
        .unwrap_or(6);

    // Context size tuned by performance preset:
    // - low: 4096 (fastest response & lowest VRAM/heat)
    // - balanced: 6144
    // - high: 8192 (maximum long-form local context)
    let ctx_size = match eff_preset.as_str() {
        "low" => "4096",
        "high" => "8192",
        _ => "6144",
    };

    const AUTO_GPU: i32 = i32::MAX;
    let spawn_with_ngl = |ngl: i32| -> Result<tokio::process::Child, String> {
        let mut cmd = Command::new(&bin);
        if let Some(parent) = bin.parent() {
            cmd.current_dir(parent);
        }
        let mut args: Vec<String> = vec![
            "-m".to_string(),
            model_path.to_string_lossy().to_string(),
            "--host".to_string(),
            "127.0.0.1".to_string(),
            "--port".to_string(),
            EMBEDDED_LLM_PORT.to_string(),
            "-c".to_string(),
            ctx_size.to_string(),
            "-np".to_string(),
            "1".to_string(),
            "-fa".to_string(),
            "on".to_string(),
            "-ctk".to_string(),
            "q8_0".to_string(),
            "-ctv".to_string(),
            "q8_0".to_string(),
            "-t".to_string(),
            threads.to_string(),
            "--no-webui".to_string(),
        ];
        if model_file.to_ascii_lowercase().contains("qwen3") {
            args.extend(["--jinja".into(), "--reasoning".into(), "off".into()]);
        } else {
            args.extend(["--no-jinja".into(), "--skip-chat-parsing".into()]);
        }
        // Leave layer count unset for llama.cpp to budget weights, KV and compute
        // buffers against live free VRAM. Explicit counts are for fallback only.
        if ngl == AUTO_GPU {
            args.extend(["--fit-target".to_string(), "384".to_string()]);
        } else {
            args.extend(["-ngl".to_string(), ngl.to_string()]);
        }
        if ngl > 0 {
            if let Some(ref dev) = best_gpu_dev {
                args.push("-dev".to_string());
                args.push(dev.clone());
            }
        }
        if is_moe {
            args.push("--cpu-moe".to_string());
            args.push("--load-mode".to_string());
            args.push("none".to_string());
        }
        cmd.args(&args)
            .stdout(Stdio::null())
            .stderr(Stdio::null());

        #[cfg(target_os = "windows")]
        {
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        cmd.spawn()
            .map_err(|_| "내장 로컬 엔진을 실행하지 못했어요.".to_string())
    };

    let mut actual_ngl = if gpu { AUTO_GPU } else { 0 };
    let mut child = spawn_with_ngl(actual_ngl)?;

    if let Some(pid) = child.id() {
        if let Ok(mut slot) = child_pid_slot().lock() {
            *slot = Some(pid);
        }
    }

    // Wait up to 90 seconds for 12B~30B-MoE model load into RAM + GPU
    let mut started = false;
    for _ in 0..180 {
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
        for fallback_ngl in [18, 10, 0] {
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
                for _ in 0..180 {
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
        push_engine_log(
            "LLM",
            format!("모델 준비 완료: {model_file} (GPU 레이어: {actual_ngl}, 프리셋: {eff_preset})"),
        );
        if let Ok(mut m) = active_model_slot().lock() {
            *m = model_file.to_string();
        }
        if let Ok(mut g) = active_gpu_slot().lock() {
            *g = actual_ngl;
        }
        if let Ok(mut p) = active_preset_slot().lock() {
            *p = eff_preset;
        }
        return Ok(embedded_llm_base_url());
    }

    Err("내장 로컬 모델 로딩에 시간이 오래 걸리고 있어요. 잠시 후 다시 시도해 주세요.".to_string())
}

pub fn shutdown_embedded_llm() {
    let pid_opt = child_pid_slot().lock().ok().and_then(|mut s| s.take());
    if pid_opt.is_some() {
        push_engine_log("LLM", "내장 로컬 모델 프로세스를 종료했어요 (VRAM 해제)");
    }
    if let Ok(mut m) = active_model_slot().lock() {
        m.clear();
    }
    if let Ok(mut g) = active_gpu_slot().lock() {
        *g = 0;
    }
    if let Ok(mut p) = active_preset_slot().lock() {
        p.clear();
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
            "EXAONE 3.5 7.8B Q4 (4.44 GiB)",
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
