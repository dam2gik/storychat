use crate::models::{
    AppSettings, Book, ComfyUiStatus, EngineInstallProgressPayload, ImageProgressPayload,
    LocalArtEngineStatus, ModelDownloadProgressPayload,
};
use serde_json::{json, Value};
use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tokio::process::Command;
use uuid::Uuid;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

fn configure_cmd(cmd: &mut Command) {
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
}

pub fn default_comfyui_dir() -> PathBuf {
    let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));
    let direct = home.join("ComfyUI");
    if direct.join("main.py").exists() || direct.join("models").join("checkpoints").exists() {
        return direct;
    }
    let docs = home.join("Documents").join("ComfyUI");
    if docs.join("models").join("checkpoints").exists() {
        return docs;
    }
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

pub async fn get_local_art_engine_status(url: &str) -> LocalArtEngineStatus {
    let install_dir = default_comfyui_dir();
    let checkpoints_dir = install_dir.join("models").join("checkpoints");
    let main_py = install_dir.join("main.py");
    let venv_py = install_dir.join(".venv").join("Scripts").join("python.exe");
    let desktop_exe = comfyui_desktop_exe();
    let installed = (main_py.exists() && venv_py.exists()) || desktop_exe.is_some();

    let mut models = scan_local_checkpoints(&checkpoints_dir);
    let mut api_status = check_comfyui_status(url).await;
    // Also check ComfyUI Desktop's default port 8000 if 8188 wasn't reachable
    if !api_status.available && url.contains("8188") {
        let alt = check_comfyui_status("http://127.0.0.1:8000").await;
        if alt.available {
            api_status = alt;
        }
    }

    for ckpt in api_status.checkpoints {
        if !models.iter().any(|m| m.eq_ignore_ascii_case(&ckpt)) {
            models.push(ckpt);
        }
    }
    models.sort();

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
        installed_models: models,
        message,
    }
}

pub async fn start_local_art_engine(url: &str) -> Result<LocalArtEngineStatus, String> {
    let status = get_local_art_engine_status(url).await;
    if status.running {
        return Ok(status);
    }
    if !status.installed {
        return Err("로컬 화풍 도우미가 아직 설치되어 있지 않아요. 먼저 설치해 주세요.".to_string());
    }

    let install_dir = default_comfyui_dir();
    let python_exe = install_dir.join(".venv").join("Scripts").join("python.exe");

    if python_exe.exists() && install_dir.join("main.py").exists() {
        let mut cmd = Command::new(&python_exe);
        cmd.current_dir(&install_dir)
            .args(["main.py", "--listen", "127.0.0.1", "--port", "8188"])
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        configure_cmd(&mut cmd);

        cmd.spawn()
            .map_err(|_| "로컬 화풍 도우미를 시작하지 못했어요.".to_string())?;
    } else if let Some(desktop_exe) = comfyui_desktop_exe() {
        std::process::Command::new(&desktop_exe)
            .spawn()
            .map_err(|_| "ComfyUI 데스크톱 앱을 실행하지 못했어요.".to_string())?;
    } else {
        return Err("로컬 화풍 도우미 실행 파일을 찾지 못했어요.".to_string());
    }

    // Wait briefly up to 20s for startup
    for _ in 0..25 {
        tokio::time::sleep(Duration::from_millis(800)).await;
        let next = get_local_art_engine_status(url).await;
        if next.running {
            return Ok(next);
        }
    }

    Ok(get_local_art_engine_status(url).await)
}

