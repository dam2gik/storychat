use crate::db::Database;
use crate::models::{
    CreateVoiceSampleInput, GenerateVoiceInput, StudioVoice, VoiceEngineProgressPayload,
    VoiceEngineStatus, VoiceSample,
};
use base64::Engine as _;
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use uuid::Uuid;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

static VOICE_SERVER_CHILD: OnceLock<Mutex<Option<Child>>> = OnceLock::new();

fn voice_child_lock() -> &'static Mutex<Option<Child>> {
    VOICE_SERVER_CHILD.get_or_init(|| Mutex::new(None))
}

fn voice_http_client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(5))
            .timeout(Duration::from_secs(600))
            .build()
            .expect("voice http client")
    })
}

pub fn voice_engine_root(data_dir: &Path) -> PathBuf {
    data_dir.join("engines").join("voice")
}

pub fn voice_venv_python(data_dir: &Path) -> PathBuf {
    let root = voice_engine_root(data_dir);
    #[cfg(target_os = "windows")]
    {
        root.join(".venv").join("Scripts").join("python.exe")
    }
    #[cfg(not(target_os = "windows"))]
    {
        root.join(".venv").join("bin").join("python")
    }
}

pub fn voice_server_script_path(data_dir: &Path) -> PathBuf {
    voice_engine_root(data_dir).join("voice_server.py")
}

pub fn is_voice_engine_installed(data_dir: &Path) -> bool {
    voice_venv_python(data_dir).is_file()
        && voice_engine_root(data_dir).join(".qwen_tts_ready").is_file()
}

fn emit_voice_progress(app: &AppHandle, status: &str, step: &str, percent: u8, detail: &str) {
    let _ = app.emit(
        "voice-engine-progress",
        VoiceEngineProgressPayload {
            status: status.to_string(),
            step: step.to_string(),
            percent,
            detail: detail.to_string(),
        },
    );
}

fn find_uv_executable() -> Option<PathBuf> {
    if let Some(home) = dirs::home_dir() {
        for cand in [
            home.join(".local").join("bin").join("uv.exe"),
            home.join(".cargo").join("bin").join("uv.exe"),
        ] {
            if cand.is_file() {
                return Some(cand);
            }
        }
    }
    let mut cmd = Command::new("uv");
    cmd.arg("--version")
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);
    if cmd.status().is_ok_and(|s| s.success()) {
        return Some(PathBuf::from("uv"));
    }
    None
}

fn find_base_python() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        if let Some(local) = dirs::data_local_dir() {
            for ver in ["Python312", "Python311", "Python310"] {
                let p = local.join("Programs").join("Python").join(ver).join("python.exe");
                if p.is_file() {
                    return Some(p);
                }
            }
        }
        for ver in ["Python312", "Python311", "Python310"] {
            let p = PathBuf::from(format!("C:\\{ver}\\python.exe"));
            if p.is_file() {
                return Some(p);
            }
        }
    }
    for name in ["python", "python3"] {
        let mut cmd = Command::new(name);
        cmd.arg("--version")
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        #[cfg(target_os = "windows")]
        cmd.creation_flags(CREATE_NO_WINDOW);
        if cmd.status().is_ok_and(|s| s.success()) {
            return Some(PathBuf::from(name));
        }
    }
    None
}

fn has_nvidia_gpu() -> bool {
    let mut cmd = Command::new("nvidia-smi");
    cmd.arg("-L").stdout(Stdio::null()).stderr(Stdio::null());
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd.status().is_ok_and(|s| s.success())
}

const VOICE_SERVER_PY: &str = r#"# -*- coding: utf-8 -*-
import gc
import json
import os
import sys
import threading
import time
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import numpy as np
import soundfile as sf
import torch

HOST = os.environ.get("STORYCHAT_VOICE_HOST", "127.0.0.1")
PORT = int(os.environ.get("STORYCHAT_VOICE_PORT", "8192"))
IDLE_UNLOAD_SECONDS = int(os.environ.get("STORYCHAT_VOICE_IDLE_SECS", "180"))

MODEL_IDS = {
    ("clone", "0.6b"): "Qwen/Qwen3-TTS-12Hz-0.6B-Base",
    ("clone", "1.7b"): "Qwen/Qwen3-TTS-12Hz-1.7B-Base",
    ("custom", "0.6b"): "Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice",
    ("custom", "1.7b"): "Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice",
    ("design", "0.6b"): "Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign",
    ("design", "1.7b"): "Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign",
}

