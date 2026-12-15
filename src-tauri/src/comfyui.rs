use crate::models::{AppSettings, Book, ComfyUiStatus, ImageProgressPayload};
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use uuid::Uuid;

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
        Err(e) => {
            return ComfyUiStatus {
                available: false,
                url: base,
                message: format!("네트워크 초기화 실패: {e}"),
                checkpoints: Vec::new(),
            };
        }
    };

    let stats_url = format!("{base}/system_stats");
    match client.get(&stats_url).send().await {
        Ok(resp) if resp.status().is_success() => {
            let checkpoints = fetch_checkpoints(&client, &base).await;
            let msg = if checkpoints.is_empty() {
                "ComfyUI에 연결되었지만 설치된 모델(checkpoints)이 아직 없어요.".to_string()
            } else {
                format!(
                    "ComfyUI 연결 완료 · 사용 가능한 모델 {}개 발견",
                    checkpoints.len()
                )
            };
            ComfyUiStatus {
                available: true,
                url: base,
                message: msg,
                checkpoints,
            }
        }
        Ok(resp) => ComfyUiStatus {
            available: false,
            url: base,
            message: format!("ComfyUI 응답 오류 (HTTP {})", resp.status()),
            checkpoints: Vec::new(),
        },
        Err(_) => ComfyUiStatus {
            available: false,
            url: base,
            message: "ComfyUI가 실행 중이지 않거나 주소에 연결할 수 없어요.".to_string(),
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
    let base = normalize_base_url(&settings.comfyui_url);
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| format!("HTTP 클라이언트 생성 실패: {e}"))?;

    let _ = app.emit(
        "image-progress",
        ImageProgressPayload {
            book_id: book.id.clone(),
            message_id: message_id.map(|s| s.to_string()),
            status: "generating".to_string(),
            detail: "로컬 ComfyUI에 삽화 생성을 요청하고 있어요...".to_string(),
        },
    );

    let checkpoint = if !settings.comfyui_checkpoint.trim().is_empty() {
        settings.comfyui_checkpoint.trim().to_string()
    } else {
        let list = fetch_checkpoints(&client, &base).await;
        list.into_iter().next().ok_or_else(|| {
            "ComfyUI에 설치된 체크포인트 모델이 없어요. ComfyUI/models/checkpoints 폴더에 모델 파일을 넣고 설정에서 선택해 주세요.".to_string()
        })?
    };

    let positive_prompt = format!(
        "masterpiece, best quality, {}, {}",
        book.art_style.trim(),
        scene_prompt.trim()
    );
    let negative_prompt = if settings.comfyui_negative_prompt.trim().is_empty() {
        "lowres, bad anatomy, bad hands, text, watermark, signature, blurry, worst quality, low quality".to_string()
    } else {
        settings.comfyui_negative_prompt.trim().to_string()
    };

    let width = settings.comfyui_width.clamp(512, 1536);
    let height = settings.comfyui_height.clamp(512, 1536);
    let steps = settings.comfyui_steps.clamp(8, 60);
    let cfg = settings.comfyui_cfg.clamp(1.0, 15.0);

    // Deterministic-free 48-bit random seed from UUID v4
    let uuid_bytes = Uuid::new_v4();
    let b = uuid_bytes.as_bytes();
    let seed: u64 = u64::from_le_bytes([b[0], b[1], b[2], b[3], b[4], b[5], 0, 0]);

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
            "로컬 ComfyUI 서버에 연결할 수 없어요. ComfyUI가 켜져 있는지 확인해 주세요.".to_string()
        })?;

    if !queue_resp.status().is_success() {
        let body = queue_resp.text().await.unwrap_or_default();
        return Err(format!("ComfyUI 요청이 거부되었어요: {body}"));
    }

    let queue_json: Value = queue_resp
        .json()
        .await
        .map_err(|e| format!("ComfyUI 응답을 읽지 못했어요: {e}"))?;
    let prompt_id = queue_json
        .get("prompt_id")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "ComfyUI 작업 ID를 받지 못했어요.".to_string())?
        .to_string();

    let _ = app.emit(
        "image-progress",
        ImageProgressPayload {
            book_id: book.id.clone(),
            message_id: message_id.map(|s| s.to_string()),
            status: "generating".to_string(),
            detail: "내 PC 그래픽카드로 삽화를 그리는 중이에요...".to_string(),
        },
    );

    // Poll /history/{prompt_id} until output image is ready (up to 180s)
    let mut image_meta: Option<(String, String, String)> = None;
    for _ in 0..225 {
        tokio::time::sleep(Duration::from_millis(800)).await;
        let hist_url = format!("{base}/history/{prompt_id}");
        let Ok(resp) = client.get(&hist_url).send().await else {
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
                return Err("ComfyUI에서 이미지 생성 중 오류가 발생했어요. 모델이나 해상도를 확인해 주세요.".to_string());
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
        return Err("ComfyUI 이미지 생성 시간이 초과되었어요. 잠시 후 다시 시도해 주세요.".to_string());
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
        .map_err(|e| format!("생성된 이미지를 가져오지 못했어요: {e}"))?;

    if !view_resp.status().is_success() {
        return Err(format!("이미지 다운로드 오류 (HTTP {})", view_resp.status()));
    }

    let bytes = view_resp
        .bytes()
        .await
        .map_err(|e| format!("이미지 데이터 읽기 오류: {e}"))?;

    let ext = Path::new(&filename)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("png")
        .to_lowercase();
    let image_id = Uuid::new_v4().to_string();
    let dest_path = dest_images_dir.join(format!("{image_id}.{ext}"));

    fs::write(&dest_path, &bytes)
        .map_err(|e| format!("보관함에 이미지를 저장하지 못했어요: {e}"))?;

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