async fn download_and_launch_comfyui_desktop(
    app: &AppHandle,
) -> Result<LocalArtEngineStatus, String> {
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

    emit(
        "installing",
        "1/2",
        "공식 ComfyUI 설치 프로그램을 내려받는 중이에요...",
    );

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(600))
        .user_agent("StoryChat/0.1")
        .build()
        .map_err(|_| "설치 프로그램 다운로드를 준비하지 못했어요.".to_string())?;

    let mut resp = client
        .get("https://download.comfy.org/windows/nsis/x64")
        .send()
        .await
        .map_err(|_| "공식 ComfyUI 설치 서버에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.".to_string())?;

    if !resp.status().is_success() {
        return Err("ComfyUI 설치 파일을 내려받지 못했어요. 잠시 후 다시 시도해 주세요.".to_string());
    }

    let installer_path = std::env::temp_dir().join("StoryChat_ComfyUI_Setup.exe");
    let total = resp.content_length().unwrap_or(0);
    let mut file = File::create(&installer_path)
        .map_err(|_| "설치 파일을 임시 폴더에 저장하지 못했어요.".to_string())?;

    let mut downloaded: u64 = 0;
    let mut last_pct: u8 = 0;
    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|_| "설치 파일 다운로드 중 연결이 끊어졌어요.".to_string())?
    {
        file.write_all(&chunk)
            .map_err(|_| "설치 파일 저장 중 문제가 생겼어요.".to_string())?;
        downloaded += chunk.len() as u64;
        let pct = if total > 0 {
            ((downloaded * 100) / total).min(100) as u8
        } else {
            0
        };
        if pct >= last_pct.saturating_add(3) || pct == 100 {
            last_pct = pct;
            emit(
                "installing",
                "1/2",
                &format!("공식 ComfyUI 설치 파일을 내려받는 중이에요... ({pct}%)"),
            );
        }
    }
    file.flush().ok();
    drop(file);

    emit(
        "installing",
        "2/2",
        "설치 마법사를 열었어요! 안내에 따라 설치를 마친 뒤 새로고침을 눌러 주세요.",
    );

    #[cfg(target_os = "windows")]
    {
        std::process::Command::new(&installer_path)
            .spawn()
            .map_err(|_| "ComfyUI 설치 프로그램을 실행하지 못했어요.".to_string())?;
    }

    emit(
        "done",
        "안내",
        "ComfyUI 설치 창이 열렸어요. 설치가 끝나면 새로고침 버튼을 눌러 주세요!",
    );
    Ok(get_local_art_engine_status("http://127.0.0.1:8188").await)
}

pub async fn install_local_art_engine(app: &AppHandle) -> Result<LocalArtEngineStatus, String> {
    let has_git = has_command("git").await;
    let has_py_or_uv = has_command("uv").await || has_command("python").await;

    // On a regular Windows user's PC without git/Python, automatically download & launch
    // the official all-in-one ComfyUI Desktop installer (zero prerequisites needed!).
    if !has_git || !has_py_or_uv {
        return download_and_launch_comfyui_desktop(app).await;
    }

    let install_dir = default_comfyui_dir();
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

    emit("installing", "1/3", "로컬 화풍 도우미 파일을 내려받는 중이에요...");
    if !install_dir.join("main.py").exists() {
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
        let out = git_cmd
            .output()
            .await
            .map_err(|_| "설치에 필요한 git을 실행하지 못했어요.".to_string())?;
        if !out.status.success() {
            return Err("로컬 화풍 도우미를 내려받지 못했어요. 인터넷 연결을 확인해 주세요.".to_string());
        }
    }

    let _ = fs::create_dir_all(&checkpoints_dir);

    emit("installing", "2/3", "실행 환경을 준비하는 중이에요...");
    let venv_py = install_dir.join(".venv").join("Scripts").join("python.exe");
    if !venv_py.exists() {
        let mut uv_venv = Command::new("uv");
        uv_venv
            .current_dir(&install_dir)
            .args(["venv", ".venv", "--python", "3.12"])
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        configure_cmd(&mut uv_venv);

        let uv_ok = uv_venv
            .output()
            .await
            .map(|o| o.status.success())
            .unwrap_or(false);

        if !uv_ok {
            let mut py_venv = Command::new("python");
            py_venv
                .current_dir(&install_dir)
                .args(["-m", "venv", ".venv"])
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());
            configure_cmd(&mut py_venv);
            let out = py_venv
                .output()
                .await
                .map_err(|_| "Python 실행 환경을 만들지 못했어요.".to_string())?;
            if !out.status.success() {
                return Err("실행 환경 생성 중 문제가 생겼어요.".to_string());
            }
        }
    }

    emit(
        "installing",
        "3/3",
        "화풍 구성 요소를 설치하고 있어요... (처음 한 번만 몇 분 걸려요)",
    );
    let mut uv_torch = Command::new("uv");
    uv_torch
        .current_dir(&install_dir)
        .args([
            "pip",
            "install",
            "--python",
            ".venv\\Scripts\\python.exe",
            "torch",
            "torchvision",
            "torchaudio",
            "--index-url",
            "https://download.pytorch.org/whl/cu126",
        ])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    configure_cmd(&mut uv_torch);
    let uv_torch_ok = uv_torch
        .output()
        .await
        .map(|o| o.status.success())
        .unwrap_or(false);

    if uv_torch_ok {
        let mut uv_req = Command::new("uv");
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
        let out = uv_req
            .output()
            .await
            .map_err(|_| "필수 구성 요소 설치 중 문제가 생겼어요.".to_string())?;
        if !out.status.success() {
            return Err("필수 구성 요소 설치를 완료하지 못했어요.".to_string());
        }
    } else {
        let pip_exe = install_dir.join(".venv").join("Scripts").join("pip.exe");
        let mut pip_torch = Command::new(&pip_exe);
        pip_torch
            .current_dir(&install_dir)
            .args([
                "install",
                "torch",
                "torchvision",
                "torchaudio",
                "--index-url",
                "https://download.pytorch.org/whl/cu126",
            ])
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        configure_cmd(&mut pip_torch);
        let _ = pip_torch.output().await;

        let mut pip_req = Command::new(&pip_exe);
        pip_req
            .current_dir(&install_dir)
            .args(["install", "-r", "requirements.txt"])
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        configure_cmd(&mut pip_req);
        let out = pip_req
            .output()
            .await
            .map_err(|_| "필수 구성 요소 설치 중 문제가 생겼어요.".to_string())?;
        if !out.status.success() {
            return Err("필수 구성 요소 설치를 완료하지 못했어요.".to_string());
        }
    }

    let bat_path = install_dir.join("start-comfyui.bat");
    if !bat_path.exists() {
        let _ = fs::write(
            bat_path,
            "@echo off\r\ncd /d \"%~dp0\"\r\n\".venv\\Scripts\\python.exe\" main.py --listen 127.0.0.1 --port 8188\r\npause\r\n",
        );
    }

    emit("done", "완료", "설치가 끝났어요! 이제 화풍 모델을 내려받아 바로 쓸 수 있어요.");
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

    let checkpoints_dir = default_comfyui_dir().join("models").join("checkpoints");
    fs::create_dir_all(&checkpoints_dir)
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

    let final_path = checkpoints_dir.join(&clean_name);
    let part_path = checkpoints_dir.join(format!("{clean_name}.part"));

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