STATE_LOCK = threading.Lock()
STATE = {
    "model": None,
    "model_id": "",
    "mode": "",
    "busy": False,
    "last_used": time.time(),
    "clone_prompt_cache": {},
}

DEVICE = "cuda:0" if torch.cuda.is_available() else "cpu"
DTYPE = torch.bfloat16 if torch.cuda.is_available() else torch.float32


def unload_model_locked():
    if STATE["model"] is not None:
        try:
            del STATE["model"]
        except Exception:
            pass
    STATE["model"] = None
    STATE["model_id"] = ""
    STATE["mode"] = ""
    STATE["clone_prompt_cache"] = {}
    gc.collect()
    if torch.cuda.is_available():
        torch.cuda.empty_cache()


def ensure_model_locked(mode: str, size: str):
    key = (mode, "1.7b" if size == "1.7b" else "0.6b")
    target_id = MODEL_IDS.get(key, MODEL_IDS[("clone", "0.6b")])
    if STATE["model"] is not None and STATE["model_id"] == target_id:
        STATE["last_used"] = time.time()
        return STATE["model"], target_id

    unload_model_locked()
    from qwen_tts import Qwen3TTSModel

    kwargs = {
        "device_map": DEVICE,
        "dtype": DTYPE,
    }
    try:
        model = Qwen3TTSModel.from_pretrained(target_id, **kwargs)
    except TypeError:
        kwargs.pop("dtype", None)
        kwargs["torch_dtype"] = DTYPE
        model = Qwen3TTSModel.from_pretrained(target_id, **kwargs)

    STATE["model"] = model
    STATE["model_id"] = target_id
    STATE["mode"] = mode
    STATE["clone_prompt_cache"] = {}
    STATE["last_used"] = time.time()
    return model, target_id


def load_ref_audio_clean(path: str):
    try:
        data, sr = sf.read(path, dtype="float32", always_2d=False)
        if data.ndim > 1:
            data = np.mean(data, axis=1)
        return (data, int(sr))
    except Exception:
        import librosa
        data, sr = librosa.load(path, sr=24000, mono=True)
        return (data.astype(np.float32), int(sr))


def idle_watchdog():
    while True:
        time.sleep(20)
        with STATE_LOCK:
            if (
                STATE["model"] is not None
                and not STATE["busy"]
                and (time.time() - STATE["last_used"]) >= IDLE_UNLOAD_SECONDS
            ):
                unload_model_locked()


