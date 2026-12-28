use crate::comfyui::{
    abort_and_free_comfyui, cleanup_comfyui_temp_file, clear_cancel_flag, comfy_api_client,
    default_comfyui_dir, delete_comfyui_history_entry, ensure_local_art_engine_running,
    extract_zip_archive, fetch_checkpoints, is_cancel_requested, probe_comfyui_alive,
    upload_image_to_comfyui, ComfyInputCleanupGuard,
};
use crate::models::{AppSettings, FaceLockStatus, ImageProgressPayload, ModelDownloadProgressPayload};
use base64::Engine;
use serde_json::{json, Value};
use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use uuid::Uuid;

const IPADAPTER_REPO_ZIP: &str =
    "https://github.com/cubiq/ComfyUI_IPAdapter_plus/archive/refs/heads/main.zip";
const IPADAPTER_FACE_SDXL_URL: &str =
    "https://huggingface.co/h94/IP-Adapter/resolve/main/sdxl_models/ip-adapter-plus-face_sdxl_vit-h.safetensors";
const IPADAPTER_FACE_SDXL_FILE: &str = "ip-adapter-plus-face_sdxl_vit-h.safetensors";
const CLIP_VISION_VITH_URL: &str =
    "https://huggingface.co/h94/IP-Adapter/resolve/main/models/image_encoder/model.safetensors";
const CLIP_VISION_VITH_FILE: &str = "CLIP-ViT-H-14-laion2B-s32B-b79K.safetensors";

async fn comfy_has_node(client: &reqwest::Client, base: &str, node_class: &str) -> bool {
    let Ok(resp) = client
        .get(format!("{base}/object_info/{node_class}"))
        .send()
        .await
    else {
        return false;
    };
    if !resp.status().is_success() {
        return false;
    }
    let Ok(val) = resp.json::<Value>().await else {
        return false;
    };
    val.get(node_class).is_some()
}

fn find_file_in_dir_matching(dir: &Path, needles: &[&str]) -> Option<String> {
    let rd = fs::read_dir(dir).ok()?;
    for entry in rd.flatten() {
        let p = entry.path();
        if !p.is_file() {
            continue;
        }
        let Some(name) = p.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        let lower = name.to_lowercase();
        if needles.iter().any(|k| lower.contains(k)) {
            return Some(name.to_string());
        }
    }
    None
}

pub async fn get_face_lock_status(comfyui_url: &str) -> FaceLockStatus {
    let install_dir = default_comfyui_dir();
    let custom_nodes_dir = install_dir.join("custom_nodes");
    let node_dir_present = custom_nodes_dir.join("ComfyUI_IPAdapter_plus").is_dir()
        || custom_nodes_dir.join("ComfyUI_IPAdapter_plus-main").is_dir();

    let ipadapter_dir = install_dir.join("models").join("ipadapter");
    let clip_vision_dir = install_dir.join("models").join("clip_vision");

    let faceid_model = find_file_in_dir_matching(&ipadapter_dir, &["faceid", "plusv2"]);
    let ipadapter_face_model =
        find_file_in_dir_matching(&ipadapter_dir, &["plus-face", "plus_face", "face"]);
    let clip_vision_model =
        find_file_in_dir_matching(&clip_vision_dir, &["vit-h", "vit_h", "clip-vit"]);

    let mut live_faceid_node = false;
    let mut live_ipadapter_node = false;
    let client = comfy_api_client();

    if let Some(base) = probe_comfyui_alive(comfyui_url).await {
        live_faceid_node = comfy_has_node(client, &base, "IPAdapterUnifiedLoaderFaceID").await
            && comfy_has_node(client, &base, "IPAdapterFaceID").await;
        live_ipadapter_node = comfy_has_node(client, &base, "IPAdapterUnifiedLoader").await
            && comfy_has_node(client, &base, "IPAdapterAdvanced").await;
    }

    let node_installed = node_dir_present || live_faceid_node || live_ipadapter_node;
    let has_ip_model = ipadapter_face_model.is_some() || faceid_model.is_some();
    let has_clip = clip_vision_model.is_some();

    let (available, mode, message) = if live_faceid_node && faceid_model.is_some() && has_clip {
        (
            true,
            "faceid".to_string(),
            "FaceID Plus V2 활성 · 캐릭터 프로필 사진으로 얼굴을 정밀 고정해요.".to_string(),
        )
    } else if live_ipadapter_node && has_ip_model && has_clip {
        (
            true,
            "ipadapter_face".to_string(),
            "IP-Adapter Plus Face 활성 · 캐릭터 프로필 사진으로 얼굴을 일관되게 유지해요."
                .to_string(),
        )
    } else if node_installed && has_ip_model && has_clip {
        (
            true,
            if faceid_model.is_some() {
                "faceid".to_string()
            } else {
                "ipadapter_face".to_string()
            },
            "얼굴 고정 팩이 설치되어 있어요. ComfyUI가 재시작되면 자동으로 적용돼요.".to_string(),
        )
    } else {
        (
            false,
            "none".to_string(),
            "얼굴 고정 팩(IP-Adapter Face)을 설치하면 SDXL 장면에서 캐릭터 얼굴이 훨씬 정확하게 유지돼요."
                .to_string(),
        )
    };

    FaceLockStatus {
        available,
        mode,
        node_installed,
        ipadapter_model: ipadapter_face_model.or(faceid_model).unwrap_or_default(),
        clip_vision_model: clip_vision_model.unwrap_or_default(),
        message,
    }
}