async fn fetch_checkpoints(client: &reqwest::Client, base_url: &str) -> Vec<String> {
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
    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(5))
        .build()
    {
        Ok(c) => c,
        Err(_) => {
            return ComfyUiStatus {
                available: false,
                url: base,
                message: "연결을 준비하지 못했어요. 잠시 후 다시 시도해 주세요.".to_string(),
                checkpoints: Vec::new(),
            };
        }
    };

    let stats_url = format!("{base}/system_stats");
    match client.get(&stats_url).send().await {
        Ok(resp) if resp.status().is_success() => {
            let checkpoints = fetch_checkpoints(&client, &base).await;
            let msg = if checkpoints.is_empty() {
                "연결되었지만 사용할 화풍 파일이 아직 없어요.".to_string()
            } else {
                format!("연결 완료 · 사용할 수 있는 화풍 {}개를 찾았어요.", checkpoints.len())
            };
            ComfyUiStatus {
                available: true,
                url: base,
                message: msg,
                checkpoints,
            }
        }
        Ok(_) => ComfyUiStatus {
            available: false,
            url: base,
            message: "로컬 삽화 프로그램에서 응답을 받지 못했어요.".to_string(),
            checkpoints: Vec::new(),
        },
        Err(_) => ComfyUiStatus {
            available: false,
            url: base,
            message: "로컬 삽화 프로그램이 아직 켜져 있지 않아요.".to_string(),
            checkpoints: Vec::new(),
        },
    }
}

pub async fn generate_image_via_comfyui(
    app: &AppHandle,
    settings: &AppSettings,
    book: &Book,
    message_id: Option<&str>,
    scene_prompt: &str,
    dest_images_dir: &Path,
) -> Result<(String, PathBuf), String> {
    generate_image_via_comfyui_with_options(
        app,
        settings,
        book,
        message_id,
        scene_prompt,
        dest_images_dir,
        None,
        None,
        None,
    )
    .await
}