class VoiceHandler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        pass

    def _send_json(self, code: int, payload: dict):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/health":
            self._send_json(
                200,
                {
                    "ok": True,
                    "device": DEVICE,
                    "cuda": bool(torch.cuda.is_available()),
                    "loaded_model": STATE["model_id"],
                    "loaded_mode": STATE["mode"],
                    "busy": bool(STATE["busy"]),
                },
            )
            return
        self._send_json(404, {"error": "not found"})

    def do_POST(self):
        length = int(self.headers.get("Content-Length", "0") or "0")
        raw = self.rfile.read(length) if length > 0 else b"{}"
        try:
            body = json.loads(raw.decode("utf-8"))
        except Exception:
            body = {}

        if self.path == "/unload":
            with STATE_LOCK:
                unload_model_locked()
            self._send_json(200, {"ok": True, "message": "GPU 메모리 정리 완료"})
            return

        if self.path == "/shutdown":
            self._send_json(200, {"ok": True})
            threading.Thread(target=lambda: (time.sleep(0.1), os._exit(0)), daemon=True).start()
            return

        if self.path == "/synthesize":
            text = (body.get("text") or "").strip()
            mode = (body.get("mode") or "clone").strip().lower()
            model_size = (body.get("model_size") or "0.6b").strip().lower()
            language = (body.get("language") or "Korean").strip() or "Korean"
            ref_audio_path = (body.get("ref_audio_path") or "").strip()
            ref_text = (body.get("ref_text") or "").strip()
            speaker = (body.get("speaker") or "Sohee").strip() or "Sohee"
            instruct = (body.get("instruct") or "").strip()
            output_path = (body.get("output_path") or "").strip()

            if not text:
                self._send_json(400, {"error": "생성할 대사 텍스트를 입력해 주세요."})
                return
            if not output_path:
                self._send_json(400, {"error": "출력 경로가 비어 있어요."})
                return

            with STATE_LOCK:
                STATE["busy"] = True
                try:
                    model, model_id = ensure_model_locked(mode, model_size)
                    if mode == "clone":
                        if not ref_audio_path or not os.path.isfile(ref_audio_path):
                            raise ValueError("목소리 복제에 사용할 참조 오디오 파일이 없어요.")
                        cache_key = (ref_audio_path, os.path.getmtime(ref_audio_path), ref_text)
                        prompt_items = STATE["clone_prompt_cache"].get(cache_key)
                        if prompt_items is None:
                            ref_tuple = load_ref_audio_clean(ref_audio_path)
                            x_only = len(ref_text) == 0
                            prompt_items = model.create_voice_clone_prompt(
                                ref_audio=ref_tuple,
                                ref_text=ref_text if not x_only else None,
                                x_vector_only_mode=x_only,
                            )
                            if len(STATE["clone_prompt_cache"]) > 12:
                                STATE["clone_prompt_cache"].clear()
                            STATE["clone_prompt_cache"][cache_key] = prompt_items
                        wavs, sr = model.generate_voice_clone(
                            text=text,
                            language=language,
                            voice_clone_prompt=prompt_items,
                        )
                    elif mode == "design":
                        if not instruct:
                            instruct = "자연스럽고 따뜻한 20대 한국어 여성 목소리"
                        wavs, sr = model.generate_voice_design(
                            text=text,
                            language=language,
                            instruct=instruct,
                        )
                    else:
                        kwargs = {
                            "text": text,
                            "language": language,
                            "speaker": speaker,
                        }
                        if instruct:
                            kwargs["instruct"] = instruct
                        wavs, sr = model.generate_custom_voice(**kwargs)

                    wav = wavs[0]
                    if hasattr(wav, "detach"):
                        wav = wav.detach().cpu().float().numpy()
                    wav = np.asarray(wav, dtype=np.float32)
                    os.makedirs(os.path.dirname(output_path), exist_ok=True)
                    sf.write(output_path, wav, int(sr), subtype="PCM_16")
                    duration = float(len(wav)) / float(sr) if sr else 0.0
                    STATE["last_used"] = time.time()
                    self._send_json(
                        200,
                        {
                            "ok": True,
                            "output_path": output_path,
                            "duration_sec": round(duration, 2),
                            "sample_rate": int(sr),
                            "model_id": model_id,
                        },
                    )
                except Exception as exc:
                    traceback.print_exc()
                    self._send_json(500, {"error": str(exc)})
                finally:
                    STATE["busy"] = False
            return

        self._send_json(404, {"error": "not found"})


if __name__ == "__main__":
    threading.Thread(target=idle_watchdog, daemon=True).start()
    server = ThreadingHTTPServer((HOST, PORT), VoiceHandler)
    print(f"[StoryChat Voice] Listening on http://{HOST}:{PORT} (device={DEVICE})", flush=True)
    server.serve_forever()
"#;

pub fn ensure_voice_server_script(data_dir: &Path) -> Result<PathBuf, String> {
    let root = voice_engine_root(data_dir);
    fs::create_dir_all(&root).map_err(|e| format!("음성 엔진 폴더 생성 실패: {e}"))?;
    let script_path = voice_server_script_path(data_dir);
    fs::write(&script_path, VOICE_SERVER_PY.as_bytes())
        .map_err(|e| format!("음성 서버 스크립트 기록 실패: {e}"))?;
    Ok(script_path)
}

pub async fn get_voice_engine_status(data_dir: &Path, url: &str) -> VoiceEngineStatus {
    let base = url.trim().trim_end_matches('/');
    let base_url = if base.is_empty() {
        "http://127.0.0.1:8192".to_string()
    } else {
        base.to_string()
    };
    let installed = is_voice_engine_installed(data_dir);

    match voice_http_client()
        .get(format!("{base_url}/health"))
        .timeout(Duration::from_secs(2))
        .send()
        .await
    {
        Ok(resp) if resp.status().is_success() => {
            let val: Value = resp.json().await.unwrap_or(json!({}));
            let device = val
                .get("device")
                .and_then(|v| v.as_str())
                .unwrap_or("cpu")
                .to_string();
            let cuda = val.get("cuda").and_then(|v| v.as_bool()).unwrap_or(false);
            let loaded_model = val
                .get("loaded_model")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let loaded_mode = val
                .get("loaded_mode")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let busy = val.get("busy").and_then(|v| v.as_bool()).unwrap_or(false);
            VoiceEngineStatus {
                installed: true,
                running: true,
                url: base_url,
                device: device.clone(),
                cuda_available: cuda,
                loaded_model,
                loaded_mode,
                busy,
                message: if cuda {
                    "로컬 AI 음성 엔진 실행 중 (GPU 가속)".to_string()
                } else {
                    "로컬 AI 음성 엔진 실행 중 (CPU)".to_string()
                },
            }
        }
        _ => VoiceEngineStatus {
            installed,
            running: false,
            url: base_url,
            device: String::new(),
            cuda_available: false,
            loaded_model: String::new(),
            loaded_mode: String::new(),
            busy: false,
            message: if installed {
                "설치됨 · 대기 중 (음성 생성 시 자동 실행)".to_string()
            } else {
                "아직 로컬 AI 음성 엔진(Qwen3-TTS)이 설치되지 않았어요.".to_string()
            },
        },
    }
}