async fn download_with_progress(
    app: &AppHandle,
    model_id: &str,
    file_name: &str,
    url: &str,
    dest: &Path,
    label: &str,
) -> Result<(), String> {
    if dest.is_file() {
        return Ok(());
    }
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("폴더 생성 실패: {e}"))?;
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(1800))
        .user_agent("StoryChat/0.7")
        .build()
        .map_err(|_| "다운로드 클라이언트 준비에 실패했어요.".to_string())?;

    let mut resp = client
        .get(url)
        .send()
        .await
        .map_err(|_| format!("{label} 다운로드 서버에 연결하지 못했어요."))?;
    if !resp.status().is_success() {
        return Err(format!("{label} 파일을 받지 못했어요 (HTTP {}).", resp.status()));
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
            .map_err(|_| "디스크 저장에 실패했어요. 용량을 확인해 주세요.".to_string())?;
        downloaded += chunk.len() as u64;
        let pct = if total > 0 {
            ((downloaded * 100) / total).min(100) as u8
        } else {
            0
        };
        if pct >= last_pct.saturating_add(2) || pct == 100 {
            last_pct = pct;
            let _ = app.emit(
                "model-download-progress",
                ModelDownloadProgressPayload {
                    model_id: model_id.to_string(),
                    file_name: file_name.to_string(),
                    status: "downloading".to_string(),
                    downloaded_bytes: downloaded,
                    total_bytes: total,
                    percent: pct,
                    detail: format!("{label} 내려받는 중... ({pct}%)"),
                },
            );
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

pub async fn install_face_lock_pack(
    app: &AppHandle,
    comfyui_url: &str,
) -> Result<FaceLockStatus, String> {
    let install_dir = default_comfyui_dir();
    let custom_nodes_dir = install_dir.join("custom_nodes");
    let target_node_dir = custom_nodes_dir.join("ComfyUI_IPAdapter_plus");

    if !target_node_dir.is_dir() {
        fs::create_dir_all(&custom_nodes_dir)
            .map_err(|_| "ComfyUI custom_nodes 폴더를 만들지 못했어요.".to_string())?;
        let zip_path = custom_nodes_dir.join("ComfyUI_IPAdapter_plus.zip");
        download_with_progress(
            app,
            "face-lock-pack",
            "ComfyUI_IPAdapter_plus",
            IPADAPTER_REPO_ZIP,
            &zip_path,
            "IP-Adapter 노드 팩",
        )
        .await?;

        let extract_tmp = custom_nodes_dir.join("_ipadapter_extract");
        let _ = fs::remove_dir_all(&extract_tmp);
        extract_zip_archive(&zip_path, &extract_tmp).await?;
        let _ = fs::remove_file(&zip_path);

        let extracted_root = fs::read_dir(&extract_tmp)
            .ok()
            .and_then(|mut rd| {
                rd.find_map(|e| {
                    let p = e.ok()?.path();
                    p.is_dir().then_some(p)
                })
            })
            .unwrap_or_else(|| extract_tmp.clone());

        if target_node_dir.exists() {
            let _ = fs::remove_dir_all(&target_node_dir);
        }
        fs::rename(&extracted_root, &target_node_dir)
            .map_err(|_| "IP-Adapter 노드 폴더를 옮기지 못했어요.".to_string())?;
        let _ = fs::remove_dir_all(&extract_tmp);
    }

    let ip_dest = install_dir
        .join("models")
        .join("ipadapter")
        .join(IPADAPTER_FACE_SDXL_FILE);
    download_with_progress(
        app,
        "face-lock-pack",
        IPADAPTER_FACE_SDXL_FILE,
        IPADAPTER_FACE_SDXL_URL,
        &ip_dest,
        "IP-Adapter Plus Face (SDXL)",
    )
    .await?;

    let clip_dest = install_dir
        .join("models")
        .join("clip_vision")
        .join(CLIP_VISION_VITH_FILE);
    download_with_progress(
        app,
        "face-lock-pack",
        CLIP_VISION_VITH_FILE,
        CLIP_VISION_VITH_URL,
        &clip_dest,
        "CLIP-ViT-H 비전 인코더",
    )
    .await?;

    let _ = app.emit(
        "model-download-progress",
        ModelDownloadProgressPayload {
            model_id: "face-lock-pack".to_string(),
            file_name: IPADAPTER_FACE_SDXL_FILE.to_string(),
            status: "done".to_string(),
            downloaded_bytes: 1,
            total_bytes: 1,
            percent: 100,
            detail: "얼굴 고정 팩 설치 완료! (ComfyUI를 한 번 재시작하면 바로 적용돼요)".to_string(),
        },
    );

    Ok(get_face_lock_status(comfyui_url).await)
}

/// Detect which Face Lock node pipeline the running ComfyUI server actually has loaded.
pub async fn detect_live_face_lock_mode(client: &reqwest::Client, base: &str) -> Option<&'static str> {
    let install_dir = default_comfyui_dir();
    let ip_dir = install_dir.join("models").join("ipadapter");
    let clip_dir = install_dir.join("models").join("clip_vision");
    let has_clip = find_file_in_dir_matching(&clip_dir, &["vit-h", "vit_h", "clip-vit"]).is_some();
    if !has_clip {
        return None;
    }

    let has_faceid_weight = find_file_in_dir_matching(&ip_dir, &["faceid", "plusv2"]).is_some();
    if has_faceid_weight
        && comfy_has_node(client, base, "IPAdapterUnifiedLoaderFaceID").await
        && comfy_has_node(client, base, "IPAdapterFaceID").await
    {
        return Some("faceid");
    }

    let has_plus_face =
        find_file_in_dir_matching(&ip_dir, &["plus-face", "plus_face", "face"]).is_some();
    if has_plus_face
        && comfy_has_node(client, base, "IPAdapterUnifiedLoader").await
        && comfy_has_node(client, base, "IPAdapterAdvanced").await
    {
        return Some("ipadapter_face");
    }

    None
}

/// Splice an IP-Adapter Face or FaceID Plus V2 chain into an SDXL ComfyUI workflow graph
/// between the model loader (node "4" or LoRA node "10") and KSampler node "3".
pub fn apply_face_lock_to_workflow(
    workflow: &mut Value,
    uploaded_ref_image: &str,
    mode: &str,
    strength: f64,
) -> Result<(), String> {
    let weight = strength.clamp(0.15, 1.0);
    let current_model_src = workflow
        .pointer("/3/inputs/model")
        .cloned()
        .ok_or_else(|| "워크플로우에서 KSampler 모델 연결을 찾지 못했어요.".to_string())?;

    let Some(map) = workflow.as_object_mut() else {
        return Err("잘못된 워크플로우 형식이에요.".to_string());
    };

    map.insert(
        "20".to_string(),
        json!({
            "class_type": "LoadImage",
            "inputs": {
                "image": uploaded_ref_image
            }
        }),
    );

    if mode == "faceid" {
        map.insert(
            "21".to_string(),
            json!({
                "class_type": "IPAdapterUnifiedLoaderFaceID",
                "inputs": {
                    "model": current_model_src,
                    "preset": "FACEID PLUS V2",
                    "lora_strength": (weight * 0.85).clamp(0.2, 0.85),
                    "provider": "CPU"
                }
            }),
        );
        map.insert(
            "22".to_string(),
            json!({
                "class_type": "IPAdapterFaceID",
                "inputs": {
                    "model": ["21", 0],
                    "ipadapter": ["21", 1],
                    "image": ["20", 0],
                    "weight": weight,
                    "weight_faceidv2": (weight * 1.15).clamp(0.3, 1.2),
                    "weight_type": "linear",
                    "combine_embeds": "concat",
                    "start_at": 0.0,
                    "end_at": 0.88,
                    "embeds_scaling": "V only"
                }
            }),
        );
    } else {
        map.insert(
            "21".to_string(),
            json!({
                "class_type": "IPAdapterUnifiedLoader",
                "inputs": {
                    "model": current_model_src,
                    "preset": "PLUS FACE (portraits)"
                }
            }),
        );
        map.insert(
            "22".to_string(),
            json!({
                "class_type": "IPAdapterAdvanced",
                "inputs": {
                    "model": ["21", 0],
                    "ipadapter": ["21", 1],
                    "image": ["20", 0],
                    "weight": weight,
                    "weight_type": "linear",
                    "combine_embeds": "concat",
                    "start_at": 0.0,
                    "end_at": 0.85,
                    "embeds_scaling": "V only"
                }
            }),
        );
    }

    if let Some(sampler_inputs) = map
        .get_mut("3")
        .and_then(|n| n.get_mut("inputs"))
        .and_then(|i| i.as_object_mut())
    {
        sampler_inputs.insert("model".to_string(), json!(["22", 0]));
    }
    Ok(())
}

/// Optional reference image path & strength passed into ComfyUI scene generation.
#[derive(Debug, Clone)]
pub struct FaceLockRef {
    pub image_path: PathBuf,
    pub strength: f64,
}

// ---------------------------------------------------------------------------
// Step 6: Img2Img / Brush Inpainting / 2x Hires Upscale (100% Built-in ComfyUI Nodes)
// ---------------------------------------------------------------------------

pub fn compute_upscale_dimensions(orig_w: u32, orig_h: u32, scale_factor: f64) -> (u32, u32) {
    let factor = scale_factor.clamp(1.25, 2.5);
    let mut w = ((orig_w as f64) * factor).round() as u32;
    let mut h = ((orig_h as f64) * factor).round() as u32;
    let max_dim = 2048u32;
    if w > max_dim || h > max_dim {
        let ratio = (max_dim as f64) / (w.max(h) as f64);
        w = ((w as f64) * ratio).round() as u32;
        h = ((h as f64) * ratio).round() as u32;
    }
    w = ((w.max(512) + 4) / 8) * 8;
    h = ((h.max(512) + 4) / 8) * 8;
    (w, h)
}

pub fn build_edit_workflow(
    mode: &str,
    checkpoint: &str,
    positive_prompt: &str,
    negative_prompt: &str,
    uploaded_source: &str,
    uploaded_mask: Option<&str>,
    orig_dims: (u32, u32),
    scale_factor: f64,
    denoise: f64,
    steps: i64,
    cfg: f64,
    seed: u64,
) -> Result<(Value, u32, u32), String> {
    let clamped_denoise = denoise.clamp(0.12, 0.95);
    let clamped_steps = steps.clamp(10, 50);
    let clamped_cfg = cfg.clamp(1.5, 14.0);

    let mut wf = json!({
        "4": {
            "class_type": "CheckpointLoaderSimple",
            "inputs": { "ckpt_name": checkpoint }
        },
        "6": {
            "class_type": "CLIPTextEncode",
            "inputs": { "text": positive_prompt, "clip": ["4", 1] }
        },
        "7": {
            "class_type": "CLIPTextEncode",
            "inputs": { "text": negative_prompt, "clip": ["4", 1] }
        },
        "20": {
            "class_type": "LoadImage",
            "inputs": { "image": uploaded_source }
        },
        "8": {
            "class_type": "VAEDecode",
            "inputs": { "samples": ["3", 0], "vae": ["4", 2] }
        },
        "9": {
            "class_type": "SaveImage",
            "inputs": { "filename_prefix": "StoryChat_Edit", "images": ["8", 0] }
        }
    });

    match mode {
        "inpaint" => {
            let mask_name = uploaded_mask
                .filter(|s| !s.trim().is_empty())
                .ok_or_else(|| "수정할 영역을 브러시로 먼저 칠해 주세요.".to_string())?;
            wf["21"] = json!({
                "class_type": "LoadImage",
                "inputs": { "image": mask_name }
            });
            wf["22"] = json!({
                "class_type": "ImageToMask",
                "inputs": { "image": ["21", 0], "channel": "red" }
            });
            wf["23"] = json!({
                "class_type": "VAEEncodeForInpaint",
                "inputs": {
                    "pixels": ["20", 0],
                    "vae": ["4", 2],
                    "mask": ["22", 0],
                    "grow_mask_by": 10
                }
            });
            wf["3"] = json!({
                "class_type": "KSampler",
                "inputs": {
                    "seed": seed,
                    "steps": clamped_steps,
                    "cfg": clamped_cfg,
                    "sampler_name": "dpmpp_2m",
                    "scheduler": "karras",
                    "denoise": clamped_denoise,
                    "model": ["4", 0],
                    "positive": ["6", 0],
                    "negative": ["7", 0],
                    "latent_image": ["23", 0]
                }
            });
            Ok((wf, orig_dims.0, orig_dims.1))
        }
        "upscale" => {
            let (tw, th) = compute_upscale_dimensions(orig_dims.0, orig_dims.1, scale_factor);
            wf["21"] = json!({
                "class_type": "ImageScale",
                "inputs": {
                    "image": ["20", 0],
                    "upscale_method": "lanczos",
                    "width": tw,
                    "height": th,
                    "crop": "disabled"
                }
            });
            wf["22"] = json!({
                "class_type": "VAEEncode",
                "inputs": { "pixels": ["21", 0], "vae": ["4", 2] }
            });
            wf["3"] = json!({
                "class_type": "KSampler",
                "inputs": {
                    "seed": seed,
                    "steps": clamped_steps.min(22),
                    "cfg": clamped_cfg.min(7.0),
                    "sampler_name": "dpmpp_2m",
                    "scheduler": "karras",
                    "denoise": clamped_denoise.clamp(0.15, 0.48),
                    "model": ["4", 0],
                    "positive": ["6", 0],
                    "negative": ["7", 0],
                    "latent_image": ["22", 0]
                }
            });
            Ok((wf, tw, th))
        }
        _ => {
            // img2img
            wf["21"] = json!({
                "class_type": "VAEEncode",
                "inputs": { "pixels": ["20", 0], "vae": ["4", 2] }
            });
            wf["3"] = json!({
                "class_type": "KSampler",
                "inputs": {
                    "seed": seed,
                    "steps": clamped_steps,
                    "cfg": clamped_cfg,
                    "sampler_name": "dpmpp_2m",
                    "scheduler": "karras",
                    "denoise": clamped_denoise,
                    "model": ["4", 0],
                    "positive": ["6", 0],
                    "negative": ["7", 0],
                    "latent_image": ["21", 0]
                }
            });
            Ok((wf, orig_dims.0, orig_dims.1))
        }
    }
}

pub async fn edit_image_via_comfyui(
    app: &AppHandle,
    settings: &AppSettings,
    book_id_tag: &str,
    source_path: &Path,
    dest_dir: &Path,
    mode: &str,
    prompt: &str,
    negative_prompt: &str,
    denoise: f64,
    mask_data_url: Option<&str>,
    scale_factor: f64,
    preferred_checkpoint: Option<&str>,
) -> Result<(String, PathBuf, i64, i64, String), String> {
    if !source_path.is_file() {
        return Err("원본 이미지 파일을 찾지 못했어요.".to_string());
    }
    let _device = crate::local_llm::reserve_for_comfyui().await;
    let base = ensure_local_art_engine_running(app, &settings.comfyui_url, book_id_tag, None).await?;
    let client = comfy_api_client();

    let checkpoints = fetch_checkpoints(client, &base).await;
    let is_valid_sdxl = |name: &str| {
        let lower = name.to_lowercase();
        !name.trim().is_empty()
            && !lower.contains("krea")
            && !lower.contains("gonzalomo")
            && !lower.contains("ltxv")
            && !lower.contains("wan2")
            && checkpoints.iter().any(|c| c.eq_ignore_ascii_case(name))
    };

    let checkpoint = preferred_checkpoint
        .filter(|c| is_valid_sdxl(c))
        .map(|s| s.to_string())
        .or_else(|| {
            if is_valid_sdxl(&settings.comfyui_checkpoint) {
                Some(settings.comfyui_checkpoint.clone())
            } else {
                None
            }
        })
        .or_else(|| {
            checkpoints
                .iter()
                .find(|c| is_valid_sdxl(c))
                .cloned()
        })
        .ok_or_else(|| {
            "Img2Img · 부분 수정 · 업스케일은 SDXL 체크포인트가 필요해요 (예: RealVisXL, Hassaku XL, Animagine XL).".to_string()
        })?;

    let orig_dims = image::image_dimensions(source_path).unwrap_or((768, 1024));
    let mode_label = match mode {
        "inpaint" => "브러시로 칠한 영역을 자연스럽게 수정하는 중이에요...",
        "upscale" => "이미지를 고화질로 업스케일하고 있어요...",
        _ => "원본 구도를 살려 새 분위기로 변형하고 있어요...",
    };
    let _ = app.emit(
        "image-progress",
        ImageProgressPayload {
            book_id: book_id_tag.to_string(),
            message_id: None,
            status: "generating".to_string(),
            detail: mode_label.to_string(),
        },
    );

    let uploaded_source = upload_image_to_comfyui(client, &base, source_path).await?;
    let _src_guard = ComfyInputCleanupGuard::new(uploaded_source.clone());

    let mut _mask_guard: Option<ComfyInputCleanupGuard> = None;
    let mut uploaded_mask_name: Option<String> = None;
    if mode == "inpaint" {
        let raw_url = mask_data_url
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .ok_or_else(|| "수정할 영역을 브러시로 먼저 칠해 주세요.".to_string())?;
        let b64 = raw_url
            .split_once("base64,")
            .map(|(_, rest)| rest)
            .unwrap_or(raw_url);
        let mask_bytes = base64::engine::general_purpose::STANDARD
            .decode(b64)
            .map_err(|_| "마스크 데이터를 해석하지 못했어요.".to_string())?;
        let tmp_mask = std::env::temp_dir().join(format!("storychat_mask_{}.png", Uuid::new_v4()));
        fs::write(&tmp_mask, &mask_bytes)
            .map_err(|_| "임시 마스크 파일을 만들지 못했어요.".to_string())?;
        let up_res = upload_image_to_comfyui(client, &base, &tmp_mask).await;
        let _ = fs::remove_file(&tmp_mask);
        let up_mask = up_res?;
        _mask_guard = Some(ComfyInputCleanupGuard::new(up_mask.clone()));
        uploaded_mask_name = Some(up_mask);
    }

    let pos = if prompt.trim().is_empty() {
        "masterpiece, best quality, sharp details, crisp focus".to_string()
    } else {
        format!("masterpiece, best quality, {}", prompt.trim())
    };
    let neg = if negative_prompt.trim().is_empty() {
        "lowres, bad anatomy, bad hands, text, watermark, signature, blurry, worst quality, low quality".to_string()
    } else {
        negative_prompt.trim().to_string()
    };

    let uuid_bytes = Uuid::new_v4();
    let b = uuid_bytes.as_bytes();
    let seed = u64::from_le_bytes([b[0], b[1], b[2], b[3], b[4], b[5], 0, 0]);

    let (workflow, out_w, out_h) = build_edit_workflow(
        mode,
        &checkpoint,
        &pos,
        &neg,
        &uploaded_source,
        uploaded_mask_name.as_deref(),
        orig_dims,
        scale_factor,
        denoise,
        settings.comfyui_steps,
        settings.comfyui_cfg,
        seed,
    )?;

    let client_id = Uuid::new_v4().to_string();
    let queue_resp = client
        .post(format!("{base}/prompt"))
        .json(&json!({ "prompt": workflow, "client_id": client_id }))
        .send()
        .await
        .map_err(|_| "ComfyUI에 편집 요청을 보내지 못했어요.".to_string())?;
    if !queue_resp.status().is_success() {
        return Err("이미지 편집 워크플로우 실행에 실패했어요. SDXL 모델 상태를 확인해 주세요.".to_string());
    }
    let q_json: Value = queue_resp
        .json()
        .await
        .map_err(|_| "ComfyUI 응답을 확인하지 못했어요.".to_string())?;
    let prompt_id = q_json
        .get("prompt_id")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "편집 작업을 시작하지 못했어요.".to_string())?
        .to_string();

    clear_cancel_flag();
    let mut image_meta: Option<(String, String, String)> = None;
    for _ in 0..450 {
        if is_cancel_requested() {
            abort_and_free_comfyui(client, &base, Some(&prompt_id), true).await;
            return Err("이미지 편집을 중지하고 GPU·메모리를 비웠어요.".to_string());
        }
        tokio::time::sleep(Duration::from_millis(800)).await;
        if is_cancel_requested() {
            abort_and_free_comfyui(client, &base, Some(&prompt_id), true).await;
            return Err("이미지 편집을 중지하고 GPU·메모리를 비웠어요.".to_string());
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
        if entry.pointer("/status/status_str").and_then(|v| v.as_str()) == Some("error") {
            abort_and_free_comfyui(client, &base, Some(&prompt_id), true).await;
            return Err("이미지 편집 중 오류가 발생해 작업을 중지하고 GPU·메모리를 정리했어요.".to_string());
        }
        if let Some(outputs) = entry.get("outputs").and_then(|v| v.as_object()) {
            for (_nid, nout) in outputs {
                if let Some(first) = nout.get("images").and_then(|v| v.as_array()).and_then(|a| a.first()) {
                    let fname = first.get("filename").and_then(|v| v.as_str()).unwrap_or("").to_string();
                    let sub = first.get("subfolder").and_then(|v| v.as_str()).unwrap_or("").to_string();
                    let itype = first.get("type").and_then(|v| v.as_str()).unwrap_or("output").to_string();
                    if !fname.is_empty() {
                        image_meta = Some((fname, sub, itype));
                        break;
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
        return Err("이미지 편집 시간이 초과되어 강제 중단하고 GPU·메모리를 비웠어요.".to_string());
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
        .map_err(|_| "완성된 편집 이미지를 불러오지 못했어요.".to_string())?;
    let bytes = view_resp
        .bytes()
        .await
        .map_err(|_| "편집 이미지 데이터를 읽지 못했어요.".to_string())?;

    let ext = Path::new(&filename)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("png")
        .to_lowercase();
    let image_id = Uuid::new_v4().to_string();
    let dest_path = dest_dir.join(format!("{image_id}.{ext}"));
    fs::write(&dest_path, &bytes).map_err(|_| "편집된 이미지를 저장하지 못했어요.".to_string())?;

    cleanup_comfyui_temp_file(&img_type, &subfolder, &filename);
    delete_comfyui_history_entry(client, &base, &prompt_id).await;

    let _ = app.emit(
        "image-progress",
        ImageProgressPayload {
            book_id: book_id_tag.to_string(),
            message_id: None,
            status: "done".to_string(),
            detail: "편집된 이미지가 저장되었어요.".to_string(),
        },
    );

    Ok((image_id, dest_path, out_w as i64, out_h as i64, checkpoint))
}

#[cfg(test)]
mod face_lock_tests {
    use super::*;

    #[test]
    fn edit_workflows_build_img2img_inpaint_and_upscale_cleanly() {
        let (wf_i2i, w1, h1) = build_edit_workflow(
            "img2img",
            "realvis.safetensors",
            "red dress",
            "blurry",
            "src.png",
            None,
            (768, 1024),
            2.0,
            0.55,
            24,
            6.5,
            42,
        )
        .unwrap();
        assert_eq!((w1, h1), (768, 1024));
        assert_eq!(wf_i2i["21"]["class_type"], "VAEEncode");
        assert_eq!(wf_i2i["3"]["inputs"]["denoise"], json!(0.55));

        let (wf_inp, _, _) = build_edit_workflow(
            "inpaint",
            "realvis.safetensors",
            "blue hat",
            "blurry",
            "src.png",
            Some("mask.png"),
            (768, 1024),
            2.0,
            0.7,
            24,
            6.5,
            42,
        )
        .unwrap();
        assert_eq!(wf_inp["22"]["class_type"], "ImageToMask");
        assert_eq!(wf_inp["23"]["class_type"], "VAEEncodeForInpaint");
        assert_eq!(wf_inp["3"]["inputs"]["latent_image"], json!(["23", 0]));

        let (wf_up, w3, h3) = build_edit_workflow(
            "upscale",
            "realvis.safetensors",
            "crisp details",
            "blurry",
            "src.png",
            None,
            (1024, 1536),
            2.0,
            0.3,
            24,
            6.5,
            42,
        )
        .unwrap();
        assert!(w3 <= 2048 && h3 <= 2048);
        assert_eq!(w3 % 8, 0);
        assert_eq!(h3 % 8, 0);
        assert_eq!(wf_up["21"]["class_type"], "ImageScale");
    }

    #[test]
    fn splices_ipadapter_face_and_faceid_into_sdxl_workflow() {
        let mut wf = json!({
            "3": { "class_type": "KSampler", "inputs": { "model": ["10", 0], "positive": ["6", 0], "negative": ["7", 0], "latent_image": ["5", 0] } },
            "4": { "class_type": "CheckpointLoaderSimple", "inputs": { "ckpt_name": "hassaku.safetensors" } },
            "10": { "class_type": "LoraLoader", "inputs": { "model": ["4", 0], "clip": ["4", 1] } }
        });
        apply_face_lock_to_workflow(&mut wf, "storychat_ref_1.png", "ipadapter_face", 0.65).unwrap();
        assert_eq!(wf["20"]["class_type"], "LoadImage");
        assert_eq!(wf["21"]["class_type"], "IPAdapterUnifiedLoader");
        assert_eq!(wf["21"]["inputs"]["model"], json!(["10", 0]));
        assert_eq!(wf["22"]["class_type"], "IPAdapterAdvanced");
        assert_eq!(wf["3"]["inputs"]["model"], json!(["22", 0]));

        let mut wf2 = json!({
            "3": { "class_type": "KSampler", "inputs": { "model": ["4", 0] } },
            "4": { "class_type": "CheckpointLoaderSimple", "inputs": { "ckpt_name": "realvis.safetensors" } }
        });
        apply_face_lock_to_workflow(&mut wf2, "storychat_ref_2.png", "faceid", 0.7).unwrap();
        assert_eq!(wf2["21"]["class_type"], "IPAdapterUnifiedLoaderFaceID");
        assert_eq!(wf2["22"]["class_type"], "IPAdapterFaceID");
        assert_eq!(wf2["3"]["inputs"]["model"], json!(["22", 0]));
    }
}