pub async fn generate_image_via_comfyui_with_options(
    app: &AppHandle,
    settings: &AppSettings,
    book: &Book,
    message_id: Option<&str>,
    scene_prompt: &str,
    dest_images_dir: &Path,
    seed_override: Option<u64>,
    size_override: Option<(i64, i64)>,
    progress_detail: Option<&str>,
) -> Result<(String, PathBuf), String> {
    let base = normalize_base_url(&settings.comfyui_url);
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|_| "삽화 준비 중 문제가 생겼어요. 다시 시도해 주세요.".to_string())?;

    let _ = app.emit(
        "image-progress",
        ImageProgressPayload {
            book_id: book.id.clone(),
            message_id: message_id.map(|s| s.to_string()),
            status: "generating".to_string(),
            detail: progress_detail
                .unwrap_or("장면에 어울리는 삽화를 그리는 중이에요...")
                .to_string(),
        },
    );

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
        scene_prompt.trim().to_string()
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

    let (raw_w, raw_h) = size_override.unwrap_or((settings.comfyui_width, settings.comfyui_height));
    let width = raw_w.clamp(512, 1536);
    let height = raw_h.clamp(512, 1536);
    let steps = settings.comfyui_steps.clamp(8, 60);
    let cfg = settings.comfyui_cfg.clamp(1.0, 15.0);

    // Use fixed seed override when provided (e.g. character portrait lock), else 48-bit random seed
    let seed: u64 = seed_override.filter(|&s| s > 0).unwrap_or_else(|| {
        let uuid_bytes = Uuid::new_v4();
        let b = uuid_bytes.as_bytes();
        u64::from_le_bytes([b[0], b[1], b[2], b[3], b[4], b[5], 0, 0])
    });

    let workflow = json!({
        "3": {
            "class_type": "KSampler",
            "inputs": {
                "seed": seed,
                "steps": steps,
                "cfg": cfg,
                "sampler_name": "dpmpp_2m",
                "scheduler": "karras",
                "denoise": 1.0,
                "model": ["4", 0],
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
                "clip": ["4", 1]
            }
        },
        "7": {
            "class_type": "CLIPTextEncode",
            "inputs": {
                "text": negative_prompt,
                "clip": ["4", 1]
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
            "로컬 삽화 프로그램이 꺼져 있는 것 같아요. 먼저 실행한 뒤 다시 시도해 주세요.".to_string()
        })?;

    if !queue_resp.status().is_success() {
        return Err("삽화 요청을 처리하지 못했어요. 설정에서 선택한 화풍을 확인해 주세요.".to_string());
    }

    let queue_json: Value = queue_resp
        .json()
        .await
        .map_err(|_| "삽화 응답을 확인하지 못했어요. 다시 시도해 주세요.".to_string())?;
    let prompt_id = queue_json
        .get("prompt_id")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "삽화 생성을 시작하지 못했어요. 다시 시도해 주세요.".to_string())?
        .to_string();

    let _ = app.emit(
        "image-progress",
        ImageProgressPayload {
            book_id: book.id.clone(),
            message_id: message_id.map(|s| s.to_string()),
            status: "generating".to_string(),
            detail: "장면 삽화를 정성스럽게 완성하고 있어요...".to_string(),
        },
    );

    // Poll /history/{prompt_id} until output image is ready (up to 6 minutes to handle queued jobs safely)
    let mut image_meta: Option<(String, String, String)> = None;
    for attempt in 0..450 {
        tokio::time::sleep(Duration::from_millis(800)).await;
        let hist_url = format!("{base}/history/{prompt_id}");
        let Ok(resp) = client.get(&hist_url).send().await else {
            continue;
        };
        let Ok(hist) = resp.json::<Value>().await else {
            continue;
        };
        let Some(entry) = hist.get(&prompt_id) else {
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
                            let _ = app.emit(
                                "image-progress",
                                ImageProgressPayload {
                                    book_id: book.id.clone(),
                                    message_id: message_id.map(|s| s.to_string()),
                                    status: "generating".to_string(),
                                    detail: "앞선 그림이 끝나는 대로 순서대로 그리고 있어요..."
                                        .to_string(),
                                },
                            );
                        }
                    }
                }
            }
            continue;
        };

        if let Some(status_str) = entry.pointer("/status/status_str").and_then(|v| v.as_str()) {
            if status_str == "error" {
                return Err("삽화를 그리는 중 문제가 생겼어요. 설정에서 화풍이나 크기를 확인해 주세요.".to_string());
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
        return Err("삽화 생성이 오래 걸려 잠시 중단되었어요. 다시 시도해 주세요.".to_string());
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
        .map_err(|_| "완성된 삽화를 불러오지 못했어요. 다시 시도해 주세요.".to_string())?;

    if !view_resp.status().is_success() {
        return Err("완성된 삽화를 불러오는 중 문제가 생겼어요.".to_string());
    }

    let bytes = view_resp
        .bytes()
        .await
        .map_err(|_| "삽화 파일을 읽는 중 문제가 생겼어요.".to_string())?;

    let ext = Path::new(&filename)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("png")
        .to_lowercase();
    let image_id = Uuid::new_v4().to_string();
    let dest_path = dest_images_dir.join(format!("{image_id}.{ext}"));

    fs::write(&dest_path, &bytes)
        .map_err(|_| "보관함에 삽화를 저장하지 못했어요.".to_string())?;

    let _ = app.emit(
        "image-progress",
        ImageProgressPayload {
            book_id: book.id.clone(),
            message_id: message_id.map(|s| s.to_string()),
            status: "done".to_string(),
            detail: "삽화가 보관함에 저장되었어요.".to_string(),
        },
    );

    Ok((image_id, dest_path))
}