pub async fn start_local_voice_engine(
    data_dir: &Path,
    url: &str,
) -> Result<VoiceEngineStatus, String> {
    let current = get_voice_engine_status(data_dir, url).await;
    if current.running {
        return Ok(current);
    }
    if !is_voice_engine_installed(data_dir) {
        return Err("로컬 AI 음성 엔진(Qwen3-TTS)을 먼저 설치해 주세요.".to_string());
    }

    let script = ensure_voice_server_script(data_dir)?;
    let python = voice_venv_python(data_dir);
    let port = url
        .trim()
        .rsplit(':')
        .next()
        .and_then(|p| p.trim_end_matches('/').parse::<u16>().ok())
        .unwrap_or(8192);

    let log_path = voice_engine_root(data_dir).join("voice_server.log");
    let log_file = fs::File::create(&log_path).ok();
    let stderr_file = log_file.as_ref().and_then(|f| f.try_clone().ok());

    let mut cmd = Command::new(&python);
    cmd.arg(&script)
        .current_dir(voice_engine_root(data_dir))
        .env("STORYCHAT_VOICE_PORT", port.to_string())
        .env("PYTHONUNBUFFERED", "1")
        .env("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")
        .stdin(Stdio::null());
    if let Some(out) = log_file {
        cmd.stdout(Stdio::from(out));
    } else {
        cmd.stdout(Stdio::null());
    }
    if let Some(err) = stderr_file {
        cmd.stderr(Stdio::from(err));
    } else {
        cmd.stderr(Stdio::null());
    }
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let child = cmd
        .spawn()
        .map_err(|e| format!("로컬 AI 음성 서버 실행 실패: {e}"))?;
    if let Ok(mut guard) = voice_child_lock().lock() {
        if let Some(mut old) = guard.take() {
            let _ = old.kill();
        }
        *guard = Some(child);
    }

    // Wait up to 35 seconds for Python + Torch server to bind HTTP
    for _ in 0..70 {
        tokio::time::sleep(Duration::from_millis(500)).await;
        let st = get_voice_engine_status(data_dir, url).await;
        if st.running {
            return Ok(st);
        }
    }
    Err("로컬 AI 음성 서버가 시간 내에 시작되지 않았어요. 엔진 로그를 확인해 주세요.".to_string())
}

pub async fn free_voice_engine_memory(url: &str) -> Result<String, String> {
    let base = url.trim().trim_end_matches('/');
    let base_url = if base.is_empty() {
        "http://127.0.0.1:8192"
    } else {
        base
    };
    let resp = voice_http_client()
        .post(format!("{base_url}/unload"))
        .timeout(Duration::from_secs(10))
        .send()
        .await
        .map_err(|_| "로컬 AI 음성 서버가 실행 중이 아니에요.".to_string())?;
    if resp.status().is_success() {
        Ok("AI 음성 모델의 GPU 메모리를 비웠어요.".to_string())
    } else {
        Err("GPU 메모리 정리에 실패했어요.".to_string())
    }
}

pub fn shutdown_local_voice_engine() {
    if let Ok(mut guard) = voice_child_lock().lock() {
        if let Some(mut child) = guard.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

pub async fn install_local_voice_engine(
    app: &AppHandle,
    data_dir: &Path,
    url: &str,
) -> Result<VoiceEngineStatus, String> {
    let root = voice_engine_root(data_dir);
    let venv_dir = root.join(".venv");
    let data_dir_owned = data_dir.to_path_buf();
    let app_clone = app.clone();

    emit_voice_progress(
        app,
        "installing",
        "환경 확인 중",
        5,
        "Python 및 GPU 환경을 확인하고 있어요...",
    );

    let install_res = tokio::task::spawn_blocking(move || -> Result<(), String> {
        fs::create_dir_all(&root).map_err(|e| format!("음성 엔진 폴더 생성 실패: {e}"))?;
        let uv = find_uv_executable();
        let base_py = find_base_python();
        let use_cuda = has_nvidia_gpu();

        if uv.is_none() && base_py.is_none() {
            return Err("Python 3.10~3.12 또는 uv가 필요해요. 먼저 환경 설정에서 ComfyUI를 설치하거나 Python 3.12를 설치해 주세요.".to_string());
        }

        emit_voice_progress(
            &app_clone,
            "installing",
            "독립 가상환경 생성",
            15,
            "ComfyUI와 충돌 없는 독립 음성 가상환경(.venv)을 만들고 있어요...",
        );

        let venv_py = voice_venv_python(&data_dir_owned);
        if !venv_py.is_file() {
            if let Some(ref uv_bin) = uv {
                let mut cmd = Command::new(uv_bin);
                cmd.args(["venv", "--python", "3.12"])
                    .arg(&venv_dir)
                    .current_dir(&root);
                #[cfg(target_os = "windows")]
                cmd.creation_flags(CREATE_NO_WINDOW);
                let out = cmd
                    .output()
                    .map_err(|e| format!("가상환경 생성 실패: {e}"))?;
                if !out.status.success() {
                    let mut fallback = Command::new(uv_bin);
                    fallback.arg("venv").arg(&venv_dir).current_dir(&root);
                    #[cfg(target_os = "windows")]
                    fallback.creation_flags(CREATE_NO_WINDOW);
                    let out2 = fallback
                        .output()
                        .map_err(|e| format!("가상환경 생성 실패: {e}"))?;
                    if !out2.status.success() {
                        return Err(format!(
                            "가상환경 생성에 실패했어요: {}",
                            String::from_utf8_lossy(&out2.stderr)
                        ));
                    }
                }
            } else if let Some(ref py_bin) = base_py {
                let mut cmd = Command::new(py_bin);
                cmd.args(["-m", "venv"]).arg(&venv_dir).current_dir(&root);
                #[cfg(target_os = "windows")]
                cmd.creation_flags(CREATE_NO_WINDOW);
                let out = cmd
                    .output()
                    .map_err(|e| format!("가상환경 생성 실패: {e}"))?;
                if !out.status.success() {
                    return Err(format!(
                        "가상환경 생성에 실패했어요: {}",
                        String::from_utf8_lossy(&out.stderr)
                    ));
                }
            }
        }

        let run_pip = |args: &[&str]| -> Result<(), String> {
            let mut cmd = if let Some(ref uv_bin) = uv {
                let mut c = Command::new(uv_bin);
                c.arg("pip")
                    .arg("install")
                    .arg("--python")
                    .arg(&venv_py)
                    .args(args);
                c
            } else {
                let mut c = Command::new(&venv_py);
                c.args(["-m", "pip", "install"]).args(args);
                c
            };
            cmd.current_dir(&root);
            #[cfg(target_os = "windows")]
            cmd.creation_flags(CREATE_NO_WINDOW);
            let out = cmd
                .output()
                .map_err(|e| format!("패키지 설치 실행 실패: {e}"))?;
            if !out.status.success() {
                let stderr = String::from_utf8_lossy(&out.stderr);
                let tail: String = stderr.lines().rev().take(6).collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>().join(" | ");
                return Err(format!("패키지 설치 오류: {tail}"));
            }
            Ok(())
        };

        emit_voice_progress(
            &app_clone,
            "installing",
            if use_cuda {
                "PyTorch CUDA GPU 패키지 설치 중"
            } else {
                "PyTorch CPU 패키지 설치 중"
            },
            35,
            "최초 1회만 설치되며 약 2~4분 정도 걸릴 수 있어요...",
        );

        if use_cuda {
            run_pip(&[
                "torch",
                "torchaudio",
                "--index-url",
                "https://download.pytorch.org/whl/cu126",
            ])?;
        } else {
            run_pip(&["torch", "torchaudio"])?;
        }

        emit_voice_progress(
            &app_clone,
            "installing",
            "Qwen3-TTS 음성 복제 엔진 설치 중",
            72,
            "qwen-tts · soundfile · librosa 패키지를 설치하고 있어요...",
        );

        run_pip(&["-U", "qwen-tts", "soundfile", "librosa"])?;

        emit_voice_progress(
            &app_clone,
            "installing",
            "로컬 음성 서버 구성 중",
            90,
            "내장 음성 서버를 생성하고 동작을 검증하고 있어요...",
        );
        ensure_voice_server_script(&data_dir_owned)?;

        let mut verify = Command::new(&venv_py);
        verify.args(["-c", "import torch, soundfile, qwen_tts; print('OK')"]);
        #[cfg(target_os = "windows")]
        verify.creation_flags(CREATE_NO_WINDOW);
        let vout = verify
            .output()
            .map_err(|e| format!("설치 검증 실패: {e}"))?;
        if !vout.status.success() {
            return Err(format!(
                "Qwen3-TTS 로드 검증에 실패했어요: {}",
                String::from_utf8_lossy(&vout.stderr)
            ));
        }

        fs::write(root.join(".qwen_tts_ready"), b"ready")
            .map_err(|e| format!("설치 마커 기록 실패: {e}"))?;
        Ok(())
    })
    .await
    .map_err(|_| "음성 엔진 설치 작업이 중단되었어요.".to_string())?;

    if let Err(err) = install_res {
        emit_voice_progress(app, "error", "설치 실패", 0, &err);
        return Err(err);
    }

    emit_voice_progress(
        app,
        "starting",
        "로컬 AI 음성 서버 시작 중",
        96,
        "엔진을 깨우고 있어요...",
    );
    let status = start_local_voice_engine(data_dir, url).await?;
    emit_voice_progress(
        app,
        "done",
        "설치 완료",
        100,
        "로컬 AI 음성 복제 엔진(Qwen3-TTS)이 준비되었어요!",
    );
    Ok(status)
}

/// Native Windows audio file picker for selecting a voice cloning reference sample (.wav/.mp3/.m4a/.ogg/.flac)
pub fn pick_audio_file_dialog() -> Result<Option<String>, String> {
    #[cfg(target_os = "windows")]
    {
        let script = r#"
Add-Type -AssemblyName System.Windows.Forms
$dlg = New-Object System.Windows.Forms.OpenFileDialog
$dlg.Title = '목소리 복제용 참조 오디오 파일 선택 (3~15초 권장)'
$dlg.Filter = 'Audio Files (*.wav;*.mp3;*.m4a;*.flac;*.ogg)|*.wav;*.mp3;*.m4a;*.flac;*.ogg|All Files (*.*)|*.*'
if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
    Write-Output $dlg.FileName
}
"#;
        let out = Command::new("powershell")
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
        Err("이 환경에서는 파일 선택 창을 지원하지 않아요.".to_string())
    }
}

/// Create or update a Voice Sample profile (copies local audio file OR decodes recorded base64 audio into voice_samples/)
pub fn create_voice_sample(
    db: &Database,
    input: CreateVoiceSampleInput,
) -> Result<VoiceSample, String> {
    let name = input.name.trim().to_string();
    if name.is_empty() {
        return Err("목소리 프로필 이름을 입력해 주세요.".to_string());
    }
    let mode = match input.mode.trim().to_lowercase().as_str() {
        "custom" => "custom",
        "design" => "design",
        _ => "clone",
    };
    let id = input
        .id
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| Uuid::new_v4().to_string());

    let mut saved_ref_audio = String::new();
    let samples_dir = db.voice_samples_dir()?;

    if let Some(b64_raw) = input.audio_data_base64.filter(|s| !s.trim().is_empty()) {
        let payload = b64_raw
            .split_once(',')
            .map(|(_, p)| p)
            .unwrap_or(&b64_raw)
            .trim();
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(payload)
            .map_err(|_| "녹음된 오디오 데이터를 해석하지 못했어요.".to_string())?;
        let ext = input
            .audio_ext
            .as_deref()
            .map(|e| e.trim().trim_start_matches('.').to_ascii_lowercase())
            .filter(|e| matches!(e.as_str(), "wav" | "mp3" | "ogg" | "webm" | "m4a" | "flac"))
            .unwrap_or_else(|| "wav".to_string());
        let dest = samples_dir.join(format!("sample_{id}.{ext}"));
        fs::write(&dest, &bytes).map_err(|e| format!("녹음 오디오 저장 실패: {e}"))?;
        saved_ref_audio = dest.to_string_lossy().to_string();
    } else if let Some(src_raw) = input.source_audio_path.filter(|s| !s.trim().is_empty()) {
        let src = PathBuf::from(src_raw.trim());
        if !src.is_file() {
            return Err("선택한 참조 오디오 파일을 찾을 수 없어요.".to_string());
        }
        if src.starts_with(&samples_dir) {
            saved_ref_audio = src.to_string_lossy().to_string();
        } else {
            let ext = src
                .extension()
                .and_then(|e| e.to_str())
                .map(|s| s.to_ascii_lowercase())
                .filter(|e| matches!(e.as_str(), "wav" | "mp3" | "ogg" | "webm" | "m4a" | "flac"))
                .unwrap_or_else(|| "wav".to_string());
            let dest = samples_dir.join(format!("sample_{id}.{ext}"));
            fs::copy(&src, &dest).map_err(|e| format!("참조 오디오 복사 실패: {e}"))?;
            saved_ref_audio = dest.to_string_lossy().to_string();
        }
    } else if let Ok(existing) = db.get_voice_sample(&id) {
        saved_ref_audio = existing.ref_audio_path;
    }

    if mode == "clone" && saved_ref_audio.is_empty() {
        return Err("목소리 복제 모드에서는 3~15초 참조 오디오 파일이나 녹음이 필요해요.".to_string());
    }

    let ref_text = input.ref_text.unwrap_or_default().trim().to_string();
    let speaker = input
        .speaker
        .as_deref()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or("Sohee")
        .to_string();
    let instruct = input.instruct.unwrap_or_default().trim().to_string();
    let language = input
        .language
        .as_deref()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or("Korean")
        .to_string();

    db.upsert_voice_sample(
        &id,
        &name,
        mode,
        &saved_ref_audio,
        &ref_text,
        &speaker,
        &instruct,
        &language,
    )
}

pub async fn synthesize_voice(
    db_mutex: &Mutex<Database>,
    input: GenerateVoiceInput,
) -> Result<StudioVoice, String> {
    let text = input.text.trim().to_string();
    if text.is_empty() {
        return Err("음성으로 변환할 대사 텍스트를 입력해 주세요.".to_string());
    }

    let (data_dir, engine_url, default_size, sample_opt, studio_voices_dir) = {
        let db = db_mutex.lock().map_err(|_| "DB lock poisoned".to_string())?;
        let s = db.get_settings()?;
        let sample = input
            .sample_id
            .as_deref()
            .map(|id| id.trim())
            .filter(|id| !id.is_empty())
            .and_then(|id| db.get_voice_sample(id).ok());
        (
            db.data_dir.clone(),
            s.voice_engine_url,
            s.voice_model_size,
            sample,
            db.studio_voices_dir()?,
        )
    };

    // Ensure local AI voice engine is running
    let status = get_voice_engine_status(&data_dir, &engine_url).await;
    if !status.running {
        if status.installed {
            start_local_voice_engine(&data_dir, &engine_url).await?;
        } else {
            return Err("로컬 AI 음성 엔진(Qwen3-TTS)이 아직 설치되지 않았어요. 음성 스튜디오 상단에서 'AI 음성 엔진 설치'를 먼저 눌러주세요.".to_string());
        }
    }

    let mode = sample_opt
        .as_ref()
        .map(|s| s.mode.clone())
        .unwrap_or_else(|| input.mode.trim().to_lowercase());
    let mode = match mode.as_str() {
        "custom" => "custom".to_string(),
        "design" => "design".to_string(),
        _ => "clone".to_string(),
    };

    let model_size = input
        .model_size
        .as_deref()
        .map(|s| s.trim().to_lowercase())
        .filter(|s| s == "0.6b" || s == "1.7b")
        .unwrap_or_else(|| if default_size == "1.7b" { "1.7b".to_string() } else { "0.6b".to_string() });

    let ref_audio_path = input
        .ref_audio_path
        .as_deref()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| sample_opt.as_ref().map(|s| s.ref_audio_path.clone()))
        .unwrap_or_default();

    let ref_text = input
        .ref_text
        .as_deref()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| sample_opt.as_ref().map(|s| s.ref_text.clone()))
        .unwrap_or_default();

    let speaker = input
        .speaker
        .as_deref()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| sample_opt.as_ref().map(|s| s.speaker.clone()))
        .unwrap_or_else(|| "Sohee".to_string());

    let instruct = input
        .instruct
        .as_deref()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| sample_opt.as_ref().map(|s| s.instruct.clone()))
        .unwrap_or_default();

    let language = input
        .language
        .as_deref()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| sample_opt.as_ref().map(|s| s.language.clone()))
        .unwrap_or_else(|| "Korean".to_string());

    if mode == "clone" && (ref_audio_path.is_empty() || !Path::new(&ref_audio_path).is_file()) {
        return Err("목소리 복제를 위해 참조 오디오 샘플을 선택하거나 녹음해 주세요.".to_string());
    }

    let clip_id = Uuid::new_v4().to_string();
    let save_to_studio = input.save_to_studio.unwrap_or(true);
    let output_path = if save_to_studio {
        studio_voices_dir.join(format!("voice_{clip_id}.wav"))
    } else {
        std::env::temp_dir().join(format!("storychat_chat_tts_{clip_id}.wav"))
    };

    let base_url = engine_url.trim().trim_end_matches('/');
    let resp = voice_http_client()
        .post(format!("{base_url}/synthesize"))
        .json(&json!({
            "text": text,
            "mode": mode,
            "model_size": model_size,
            "language": language,
            "ref_audio_path": ref_audio_path,
            "ref_text": ref_text,
            "speaker": speaker,
            "instruct": instruct,
            "output_path": output_path.to_string_lossy(),
        }))
        .send()
        .await
        .map_err(|e| format!("로컬 AI 음성 서버 요청 실패: {e}"))?;

    let http_status = resp.status();
    let val: Value = resp
        .json()
        .await
        .map_err(|_| "로컬 AI 음성 서버 응답을 읽지 못했어요.".to_string())?;
    if !http_status.is_success() {
        let msg = val
            .get("error")
            .and_then(|v| v.as_str())
            .unwrap_or("음성 생성 중 오류가 발생했어요.");
        return Err(format!("AI 음성 생성 실패: {msg}"));
    }

    let duration_sec = val
        .get("duration_sec")
        .and_then(|v| v.as_f64())
        .unwrap_or(0.0);
    let model_variant = val
        .get("model_id")
        .and_then(|v| v.as_str())
        .unwrap_or(&model_size)
        .to_string();

    let sample_id = sample_opt
        .as_ref()
        .map(|s| s.id.clone())
        .unwrap_or_default();
    let sample_name = sample_opt
        .as_ref()
        .map(|s| s.name.clone())
        .unwrap_or_else(|| match mode.as_str() {
            "design" => "텍스트 보이스 디자인".to_string(),
            "custom" => speaker.clone(),
            _ => "직접 선택 샘플".to_string(),
        });

    if save_to_studio {
        let db = db_mutex.lock().map_err(|_| "DB lock poisoned".to_string())?;
        db.insert_studio_voice(
            &clip_id,
            &output_path.to_string_lossy(),
            &text,
            &mode,
            &model_variant,
            &sample_id,
            &sample_name,
            &speaker,
            &instruct,
            &language,
            duration_sec,
        )
    } else {
        Ok(StudioVoice {
            id: clip_id,
            file_path: output_path.to_string_lossy().to_string(),
            text,
            mode,
            model_variant,
            sample_id,
            sample_name,
            speaker,
            instruct,
            language,
            duration_sec,
            is_favorite: false,
            created_at: chrono::Utc::now().to_rfc3339(),
        })
    }
}

#[cfg(test)]
mod voice_tests {
    use super::*;

    #[test]
    fn voice_samples_and_studio_voices_db_lifecycle_works() {
        let dir = std::env::temp_dir().join(format!("storychat_voice_test_{}", Uuid::new_v4()));
        let db = Database::init(dir.clone()).unwrap();

        let src_wav = dir.join("ref.wav");
        fs::write(&src_wav, b"RIFFfakewav").unwrap();

        let sample = create_voice_sample(
            &db,
            CreateVoiceSampleInput {
                id: None,
                name: "강하린 목소리".to_string(),
                mode: "clone".to_string(),
                source_audio_path: Some(src_wav.to_string_lossy().to_string()),
                audio_data_base64: None,
                audio_ext: None,
                ref_text: Some("안녕, 오늘 바다 보러 갈래?".to_string()),
                speaker: None,
                instruct: None,
                language: Some("Korean".to_string()),
            },
        )
        .unwrap();
        assert_eq!(sample.name, "강하린 목소리");
        assert!(Path::new(&sample.ref_audio_path).is_file());

        let clip_wav = db.studio_voices_dir().unwrap().join("v1.wav");
        fs::write(&clip_wav, b"RIFFclip").unwrap();
        let clip = db
            .insert_studio_voice(
                "v1",
                &clip_wav.to_string_lossy(),
                "테스트 대사입니다.",
                "clone",
                "Qwen3-TTS-0.6B-Base",
                &sample.id,
                &sample.name,
                "",
                "",
                "Korean",
                2.5,
            )
            .unwrap();
        assert_eq!(clip.duration_sec, 2.5);
        assert!(db.toggle_studio_voice_favorite("v1").unwrap());
        assert_eq!(db.list_studio_voices().unwrap().len(), 1);

        db.delete_studio_voice("v1").unwrap();
        assert!(!clip_wav.exists());
        assert!(db.list_studio_voices().unwrap().is_empty());

        db.delete_voice_sample(&sample.id).unwrap();
        assert!(!Path::new(&sample.ref_audio_path).exists());
        assert!(db.list_voice_samples().unwrap().is_empty());

        let _ = fs::remove_dir_all(&dir);
    }
}
