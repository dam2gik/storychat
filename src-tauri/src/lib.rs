mod agy;
mod backup;
mod comfyui;
mod comfyui_ext;
mod db;
mod export;
mod gdrive_sync;
mod llm;
mod local_llm;
mod lorebook;
mod models;
mod story_helpers;
mod updater;
mod voice_tts;

use db::Database;
use models::{
    AgyStatus, AnimateImageInput, AnimateImageResult, AppSettings, BackupEntry, BackupResult,
    Book, CharacterProfile, ChatTurnResult, ComfyUiStatus, CreateBookInput, CreateVoiceSampleInput,
    EditImageInput, EditImageResult, EmbeddedPromptEngineStatus, EngineDiagnostics,
    EnhancedStudioPrompt, ExportImagesResult, ExportResult, FaceLockStatus,
    GenerateStudioImageInput, GenerateVoiceInput, GoogleDriveDetectedFolder,
    GoogleDriveOAuthResult, GoogleDriveRemoteFolder, GoogleDriveSyncResult, LibraryImage,
    LlmStatus, LocalArtEngineStatus, LorebookEntry, Message, RestoreResult, SaveSettingsInput,
    StoryIdea, StudioGenerationParams, StudioImage, StudioVoice, ThemeSuggestion, UpdateBookInput,
    UpdateInfo, UpsertCharacterInput, UpsertLorebookEntryInput, VoiceEngineStatus, VoiceSample,
    Work,
};
use story_helpers::{
    build_scene_character_consistency, character_matches_text, enrich_book_with_character_sheets,
    ensure_gender_in_visual_design, portrait_subject_tag, protagonist_present_in_scene,
};
#[cfg(test)]
use story_helpers::sanitize_character_visual_design;

fn enrich_book_with_lore_and_affinity(
    raw_book: &Book,
    chars: &[CharacterProfile],
    lore_entries: &[LorebookEntry],
    recent_messages: &[Message],
    current_input: &str,
) -> Book {
    let mut enriched = enrich_book_with_character_sheets(raw_book, chars);
    let appendix = lorebook::build_lorebook_and_affinity_context(
        lore_entries,
        chars,
        recent_messages,
        current_input,
    );
    if !appendix.is_empty() {
        if enriched.story_memory.trim().is_empty() {
            enriched.story_memory = appendix;
        } else {
            enriched.story_memory = format!("{}\n\n{}", enriched.story_memory.trim(), appendix);
        }
    }
    enriched
}

fn resolve_chat_provider<'a>(book: Option<&'a Book>, settings: &'a AppSettings) -> &'a str {
    book.and_then(|b| b.chat_provider.as_deref())
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or(settings.chat_provider.as_str())
}

fn settings_for_embedded_llm(
    settings: &AppSettings,
    embedded_url: &str,
    model_name: &str,
) -> AppSettings {
    let mut cloned = settings.clone();
    cloned.llm_base_url = embedded_url.to_string();
    cloned.llm_api_key = String::new();
    cloned.llm_model = model_name.to_string();
    cloned
}

async fn embedded_session(
    data_dir: &std::path::Path,
    settings: &AppSettings,
    chat: bool,
) -> Result<(AppSettings, local_llm::DeviceGuard), String> {
    let preset = local_llm::resolve_effective_preset(&settings.performance_preset, data_dir);
    let (url, model, guard) = local_llm::ensure_running_chat(
        data_dir,
        Some(&settings.llm_models_dir),
        Some(&settings.embedded_chat_model),
        settings.embedded_llm_gpu,
        &preset,
        chat,
    ).await?;
    let mut embedded = settings_for_embedded_llm(settings, &url, &model);
    embedded.performance_preset = preset;
    Ok((embedded, guard))
}

/// Fill missing local choices after saving the narrative. External assistance and
/// external summaries stay opt-in, even when a local model omits its metadata.
fn spawn_support_after_turn(
    app: AppHandle,
    settings: AppSettings,
    book: Book,
    assistant_message_id: String,
    initial_choices: Vec<String>,
) {
    let local = !settings.gemini_support_enabled;
    if local
        && (!initial_choices.is_empty()
            || resolve_chat_provider(Some(&book), &settings) != "embedded")
    {
        return;
    }
    tauri::async_runtime::spawn(async move {
        let (messages, data_dir) = {
            let state = app.state::<AppState>();
            let Ok(db) = state.db.lock() else {
                return;
            };
            (
                db.list_messages(&book.id).unwrap_or_default(),
                db.data_dir.clone(),
            )
        };
        if messages.last().map(|m| &m.id) != Some(&assistant_message_id) {
            return;
        }
        let choices = if local {
            let Ok((embedded, _guard)) = embedded_session(&data_dir, &settings, false).await else {
                return;
            };
            llm::generate_fresh_choices(&embedded, &book, &messages, &initial_choices).await
        } else {
            match agy::generate_fresh_choices(&settings, &book, &messages, &initial_choices).await {
                Ok(c) => Ok(c),
                Err(_)
                    if initial_choices.is_empty()
                        && resolve_chat_provider(Some(&book), &settings) == "embedded" =>
                {
                    let Ok((embedded, _guard)) =
                        embedded_session(&data_dir, &settings, false).await
                    else {
                        return;
                    };
                    llm::generate_fresh_choices(&embedded, &book, &messages, &initial_choices).await
                }
                Err(e) => Err(e),
            }
        };
        if let Ok(fresh_choices) = choices {
            if !fresh_choices.is_empty() {
                let saved_ok = {
                    let state = app.state::<AppState>();
                    let Ok(db) = state.db.lock() else {
                        return;
                    };
                    db.update_message_choices(&assistant_message_id, &fresh_choices)
                        .is_ok()
                };
                if saved_ok {
                    let _ = app.emit(
                        "message-choices-updated",
                        models::MessageChoicesUpdatedPayload {
                            book_id: book.id.clone(),
                            message_id: assistant_message_id.clone(),
                            choices: fresh_choices,
                        },
                    );
                }
            }
        }

        if local {
            return;
        }
        // 2) Update long-term story memory every 2 assistant turns
        let ai_turns = messages.iter().filter(|m| m.role == "assistant").count();
        if ai_turns >= 2 && (ai_turns % 2 == 0 || book.story_memory.trim().is_empty()) {
            if let Ok(summary) = agy::summarize_story_memory(&settings, &book, &messages).await {
                let state = app.state::<AppState>();
                if let Ok(db) = state.db.lock() {
                    let _ = db.update_book_story_memory(&book.id, &summary);
                };
            }
        }
    });
}

use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State};

pub struct AppState {
    pub db: Mutex<Database>,
}

fn resolve_data_dir(app: &AppHandle) -> PathBuf {
    app.path()
        .app_data_dir()
        .unwrap_or_else(|_| {
            dirs::data_local_dir()
                .unwrap_or_else(|| PathBuf::from("."))
                .join("StoryChat")
        })
}

#[tauri::command]
async fn check_agy_status(state: State<'_, AppState>) -> Result<AgyStatus, String> {
    let agy_path = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        db.get_settings()?.agy_path
    };
    Ok(agy::check_agy_status(&agy_path).await)
}

#[tauri::command]
async fn check_comfyui_status(url: String) -> Result<ComfyUiStatus, String> {
    Ok(comfyui::check_comfyui_status(&url).await)
}

#[tauri::command]
async fn check_llm_status(base_url: String, api_key: String) -> Result<LlmStatus, String> {
    Ok(llm::check_llm_status(&base_url, &api_key).await)
}

#[tauri::command]
async fn get_local_art_engine_status(
    state: State<'_, AppState>,
) -> Result<LocalArtEngineStatus, String> {
    let url = {
        let db = state
            .db
            .lock()
            .map_err(|_| "잠시 저장소에 접근할 수 없어요.".to_string())?;
        db.get_settings()?.comfyui_url
    };
    Ok(comfyui::get_local_art_engine_status(&url).await)
}

#[tauri::command]
async fn start_local_art_engine(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<LocalArtEngineStatus, String> {
    let url = {
        let db = state
            .db
            .lock()
            .map_err(|_| "잠시 저장소에 접근할 수 없어요.".to_string())?;
        db.get_settings()?.comfyui_url
    };
    let st = comfyui::start_local_art_engine(&url).await?;
    let _ = app.emit("local-art-engine-status", &st);
    Ok(st)
}

#[tauri::command]
async fn install_local_art_engine(app: AppHandle) -> Result<LocalArtEngineStatus, String> {
    comfyui::install_local_art_engine(&app).await
}

#[tauri::command]
async fn get_hardware_profile(
    state: State<'_, AppState>,
) -> Result<models::HardwareProfile, String> {
    let data_dir = {
        let db = state
            .db
            .lock()
            .map_err(|_| "잠시 저장소에 접근할 수 없어요.".to_string())?;
        db.data_dir.clone()
    };
    tokio::task::spawn_blocking(move || local_llm::detect_hardware_profile(&data_dir))
        .await
        .map_err(|_| "하드웨어 사양을 확인하지 못했어요.".to_string())
}

#[tauri::command]
async fn get_embedded_prompt_engine_status(
    state: State<'_, AppState>,
) -> Result<EmbeddedPromptEngineStatus, String> {
    let (data_dir, custom_dir) = {
        let db = state
            .db
            .lock()
            .map_err(|_| "잠시 저장소에 접근할 수 없어요.".to_string())?;
        let dir = db.get_settings().map(|s| s.llm_models_dir).unwrap_or_default();
        (db.data_dir.clone(), dir)
    };
    Ok(local_llm::get_status(&data_dir, Some(&custom_dir)).await)
}

#[tauri::command]
async fn install_embedded_prompt_engine(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<EmbeddedPromptEngineStatus, String> {
    let (data_dir, custom_dir) = {
        let db = state
            .db
            .lock()
            .map_err(|_| "잠시 저장소에 접근할 수 없어요.".to_string())?;
        let dir = db.get_settings().map(|s| s.llm_models_dir).unwrap_or_default();
        (db.data_dir.clone(), dir)
    };
    local_llm::install_embedded_prompt_engine(&app, &data_dir, Some(&custom_dir)).await
}

#[tauri::command]
async fn download_embedded_llm_model(
    app: AppHandle,
    state: State<'_, AppState>,
    model_id: String,
    download_url: String,
    file_name: String,
) -> Result<String, String> {
    let (data_dir, custom_dir) = {
        let db = state
            .db
            .lock()
            .map_err(|_| "잠시 저장소에 접근할 수 없어요.".to_string())?;
        let dir = db.get_settings().map(|s| s.llm_models_dir).unwrap_or_default();
        (db.data_dir.clone(), dir)
    };
    local_llm::download_gguf_model(
        &app,
        &data_dir,
        Some(&custom_dir),
        &model_id,
        &download_url,
        &file_name,
    )
    .await
}

#[tauri::command]
fn delete_embedded_llm_model(
    state: State<'_, AppState>,
    file_name: String,
) -> Result<(), String> {
    let (data_dir, custom_dir) = {
        let db = state
            .db
            .lock()
            .map_err(|_| "잠시 저장소에 접근할 수 없어요.".to_string())?;
        let dir = db.get_settings().map(|s| s.llm_models_dir).unwrap_or_default();
        (db.data_dir.clone(), dir)
    };
    local_llm::delete_gguf_model(&data_dir, Some(&custom_dir), &file_name)
}

#[tauri::command]
async fn download_comfyui_model(
    app: AppHandle,
    model_id: String,
    download_url: String,
    file_name: String,
    api_token: Option<String>,
) -> Result<String, String> {
    comfyui::download_comfyui_model(
        &app,
        &model_id,
        &download_url,
        &file_name,
        api_token.as_deref(),
    )
    .await
}

#[tauri::command]
async fn check_for_updates() -> Result<UpdateInfo, String> {
    updater::check_for_updates().await
}

#[tauri::command]
async fn download_and_install_update(
    app: AppHandle,
    state: State<'_, AppState>,
    download_url: String,
    asset_name: String,
) -> Result<String, String> {
    let updates_dir = {
        let db = state
            .db
            .lock()
            .map_err(|_| "잠시 저장소에 접근할 수 없어요. 다시 시도해 주세요.".to_string())?;
        db.data_dir.join("updates")
    };
    updater::download_and_install_update(&app, &updates_dir, &download_url, &asset_name).await
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    gdrive_sync::open_browser_url(&url)
}

#[tauri::command]
fn get_settings(state: State<'_, AppState>) -> Result<AppSettings, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.get_settings()
}

#[tauri::command]
fn save_settings(
    state: State<'_, AppState>,
    input: SaveSettingsInput,
) -> Result<AppSettings, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.save_settings(input)
}

#[tauri::command]
fn export_settings_backup(state: State<'_, AppState>) -> Result<String, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.export_settings_backup()
}

#[tauri::command]
fn import_settings_json(
    state: State<'_, AppState>,
    raw_json: String,
) -> Result<AppSettings, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.import_settings_json(&raw_json)
}

#[tauri::command]
fn reset_settings(
    state: State<'_, AppState>,
    keep_setup_completed: Option<bool>,
) -> Result<AppSettings, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.reset_settings(keep_setup_completed.unwrap_or(true))
}

#[tauri::command]
async fn generate_random_themes(
    state: State<'_, AppState>,
    is_adult: bool,
) -> Result<Vec<ThemeSuggestion>, String> {
    let settings = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        db.get_settings()?
    };
    match agy::generate_random_themes(&settings, is_adult).await {
        Ok(list) if !list.is_empty() => Ok(list),
        _ => Ok(if is_adult {
            vec![
                ThemeSuggestion {
                    name: "성인 로맨스".to_string(),
                    tagline: "아슬아슬한 긴장감이 흐르는 두 사람의 밤".to_string(),
                },
                ThemeSuggestion {
                    name: "다크 로맨스 · 집착".to_string(),
                    tagline: "벗어날 수 없는 매혹과 위험한 약속".to_string(),
                },
                ThemeSuggestion {
                    name: "느와르 · 비밀 거래".to_string(),
                    tagline: "비 오는 밤, 금지된 제안을 건네는 상대".to_string(),
                },
            ]
        } else {
            vec![
                ThemeSuggestion {
                    name: "현대 일상 · 로맨스".to_string(),
                    tagline: "우연한 재회에서 시작되는 설레는 하루".to_string(),
                },
                ThemeSuggestion {
                    name: "이세계 판타지".to_string(),
                    tagline: "낯선 대륙에서 펼쳐지는 모험과 인연".to_string(),
                },
                ThemeSuggestion {
                    name: "미스터리 추리".to_string(),
                    tagline: "오래된 저택에 숨겨진 비밀을 쫓는 밤".to_string(),
                },
            ]
        }),
    }
}

#[tauri::command]
async fn generate_story_ideas(
    state: State<'_, AppState>,
    theme: String,
    is_adult: bool,
    player_gender: Option<String>,
) -> Result<Vec<StoryIdea>, String> {
    let (settings, data_dir) = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        (db.get_settings()?, db.data_dir.clone())
    };
    let effective_gender = player_gender
        .as_deref()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or(settings.player_gender.as_str());

    let provider = resolve_chat_provider(None, &settings);

    // 1) If Gemini Support is ON (or provider is agy), try Gemini first — and automatically fall back
    // to local embedded / OpenAI-compatible LLM if agy CLI is not installed on this PC.
    if settings.gemini_support_enabled || provider == "agy" {
        if let Ok(ideas) =
            agy::generate_story_ideas_for_theme(&settings, &theme, is_adult, effective_gender).await
        {
            return Ok(ideas);
        }
    }

    // 2) Try configured OpenAI-compatible server
    if provider == "openai_compat" {
        return llm::generate_story_ideas_for_theme(&settings, &theme, is_adult, effective_gender)
            .await;
    }

    // 3) Try embedded local LLM
    if let Ok((emb, _device)) = embedded_session(&data_dir, &settings, true).await {
        return llm::generate_story_ideas_for_theme(&emb, &theme, is_adult, effective_gender)
            .await;
    }

    Err("스토리 추천을 만들 AI 모델이 아직 준비되지 않았어요. 설정에서 로컬 대화 모델을 설치해 주세요."
        .to_string())
}

#[tauri::command]
fn list_books(state: State<'_, AppState>) -> Result<Vec<Book>, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.list_books()
}

#[tauri::command]
fn get_book(state: State<'_, AppState>, book_id: String) -> Result<Book, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.get_book(&book_id)
}

#[tauri::command]
fn create_book(state: State<'_, AppState>, input: CreateBookInput) -> Result<Book, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.create_book(input)
}

#[tauri::command]
fn update_book(state: State<'_, AppState>, input: UpdateBookInput) -> Result<Book, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.update_book(input)
}

#[tauri::command]
fn delete_book(state: State<'_, AppState>, book_id: String) -> Result<(), String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.delete_book(&book_id)
}

#[tauri::command]
fn set_book_cover(
    state: State<'_, AppState>,
    book_id: String,
    image_id: String,
) -> Result<Book, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.set_book_cover(&book_id, &image_id)
}

#[tauri::command]
fn list_messages(state: State<'_, AppState>, book_id: String) -> Result<Vec<Message>, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.list_messages(&book_id)
}

#[tauri::command]
fn update_book_story_memory(
    state: State<'_, AppState>,
    book_id: String,
    memory: String,
) -> Result<Book, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.update_book_story_memory(&book_id, &memory)?;
    db.get_book(&book_id)
}

#[tauri::command]
fn update_message_content(
    state: State<'_, AppState>,
    message_id: String,
    content: String,
) -> Result<Message, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.update_message_content(&message_id, &content)
}

#[tauri::command]
fn rewind_chat_to_message(
    state: State<'_, AppState>,
    book_id: String,
    message_id: String,
) -> Result<Vec<Message>, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.rewind_chat_to_message(&book_id, &message_id)
}

#[tauri::command]
fn reset_book_chat(state: State<'_, AppState>, book_id: String) -> Result<(), String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.reset_book_chat(&book_id)
}

#[tauri::command]
async fn start_book_opening(
    app: AppHandle,
    state: State<'_, AppState>,
    book_id: String,
) -> Result<ChatTurnResult, String> {
    let (book, settings, data_dir, turn_index) = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        let raw_book = db.get_book(&book_id)?;
        let chars = db.list_characters(&book_id).unwrap_or_default();
        let lore = db.list_lorebook_entries(&book_id).unwrap_or_default();
        let book = enrich_book_with_lore_and_affinity(&raw_book, &chars, &lore, &[], "");
        let settings = db.get_settings()?;
        let data_dir = db.data_dir.clone();
        let turn_index = db.next_turn_index(&book_id)?;
        (book, settings, data_dir, turn_index)
    };

    let opening_directive = "이야기의 매혹적인 첫 장면을 열어 주세요. 세계관과 분위기를 감각적으로 보여주고, 플레이어가 이야기에 뛰어들 수 있도록 상황을 제시해 주세요. (첫 장면이므로 should_generate_image는 반드시 true로 설정하세요.)";
    let provider = resolve_chat_provider(Some(&book), &settings);
    let output = if provider == "openai_compat" {
        llm::run_story_chat_turn(&app, &settings, &book, &[], opening_directive).await?
    } else if provider == "embedded" {
        let (emb, _device) = embedded_session(&data_dir, &settings, true).await?;
        llm::run_story_chat_turn(&app, &emb, &book, &[], opening_directive).await?
    } else {
        let prompt = agy::build_chat_prompt(&book, "", true, true);
        agy::run_story_chat_turn(&app, &settings, &book, &prompt).await?
    };

    let (user_message, assistant_message) = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        if let Some(cid) = &output.conversation_id {
            db.set_book_conversation_id(&book_id, Some(cid))?;
        }
        let sys_msg = db.insert_message(
            &book_id,
            "system",
            &format!("「{}」 이야기가 시작되었습니다.", book.title),
            None,
            None,
            None,
            &[],
            turn_index,
            None,
        )?;
        let ai_msg = db.insert_message(
            &book_id,
            "assistant",
            &output.narrative,
            output.meta.scene_title.as_deref(),
            output.meta.mood.as_deref(),
            output.meta.image_prompt.as_deref(),
            &output.meta.choices,
            turn_index + 1,
            Some(&output.meta),
        )?;
        (sys_msg, ai_msg)
    };

    if provider == "embedded" || provider == "openai_compat" {
        spawn_support_after_turn(
            app.clone(),
            settings.clone(),
            book.clone(),
            assistant_message.id.clone(),
            assistant_message.choices.clone(),
        );
    }

    Ok(ChatTurnResult {
        user_message,
        assistant_message,
        should_generate_image: book.auto_image,
        suggested_image_prompt: output.meta.image_prompt,
        conversation_id: output.conversation_id,
    })
}

fn should_draw_scene(auto: bool, history: &[Message], meta: &agy::StoryMeta) -> bool {
    if !auto {
        return false;
    }
    let Some(previous) = history.iter().rev().find(|m| m.role == "assistant") else {
        return true;
    };
    let key = meta.scene_key.as_deref().unwrap_or("").trim();
    if let Some(old) = previous.scene_key.as_deref().filter(|_| !key.is_empty()) {
        let normalize = |value: &str| value.chars().filter(|ch| ch.is_alphanumeric())
            .flat_map(char::to_lowercase).collect::<String>();
        if normalize(old) == normalize(key) {
            return false;
        }
    }
    meta.should_generate_image
}

#[tauri::command]
async fn send_chat_message(
    app: AppHandle,
    state: State<'_, AppState>,
    book_id: String,
    content: String,
) -> Result<ChatTurnResult, String> {
    let trimmed = content.trim();
    if trimmed.is_empty() {
        return Err("메시지를 입력해 주세요.".to_string());
    }

    let (book, settings, data_dir, history_before, user_message, is_first_turn) = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        let raw_book = db.get_book(&book_id)?;
        let chars = db.list_characters(&book_id).unwrap_or_default();
        let lore = db.list_lorebook_entries(&book_id).unwrap_or_default();
        let settings = db.get_settings()?;
        let data_dir = db.data_dir.clone();
        let history_before = db.list_messages(&book_id)?;
        let book = enrich_book_with_lore_and_affinity(
            &raw_book,
            &chars,
            &lore,
            &history_before,
            trimmed,
        );
        let is_first = book.agy_conversation_id.is_none();
        let turn_index = db.next_turn_index(&book_id)?;
        let user_msg = db.insert_message(
            &book_id,
            "user",
            trimmed,
            None,
            None,
            None,
            &[],
            turn_index,
            None,
        )?;
        (book, settings, data_dir, history_before, user_msg, is_first)
    };

    let provider = resolve_chat_provider(Some(&book), &settings);
    let output_res = if provider == "openai_compat" {
        llm::run_story_chat_turn(&app, &settings, &book, &history_before, trimmed).await
    } else if provider == "embedded" {
        match embedded_session(&data_dir, &settings, true).await {
            Ok((emb, _device)) => {
                llm::run_story_chat_turn(&app, &emb, &book, &history_before, trimmed).await
            }
            Err(e) => Err(e),
        }
    } else {
        let prompt = agy::build_chat_prompt(&book, trimmed, is_first_turn, false);
        agy::run_story_chat_turn(&app, &settings, &book, &prompt).await
    };

    let output = match output_res {
        Ok(o) => o,
        Err(e) => {
            // Roll back the orphan user message so failed retries never pile up duplicate turns!
            if let Ok(db) = state.db.lock() {
                let _ = db.delete_message(&user_message.id);
            }
            return Err(e);
        }
    };

    let assistant_message = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        if let Some(cid) = &output.conversation_id {
            db.set_book_conversation_id(&book_id, Some(cid))?;
        }
        let next_turn = db.next_turn_index(&book_id)?;
        let msg = db.insert_message(
            &book_id,
            "assistant",
            &output.narrative,
            output.meta.scene_title.as_deref(),
            output.meta.mood.as_deref(),
            output.meta.image_prompt.as_deref(),
            &output.meta.choices,
            next_turn,
            Some(&output.meta),
        )?;

        let delta = lorebook::estimate_turn_affinity_delta(trimmed, &output.narrative);
        if delta != 0 {
            let hay = format!("{}\n{}", trimmed, output.narrative).to_lowercase();
            let mut updated_any = false;
            if let Ok(chars) = db.list_characters(&book_id) {
                let npcs: Vec<&CharacterProfile> =
                    chars.iter().filter(|c| !c.is_protagonist).collect();
                let mut targets: Vec<&CharacterProfile> = npcs
                    .iter()
                    .copied()
                    .filter(|c| character_matches_text(&c.name, &hay))
                    .collect();
                if targets.is_empty() && npcs.len() == 1 {
                    targets.push(npcs[0]);
                }
                for ch in targets {
                    if db.adjust_character_affinity(&ch.id, delta, None).is_ok() {
                        updated_any = true;
                    }
                }
            }
            if updated_any {
                let _ = app.emit("characters-updated", book_id.clone());
            }
        }
        msg
    };

    if provider == "embedded" || provider == "openai_compat" {
        spawn_support_after_turn(
            app.clone(),
            settings.clone(),
            book.clone(),
            assistant_message.id.clone(),
            assistant_message.choices.clone(),
        );
    }

    gdrive_sync::trigger_background_sync();

    Ok(ChatTurnResult {
        user_message,
        assistant_message,
        should_generate_image: should_draw_scene(book.auto_image, &history_before, &output.meta),
        suggested_image_prompt: output.meta.image_prompt,
        conversation_id: output.conversation_id,
    })
}

#[tauri::command]
async fn refresh_choices(
    state: State<'_, AppState>,
    book_id: String,
    message_id: String,
) -> Result<Message, String> {
    let (book, settings, data_dir, messages, prev_choices) = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        let raw_book = db.get_book(&book_id)?;
        let chars = db.list_characters(&book_id).unwrap_or_default();
        let book = enrich_book_with_character_sheets(&raw_book, &chars);
        let settings = db.get_settings()?;
        let data_dir = db.data_dir.clone();
        let messages = db.list_messages(&book_id)?;
        let prev = messages
            .iter()
            .find(|m| m.id == message_id)
            .map(|m| m.choices.clone())
            .unwrap_or_default();
        (book, settings, data_dir, messages, prev)
    };

    // Korean choice generation uses Gemini whenever Gemini Support is ON (or Gemini is the main writer)
    let provider = resolve_chat_provider(Some(&book), &settings);
    let new_choices = if settings.gemini_support_enabled || provider == "agy" {
        match agy::generate_fresh_choices(&settings, &book, &messages, &prev_choices).await {
            Ok(c) => c,
            Err(_) if provider == "openai_compat" => {
                llm::generate_fresh_choices(&settings, &book, &messages, &prev_choices).await?
            }
            Err(_) if provider == "embedded" => {
                let (emb, _device) = embedded_session(&data_dir, &settings, true).await?;
                llm::generate_fresh_choices(&emb, &book, &messages, &prev_choices).await?
            }
            Err(e) => return Err(e),
        }
    } else if provider == "openai_compat" {
        llm::generate_fresh_choices(&settings, &book, &messages, &prev_choices).await?
    } else {
        let (emb, _device) = embedded_session(&data_dir, &settings, true).await?;
        llm::generate_fresh_choices(&emb, &book, &messages, &prev_choices).await?
    };

    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.update_message_choices(&message_id, &new_choices)
}

#[tauri::command]
async fn regenerate_last_turn(
    app: AppHandle,
    state: State<'_, AppState>,
    book_id: String,
) -> Result<ChatTurnResult, String> {
    let (book, settings, data_dir, history_before, last_assistant, last_user_text) = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        let raw_book = db.get_book(&book_id)?;
        let chars = db.list_characters(&book_id).unwrap_or_default();
        let book = enrich_book_with_character_sheets(&raw_book, &chars);
        let settings = db.get_settings()?;
        let data_dir = db.data_dir.clone();
        let messages = db.list_messages(&book_id)?;
        let last_ai = messages
            .iter()
            .rev()
            .find(|m| m.role == "assistant")
            .cloned()
            .ok_or_else(|| "다시 쓸 장면이 아직 없어요.".to_string())?;
        let last_user = messages
            .iter()
            .rev()
            .find(|m| m.role == "user" && m.turn_index < last_ai.turn_index)
            .map(|m| m.content.clone());
        let hist: Vec<Message> = messages
            .into_iter()
            .filter(|m| m.id != last_ai.id)
            .collect();
        (book, settings, data_dir, hist, last_ai, last_user)
    };

    let regen_directive = match last_user_text.as_deref() {
        Some(u) if !u.trim().is_empty() => format!(
            "직전 장면을 새로운 시선과 다른 대사로 다시 써 주세요. 플레이어의 행동: {}",
            u.trim()
        ),
        _ => "이야기의 첫 장면을 완전히 새로운 분위기와 다른 구도로 다시 열어 주세요."
            .to_string(),
    };
    let provider = resolve_chat_provider(Some(&book), &settings);
    let output = if provider == "openai_compat" {
        llm::run_story_chat_turn(&app, &settings, &book, &history_before, &regen_directive).await?
    } else if provider == "embedded" {
        let (emb, _device) = embedded_session(&data_dir, &settings, true).await?;
        llm::run_story_chat_turn(&app, &emb, &book, &history_before, &regen_directive).await?
    } else {
        let prompt = agy::build_regenerate_prompt(&book, last_user_text.as_deref());
        agy::run_story_chat_turn(&app, &settings, &book, &prompt).await?
    };

    let assistant_message = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        if let Some(cid) = &output.conversation_id {
            db.set_book_conversation_id(&book_id, Some(cid))?;
        }
        db.delete_message(&last_assistant.id)?;
        db.insert_message(
            &book_id,
            "assistant",
            &output.narrative,
            output.meta.scene_title.as_deref(),
            output.meta.mood.as_deref(),
            output.meta.image_prompt.as_deref(),
            &output.meta.choices,
            last_assistant.turn_index,
            Some(&output.meta),
        )?
    };

    if provider == "embedded" || provider == "openai_compat" {
        spawn_support_after_turn(app.clone(),settings.clone(),book.clone(),assistant_message.id.clone(),assistant_message.choices.clone());
    }
    Ok(ChatTurnResult {
        user_message: assistant_message.clone(),
        assistant_message,
        should_generate_image: should_draw_scene(book.auto_image, &history_before, &output.meta),
        suggested_image_prompt: output.meta.image_prompt,
        conversation_id: output.conversation_id,
    })
}

#[tauri::command]
fn list_images(state: State<'_, AppState>, book_id: String) -> Result<Vec<LibraryImage>, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.list_images(&book_id)
}

fn preview_dimensions(width: i64, height: i64) -> (i64, i64) {
    let longest = width.max(height);
    if longest <= 896 {
        return (width, height);
    }
    let scaled = |side: i64| ((side as f64 * 14.0 / longest as f64).ceil() as i64 * 64).max(512);
    (scaled(width), scaled(height))
}

#[tauri::command]
async fn generate_scene_image(
    app: AppHandle,
    state: State<'_, AppState>,
    book_id: String,
    message_id: Option<String>,
    prompt: String,
    scene_title: Option<String>,
    caption: Option<String>,
    turn_index: Option<i64>,
    use_custom_prompt: Option<bool>,
    automatic: Option<bool>,
) -> Result<LibraryImage, String> {
    let (book, mut settings, data_dir, images_dir, mut characters, target_msg_content) = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        let book = db.get_book(&book_id)?;
        let settings = db.get_settings()?;
        let data_dir = db.data_dir.clone();
        let images_dir = db.book_images_dir(&book_id)?;
        let characters = db.list_characters(&book_id).unwrap_or_default();
        let msg_content = if let Some(ref mid) = message_id {
            db.list_messages(&book_id)
                .ok()
                .and_then(|list| list.into_iter().find(|m| m.id == *mid))
                .map(|m| m.content)
                .unwrap_or_default()
        } else {
            String::new()
        };
        (book, settings, data_dir, images_dir, characters, msg_content)
    };

    if automatic.unwrap_or(false) {
        match local_llm::resolve_effective_preset(&settings.performance_preset, &data_dir).as_str() {
            "low" => {
                (settings.comfyui_width, settings.comfyui_height) =
                    preview_dimensions(settings.comfyui_width, settings.comfyui_height);
                settings.comfyui_steps = settings.comfyui_steps.min(16);
            }
            "balanced" => settings.comfyui_steps = settings.comfyui_steps.min(20),
            _ => {}
        }
    }

    // Auto-lock visual_design for any locked character in this scene who doesn't have one yet,
    // so characters stay visually consistent across turns even if the user never manually generated profiles!
    {
        let scene_haystack = format!(
            "{}\n{}\n{}",
            target_msg_content,
            scene_title.as_deref().unwrap_or(""),
            prompt
        )
        .to_lowercase();
        let total_locked_npcs = characters
            .iter()
            .filter(|c| c.lock_design && !c.is_protagonist)
            .count();
        let mut updated_any_design = false;

        for idx in 0..characters.len() {
            let matches_scene = if characters[idx].is_protagonist {
                protagonist_present_in_scene(&characters[idx], &scene_haystack)
            } else {
                total_locked_npcs == 1
                    || character_matches_text(&characters[idx].name, &scene_haystack)
            };
            let needs_design = characters[idx].lock_design
                && characters[idx].visual_design.trim().is_empty()
                && matches_scene;
            if !needs_design {
                continue;
            }

            let char_snapshot = characters[idx].clone();
            let _ = app.emit(
                "image-progress",
                models::ImageProgressPayload {
                    book_id: book.id.clone(),
                    message_id: message_id.clone(),
                    status: "generating".to_string(),
                    detail: format!("{} 외형을 고정하고 있어요...", char_snapshot.name),
                },
            );

            let provider = resolve_chat_provider(Some(&book), &settings);
            let synthesized = if provider == "openai_compat" {
                llm::generate_character_visual_design_via_llm(&settings, &book, &char_snapshot).await
            } else if let Ok((emb, _device)) = embedded_session(&data_dir, &settings, false).await {
                match llm::generate_character_visual_design_via_llm(&emb, &book, &char_snapshot).await
                {
                    Ok(d) => Ok(d),
                    Err(_) => {
                        agy::generate_character_visual_design(&settings, &book, &char_snapshot).await
                    }
                }
            } else {
                agy::generate_character_visual_design(&settings, &book, &char_snapshot).await
            };

            if let Ok(raw_design) = synthesized {
                let normalized = ensure_gender_in_visual_design(&char_snapshot.gender, &raw_design);
                if !normalized.trim().is_empty() {
                    if let Ok(db) = state.db.lock() {
                        if let Ok(saved) = db.upsert_character(UpsertCharacterInput {
                            id: Some(char_snapshot.id.clone()),
                            book_id: book.id.clone(),
                            name: char_snapshot.name.clone(),
                            gender: Some(char_snapshot.gender.clone()),
                            role_summary: Some(char_snapshot.role_summary.clone()),
                            visual_design: Some(normalized),
                            seed: Some(char_snapshot.seed),
                            lock_design: Some(char_snapshot.lock_design),
                            is_protagonist: Some(char_snapshot.is_protagonist),
                            ..Default::default()
                        }) {
                            characters[idx] = saved;
                            updated_any_design = true;
                        }
                    }
                }
            }
        }

        if updated_any_design {
            let _ = app.emit("characters-updated", &book.id);
        }
    }

    // Reuse usable English scene descriptions unless an external writer was requested.
    let mut effective_prompt = prompt.clone();
    let has_hangul = effective_prompt
        .chars()
        .any(|c| ('\u{AC00}'..='\u{D7A3}').contains(&c));
    let missing_description = effective_prompt.split_whitespace().count() < 3 || has_hangul;
    let local_helper = settings.image_prompt_provider == "embedded"
        || resolve_chat_provider(Some(&book), &settings) == "embedded";
    let needs_auto_prompt = !use_custom_prompt.unwrap_or(false)
        && !target_msg_content.trim().is_empty()
        && (settings.image_prompt_provider == "openai_compat" || (local_helper && missing_description));

    if needs_auto_prompt {
        let mut crafted_opt: Option<String> = None;
        if settings.image_prompt_provider == "openai_compat" {
            let _ = app.emit(
                "image-progress",
                models::ImageProgressPayload {
                    book_id: book.id.clone(),
                    message_id: message_id.clone(),
                    status: "generating".to_string(),
                    detail: "외부 프롬프트 모델로 장면 설명을 작성하는 중이에요...".to_string(),
                },
            );
            if let Ok(crafted) = llm::generate_scene_image_prompt(
                &settings,
                &book,
                &characters,
                scene_title.as_deref().unwrap_or(""),
                &target_msg_content,
                None,
                None,
            )
            .await
            {
                crafted_opt = Some(crafted);
            }
        } else {
            let _ = app.emit(
                "image-progress",
                models::ImageProgressPayload {
                    book_id: book.id.clone(),
                    message_id: message_id.clone(),
                    status: "generating".to_string(),
                    detail: "장면에 어울리는 그림 설명을 다듬고 있어요...".to_string(),
                },
            );
            if let Ok((emb, _device)) = embedded_session(&data_dir, &settings, false).await {
                if let Ok(crafted) = llm::generate_scene_image_prompt(
                    &settings,
                    &book,
                    &characters,
                    scene_title.as_deref().unwrap_or(""),
                    &target_msg_content,
                    Some(&emb.llm_base_url),
                    Some(&emb.llm_model),
                )
                .await
                {
                    crafted_opt = Some(crafted);
                }
            }
        }

        if let Some(crafted) = crafted_opt {
            if !crafted.trim().is_empty() {
                effective_prompt = crafted;
                if let Some(mid) = message_id.as_deref() {
                    if let Ok(db) = state.db.lock() {
                        let _ = db.update_message_image_prompt(mid, &effective_prompt);
                    }
                }
            }
        }
    }

    let (comfyui_prompt, identity_block, ref_images) = build_scene_character_consistency(
        &characters,
        &target_msg_content,
        scene_title.as_deref().unwrap_or(""),
        &effective_prompt,
    );

    let effective_provider = book
        .image_provider
        .as_deref()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or(settings.image_provider.as_str());

    let face_lock_ref = if settings.face_lock_enabled {
        ref_images.first().map(|(_, p)| comfyui_ext::FaceLockRef {
            image_path: p.clone(),
            strength: settings.face_lock_strength,
        })
    } else {
        None
    };

    let (image_id, saved_path) = if effective_provider == "comfyui" {
        comfyui::generate_image_via_comfyui_with_face_ref(
            Some(&app),
            &settings,
            &book,
            message_id.as_deref(),
            &comfyui_prompt,
            &images_dir,
            None,
            None,
            None,
            None,
            None,
            face_lock_ref.as_ref(),
        )
        .await?
    } else {
        match agy::generate_image_via_agy_with_refs(
            &app,
            &settings,
            &book,
            message_id.as_deref(),
            &effective_prompt,
            &images_dir,
            &ref_images,
            &identity_block,
            false,
        )
        .await
        {
            Ok(res) => res,
            Err(agy_err) => {
                // On PCs without agy CLI, automatically fall back to local ComfyUI if installed
                let art_st = comfyui::get_local_art_engine_status(&settings.comfyui_url).await;
                if art_st.installed && !art_st.installed_models.is_empty() {
                    comfyui::generate_image_via_comfyui_with_face_ref(
                        Some(&app),
                        &settings,
                        &book,
                        message_id.as_deref(),
                        &comfyui_prompt,
                        &images_dir,
                        None,
                        None,
                        None,
                        None,
                        None,
                        face_lock_ref.as_ref(),
                    )
                    .await?
                } else {
                    return Err(agy_err);
                }
            }
        }
    };

    let final_scene_title = scene_title
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| format!("{}의 한 장면", book.title));
    let final_caption = caption
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| final_scene_title.clone());

    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    let inserted = db.insert_image(
        &image_id,
        &book_id,
        message_id.as_deref(),
        &saved_path.to_string_lossy(),
        &final_caption,
        &final_scene_title,
        &effective_prompt,
        &book.art_style,
        turn_index.unwrap_or(0),
    )?;
    gdrive_sync::trigger_background_sync();
    Ok(inserted)
}

#[tauri::command]
async fn repair_scene_image(
    app: AppHandle,
    state: State<'_, AppState>,
    repair: comfyui::DetailRepair,
) -> Result<LibraryImage, String> {
    let (img, book, settings, dir) = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned")?;
        let img = db.get_image(&repair.image_id)?;
        let book = db.get_book(&img.book_id)?;
        let dir = db.book_images_dir(&book.id)?;
        (img, book, db.get_settings()?, dir)
    };
    let source = PathBuf::from(&img.file_path)
        .canonicalize()
        .map_err(|_| "원본 이미지를 찾지 못했어요.")?;
    if !source.starts_with(
        dir.canonicalize()
            .map_err(|_| "작품 폴더를 찾지 못했어요.")?,
    ) || !matches!(
        source.extension().and_then(|s| s.to_str()),
        Some("png" | "jpg" | "jpeg")
    ) {
        return Err("이 작품에 저장된 PNG 또는 JPEG 장면만 보정할 수 있어요.".into());
    }
    let (id, path) = comfyui::generate_image_via_comfyui_with_options(
        Some(&app),
        &settings,
        &book,
        img.message_id.as_deref(),
        &img.prompt,
        &dir,
        None,
        None,
        Some("선택한 부분을 확대해 다시 그리고 있어요…"),
        Some((&source, &repair)),
        None,
    )
    .await?;
    let db = state.db.lock().map_err(|_| "DB lock poisoned")?;
    db.insert_image(
        &id,
        &book.id,
        img.message_id.as_deref(),
        &path.to_string_lossy(),
        &format!("{} · 부분 보정", img.scene_title),
        &img.scene_title,
        &img.prompt,
        &img.art_style,
        img.turn_index,
    )
}

#[tauri::command]
fn toggle_image_favorite(state: State<'_, AppState>, image_id: String) -> Result<bool, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.toggle_image_favorite(&image_id)
}

#[tauri::command]
fn delete_image(state: State<'_, AppState>, image_id: String) -> Result<(), String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.delete_image(&image_id)
}

#[tauri::command]
fn delete_images(state: State<'_, AppState>, image_ids: Vec<String>) -> Result<usize, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.delete_images(&image_ids)
}

#[tauri::command]
fn delete_all_book_images(state: State<'_, AppState>, book_id: String) -> Result<usize, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.delete_all_book_images(&book_id)
}

#[tauri::command]
fn export_book_images(
    state: State<'_, AppState>,
    book_id: String,
    image_ids: Vec<String>,
    format: String,
) -> Result<ExportImagesResult, String> {
    let (book, images, data_dir) = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        (
            db.get_book(&book_id)?,
            db.list_images(&book_id)?,
            db.data_dir.clone(),
        )
    };
    let id_set: std::collections::HashSet<String> = image_ids.into_iter().collect();
    let selected: Vec<(String, String)> = images
        .into_iter()
        .filter(|img| id_set.contains(&img.id))
        .map(|img| {
            let label = if !img.scene_title.trim().is_empty() {
                img.scene_title
            } else {
                img.caption
            };
            (img.file_path, label)
        })
        .collect();

    let res = export::export_images_bundle(&selected, &book.title, &format, &data_dir)?;
    let _ = export::open_path_in_explorer(&res.path);
    Ok(res)
}

#[tauri::command]
fn list_characters(
    state: State<'_, AppState>,
    book_id: String,
) -> Result<Vec<CharacterProfile>, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.list_characters(&book_id)
}

#[tauri::command]
fn upsert_character(
    state: State<'_, AppState>,
    input: UpsertCharacterInput,
) -> Result<CharacterProfile, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.upsert_character(input)
}

#[tauri::command]
fn delete_character(state: State<'_, AppState>, character_id: String) -> Result<(), String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.delete_character(&character_id)
}

#[tauri::command]
fn adjust_character_affinity(
    state: State<'_, AppState>,
    character_id: String,
    delta: i64,
    relationship_note: Option<String>,
) -> Result<CharacterProfile, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.adjust_character_affinity(&character_id, delta, relationship_note.as_deref())
}

#[tauri::command]
fn list_lorebook_entries(
    state: State<'_, AppState>,
    book_id: String,
) -> Result<Vec<LorebookEntry>, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.list_lorebook_entries(&book_id)
}

#[tauri::command]
fn upsert_lorebook_entry(
    state: State<'_, AppState>,
    input: UpsertLorebookEntryInput,
) -> Result<LorebookEntry, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.upsert_lorebook_entry(input)
}

#[tauri::command]
fn delete_lorebook_entry(state: State<'_, AppState>, entry_id: String) -> Result<(), String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.delete_lorebook_entry(&entry_id)
}

#[tauri::command]
async fn generate_character_design(
    state: State<'_, AppState>,
    book_id: String,
    character_id: String,
) -> Result<CharacterProfile, String> {
    let (book, settings, data_dir, character) = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        (
            db.get_book(&book_id)?,
            db.get_settings()?,
            db.data_dir.clone(),
            db.get_character(&character_id)?,
        )
    };

    let provider = resolve_chat_provider(Some(&book), &settings);
    let design = if provider == "openai_compat" {
        llm::generate_character_visual_design_via_llm(&settings, &book, &character).await?
    } else if let Ok((emb, _device)) = embedded_session(&data_dir, &settings, false).await {
        match llm::generate_character_visual_design_via_llm(&emb, &book, &character).await {
            Ok(d) => d,
            Err(_) => agy::generate_character_visual_design(&settings, &book, &character).await?,
        }
    } else {
        agy::generate_character_visual_design(&settings, &book, &character).await?
    };

    let clean_design = ensure_gender_in_visual_design(&character.gender, &design);

    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.upsert_character(UpsertCharacterInput {
        id: Some(character.id),
        book_id,
        name: character.name,
        gender: Some(character.gender),
        role_summary: Some(character.role_summary),
        visual_design: Some(clean_design),
        seed: Some(character.seed),
        lock_design: Some(character.lock_design),
        is_protagonist: Some(character.is_protagonist),
        ..Default::default()
    })
}

#[tauri::command]
async fn generate_character_avatar(
    app: AppHandle,
    state: State<'_, AppState>,
    book_id: String,
    character_id: String,
    randomize_seed: Option<bool>,
) -> Result<CharacterProfile, String> {
    let (book, mut settings, data_dir, mut character, chars_dir) = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        (
            db.get_book(&book_id)?,
            db.get_settings()?,
            db.data_dir.clone(),
            db.get_character(&character_id)?,
            db.book_characters_dir(&book_id)?,
        )
    };

    // Ensure the character has a locked visual design sheet before drawing their portrait
    let mut visual_design = character.visual_design.trim().to_string();
    if visual_design.is_empty() {
        let provider = resolve_chat_provider(Some(&book), &settings);
        let synthesized = if provider == "openai_compat" {
            llm::generate_character_visual_design_via_llm(&settings, &book, &character).await
        } else if let Ok((emb, _device)) = embedded_session(&data_dir, &settings, false).await {
            match llm::generate_character_visual_design_via_llm(&emb, &book, &character).await {
                Ok(d) => Ok(d),
                Err(_) => agy::generate_character_visual_design(&settings, &book, &character).await,
            }
        } else {
            agy::generate_character_visual_design(&settings, &book, &character).await
        };
        if let Ok(d) = synthesized {
            visual_design = d;
        } else {
            visual_design = format!(
                "expressive character portrait of {}, {}",
                character.name,
                if character.role_summary.trim().is_empty() {
                    book.genre.as_str()
                } else {
                    character.role_summary.trim()
                }
            );
        }
    }

    let next_seed = if randomize_seed.unwrap_or(false) || character.seed <= 0 {
        Database::generate_random_seed()
    } else {
        character.seed
    };
    character.seed = next_seed;

    let effective_provider = book
        .image_provider
        .as_deref()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or(settings.image_provider.as_str());

    let effective_design = ensure_gender_in_visual_design(&character.gender, &visual_design);
    visual_design = effective_design.clone();
    let subject_tag = portrait_subject_tag(&character.gender);
    // Unified neutral studio portrait template so ALL character portraits in the same book
    // share the exact same art style (from book.art_style), lighting, and clean cast-sheet backdrop.
    let portrait_prompt = format!(
        "{subject_tag}, upper body portrait, head and shoulders centered, looking at viewer, soft neutral studio lighting, clean minimalist neutral backdrop, {effective_design}"
    );

    let (_img_id, saved_path) = if effective_provider == "comfyui" {
        let size = if local_llm::resolve_effective_preset(&settings.performance_preset, &data_dir) == "low" {
            settings.comfyui_steps = settings.comfyui_steps.min(16);
            512
        } else {
            768
        };
        comfyui::generate_image_via_comfyui_with_options(
            Some(&app),
            &settings,
            &book,
            Some(&format!("char:{}", character.id)),
            &portrait_prompt,
            &chars_dir,
            Some(next_seed as u64),
            Some((size, size)),
            Some(&format!("{}의 프로필 이미지를 그리는 중이에요...", character.name)),
            None,
            None,
        )
        .await?
    } else {
        let identity_block = format!("- {}: {}", character.name, visual_design);
        match agy::generate_image_via_agy_with_refs(
            &app,
            &settings,
            &book,
            Some(&format!("char:{}", character.id)),
            &portrait_prompt,
            &chars_dir,
            &[],
            &identity_block,
            true,
        )
        .await
        {
            Ok(res) => res,
            Err(agy_err) => {
                let art_st = comfyui::get_local_art_engine_status(&settings.comfyui_url).await;
                if art_st.installed && !art_st.installed_models.is_empty() {
                    let size = if local_llm::resolve_effective_preset(
                        &settings.performance_preset,
                        &data_dir,
                    ) == "low"
                    {
                        settings.comfyui_steps = settings.comfyui_steps.min(16);
                        512
                    } else {
                        768
                    };
                    comfyui::generate_image_via_comfyui_with_options(
                        Some(&app),
                        &settings,
                        &book,
                        Some(&format!("char:{}", character.id)),
                        &portrait_prompt,
                        &chars_dir,
                        Some(next_seed as u64),
                        Some((size, size)),
                        Some(&format!("{}의 프로필 이미지를 그리는 중이에요...", character.name)),
                        None,
                        None,
                    )
                    .await?
                } else {
                    return Err(agy_err);
                }
            }
        }
    };

    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.set_character_avatar(
        &character.id,
        &saved_path.to_string_lossy(),
        Some(&visual_design),
        Some(next_seed),
    )
}

#[tauri::command]
fn list_studio_images(state: State<'_, AppState>) -> Result<Vec<StudioImage>, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.list_studio_images()
}

#[tauri::command]
async fn generate_studio_image(
    app: AppHandle,
    state: State<'_, AppState>,
    input: GenerateStudioImageInput,
) -> Result<StudioImage, String> {
    let prompt_trimmed = input.prompt.trim().to_string();
    if prompt_trimmed.is_empty() {
        return Err("그리고 싶은 내용을 입력해 주세요.".to_string());
    }

    let (mut settings, studio_dir) = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        (db.get_settings()?, db.studio_images_dir()?)
    };

    let width = input.width.unwrap_or(settings.comfyui_width);
    let height = input.height.unwrap_or(settings.comfyui_height);
    let steps = input.steps.unwrap_or(settings.comfyui_steps);
    let cfg = input.cfg.unwrap_or(settings.comfyui_cfg);
    if input.provider.trim() == "comfyui" && [width, height].iter().any(|size| !(512..=1536).contains(size) || size % 8 != 0) {
        return Err("가로와 세로는 512~1536 사이의 8의 배수로 입력해 주세요.".to_string());
    }
    let safe_mode = input.safe_mode.unwrap_or(false);
    let mut neg = input
        .negative_prompt
        .as_deref()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| settings.comfyui_negative_prompt.clone());
    if safe_mode && !neg.to_lowercase().contains("nsfw") {
        neg = format!(
            "{neg}, nsfw, nude, naked, explicit, erotic, topless, cleavage, underwear, lingerie, sexually suggestive"
        );
    }

    settings.comfyui_width = width;
    settings.comfyui_height = height;
    settings.comfyui_steps = steps;
    settings.comfyui_cfg = cfg;
    settings.comfyui_negative_prompt = neg.clone();
    // Image Studio explicitly controls its own LoRA (do not fall back to global setting if cleared)
    settings.comfyui_lora = String::new();

    let lora_name = input
        .lora_name
        .as_deref()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let lora_strength = input.lora_strength.unwrap_or(0.75).clamp(0.0, 1.5);

    let provider = if input.provider.trim() == "comfyui" {
        "comfyui".to_string()
    } else {
        "agy".to_string()
    };
    let model_name = input
        .model_name
        .as_deref()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| {
            if provider == "comfyui" {
                settings.comfyui_checkpoint.clone()
            } else {
                "기본 일러스트".to_string()
            }
        });

    let virtual_book = Book {
        id: "studio".to_string(),
        title: "이미지 스튜디오".to_string(),
        subtitle: String::new(),
        genre: "자유 창작".to_string(),
        concept: String::new(),
        characters: String::new(),
        art_style: String::new(),
        narrator_tone: String::new(),
        auto_image: false,
        is_adult: !safe_mode,
        adult_intensity: if safe_mode {
            "sensual".to_string()
        } else {
            "explicit".to_string()
        },
        player_gender: String::new(),
        player_name: String::new(),
        player_persona: String::new(),
        image_provider: Some(provider.clone()),
        image_model: if provider == "comfyui" && !model_name.is_empty() {
            Some(model_name.clone())
        } else {
            None
        },
        lora_name: if provider == "comfyui" { lora_name } else { None },
        lora_strength,
        chat_provider: None,
        chat_model: None,
        agy_conversation_id: None,
        agy_model: None,
        cover_image_id: None,
        cover_image_path: None,
        story_memory: String::new(),
        message_count: 0,
        image_count: 0,
        work_count: 0,
        created_at: String::new(),
        updated_at: String::new(),
    };

    let effective_studio_prompt = if safe_mode
        && provider == "comfyui"
        && llm::detect_model_prompt_family(&model_name) == "krea2_natural"
        && !prompt_trimmed.to_lowercase().contains("safe for work")
    {
        format!(
            "{prompt_trimmed}, wholesome safe for work scene, fully clothed, appropriate attire"
        )
    } else {
        prompt_trimmed.clone()
    };

    // Resolve an explicit seed up front so even random-seed images record their exact reproducible seed!
    let mut resolved_sampling = input.sampling.clone().unwrap_or_default();
    if provider == "comfyui" {
        let seed_empty = resolved_sampling
            .seed
            .as_deref()
            .map(|s| s.trim().is_empty())
            .unwrap_or(true);
        if seed_empty {
            let auto_seed = (uuid::Uuid::new_v4().as_u128() as u64) % 900_000_000_000_000
                + 100_000_000_000_000;
            resolved_sampling.seed = Some(auto_seed.to_string());
        }
    }

    let (image_id, saved_path) = if provider == "comfyui" {
        comfyui::generate_image_via_comfyui_with_options(
            Some(&app),
            &settings,
            &virtual_book,
            Some("studio"),
            &effective_studio_prompt,
            &studio_dir,
            None,
            None,
            None,
            None,
            Some(&resolved_sampling),
        )
        .await?
    } else {
        agy::generate_image_via_agy(
            &app,
            &settings,
            &virtual_book,
            Some("studio"),
            &effective_studio_prompt,
            &studio_dir,
        )
        .await?
    };

    let saved_params = StudioGenerationParams {
        lora_name: virtual_book.lora_name.clone().unwrap_or_default(),
        lora_strength,
        steps,
        cfg,
        seed: resolved_sampling.seed.clone().unwrap_or_default(),
        sampler: resolved_sampling.sampler.clone().unwrap_or_default(),
        scheduler: resolved_sampling.scheduler.clone().unwrap_or_default(),
        refiner: resolved_sampling.refiner.clone().unwrap_or_default(),
        refiner_switch: resolved_sampling
            .refiner_switch
            .map(|v| (v * 100.0).round() as i64)
            .unwrap_or(80),
        safe_mode: Some(safe_mode),
    };

    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    let inserted = db.insert_studio_image_with_params(
        &image_id,
        &saved_path.to_string_lossy(),
        &prompt_trimmed,
        &neg,
        &provider,
        &model_name,
        width,
        height,
        Some(&saved_params),
    )?;
    gdrive_sync::trigger_background_sync();
    Ok(inserted)
}

#[tauri::command]
async fn enhance_studio_prompt(
    state: State<'_, AppState>,
    prompt: String,
    model_name: Option<String>,
    safe_mode: Option<bool>,
) -> Result<EnhancedStudioPrompt, String> {
    let trimmed = prompt.trim();
    if trimmed.is_empty() {
        return Err("변환할 그림 설명을 먼저 입력해 주세요.".to_string());
    }
    let (settings, data_dir) = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        (db.get_settings()?, db.data_dir.clone())
    };
    let target_model = model_name
        .as_deref()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or(&settings.comfyui_checkpoint);
    let safe = safe_mode.unwrap_or(true);

    let use_openai = settings.image_prompt_provider == "openai_compat"
        || (settings.image_prompt_provider == "same" && settings.chat_provider == "openai_compat");

    if use_openai {
        let base_override = if settings.image_prompt_provider == "same" {
            Some(settings.llm_base_url.as_str())
        } else {
            None
        };
        let model_override = if settings.image_prompt_provider == "same" {
            Some(settings.llm_model.as_str())
        } else {
            None
        };
        if let Ok(res) = llm::enhance_studio_prompt_via_llm(
            &settings,
            trimmed,
            target_model,
            safe,
            base_override,
            model_override,
        )
        .await
        {
            return Ok(res);
        }
    }

    let (emb, _device) = embedded_session(&data_dir, &settings, false).await?;
    llm::enhance_studio_prompt_via_llm(
        &settings,
        trimmed,
        target_model,
        safe,
        Some(&emb.llm_base_url),
        Some(&emb.llm_model),
    )
    .await
}

#[tauri::command]
fn toggle_studio_image_favorite(
    state: State<'_, AppState>,
    image_id: String,
) -> Result<bool, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.toggle_studio_image_favorite(&image_id)
}

#[tauri::command]
fn send_studio_image_to_book(
    state: State<'_, AppState>,
    studio_image_id: String,
    book_id: String,
    target: String,
    character_id: Option<String>,
) -> Result<String, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    let studio_img = db.get_studio_image(&studio_image_id)?;
    let book = db.get_book(&book_id)?;
    let src = std::path::Path::new(&studio_img.file_path);
    if !src.is_file() {
        return Err("원본 스튜디오 이미지 파일을 찾지 못했어요.".to_string());
    }
    let ext = src
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("png")
        .to_lowercase();

    match target.trim() {
        "character" => {
            let cid = character_id
                .as_deref()
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .ok_or_else(|| "프로필을 적용할 등장인물을 선택해 주세요.".to_string())?;
            let ch = db.get_character(cid)?;
            let chars_dir = db.book_characters_dir(&book_id)?;
            let dest = chars_dir.join(format!("{}.{ext}", uuid::Uuid::new_v4()));
            std::fs::copy(src, &dest)
                .map_err(|_| "캐릭터 프로필 폴더로 이미지를 복사하지 못했어요.".to_string())?;
            db.set_character_avatar(cid, &dest.to_string_lossy(), None, None)?;
            Ok(format!("「{}」의 {} 프로필로 적용했어요!", book.title, ch.name))
        }
        "cover" | "library" => {
            let images_dir = db.book_images_dir(&book_id)?;
            let new_id = uuid::Uuid::new_v4().to_string();
            let dest = images_dir.join(format!("{new_id}.{ext}"));
            std::fs::copy(src, &dest)
                .map_err(|_| "책 보관함으로 이미지를 복사하지 못했어요.".to_string())?;
            let label = if target.trim() == "cover" {
                format!("{} 표지", book.title)
            } else {
                "스튜디오에서 가져온 이미지".to_string()
            };
            db.insert_image(
                &new_id,
                &book_id,
                None,
                &dest.to_string_lossy(),
                &label,
                &label,
                &studio_img.prompt,
                &book.art_style,
                0,
            )?;
            if target.trim() == "cover" {
                db.set_book_cover(&book_id, &new_id)?;
                Ok(format!("「{}」 책 표지로 지정했어요!", book.title))
            } else {
                Ok(format!("「{}」 이미지 보관함에 추가했어요!", book.title))
            }
        }
        _ => Err("지원하지 않는 전송 대상이에요.".to_string()),
    }
}

#[tauri::command]
async fn get_engine_diagnostics(state: State<'_, AppState>) -> Result<EngineDiagnostics, String> {
    let (settings, data_dir) = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        (db.get_settings()?, db.data_dir.clone())
    };
    let hw = local_llm::detect_hardware_profile(&data_dir);
    let (vram_used_mb, vram_total_mb) = local_llm::query_live_vram_usage(hw.vram_mb);
    let (art_st, comfy_api, llm_st, agy_st) = tokio::join!(
        comfyui::get_local_art_engine_status(&settings.comfyui_url),
        comfyui::check_comfyui_status(&settings.comfyui_url),
        local_llm::get_status(&data_dir, Some(&settings.llm_models_dir)),
        agy::check_agy_status(&settings.agy_path),
    );
    let (active_model, gpu_layers, active_preset) = local_llm::active_runtime_snapshot();
    let eff_preset = if active_preset.is_empty() {
        local_llm::resolve_effective_preset(&settings.performance_preset, &data_dir)
    } else {
        active_preset
    };

    Ok(EngineDiagnostics {
        gpu_name: hw.gpu_name,
        vram_used_mb,
        vram_total_mb,
        ram_gb: hw.ram_gb,
        comfyui_installed: art_st.installed,
        comfyui_running: art_st.running,
        comfyui_active_url: comfy_api.url,
        comfyui_dir: art_st.install_dir,
        comfyui_model_count: art_st.installed_models.len(),
        llm_installed: llm_st.installed,
        llm_running: llm_st.running,
        llm_active_model: if !active_model.is_empty() {
            active_model
        } else {
            llm_st.active_model_file
        },
        llm_gpu_layers: gpu_layers,
        llm_preset: eff_preset,
        llm_port: local_llm::EMBEDDED_LLM_PORT,
        llm_model_count: llm_st.installed_models.len(),
        agy_available: agy_st.available,
        logs: local_llm::get_engine_logs(),
    })
}

#[tauri::command]
fn delete_studio_image(state: State<'_, AppState>, image_id: String) -> Result<(), String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.delete_studio_image(&image_id)
}

#[tauri::command]
fn delete_studio_images(
    state: State<'_, AppState>,
    image_ids: Vec<String>,
) -> Result<usize, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.delete_studio_images(&image_ids)
}

#[tauri::command]
fn delete_all_studio_images(state: State<'_, AppState>) -> Result<usize, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.delete_all_studio_images()
}

#[tauri::command]
fn export_studio_images(
    state: State<'_, AppState>,
    image_ids: Vec<String>,
    format: String,
) -> Result<ExportImagesResult, String> {
    let (images, data_dir) = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        (db.list_studio_images()?, db.data_dir.clone())
    };
    let id_set: std::collections::HashSet<String> = image_ids.into_iter().collect();
    let selected: Vec<(String, String)> = images
        .into_iter()
        .filter(|img| id_set.contains(&img.id))
        .map(|img| {
            let label = if !img.model_name.trim().is_empty() {
                img.model_name
                    .trim_end_matches(".safetensors")
                    .trim_end_matches(".ckpt")
                    .to_string()
            } else {
                "studio".to_string()
            };
            (img.file_path, label)
        })
        .collect();

    let res = export::export_images_bundle(&selected, "Studio", &format, &data_dir)?;
    let _ = export::open_path_in_explorer(&res.path);
    Ok(res)
}

#[tauri::command]
async fn edit_image(
    app: AppHandle,
    state: State<'_, AppState>,
    input: EditImageInput,
) -> Result<EditImageResult, String> {
    let mode = match input.mode.trim().to_lowercase().as_str() {
        "inpaint" => "inpaint",
        "upscale" => "upscale",
        _ => "img2img",
    };
    let denoise = input.denoise.unwrap_or(match mode {
        "inpaint" => 0.68,
        "upscale" => 0.30,
        _ => 0.55,
    });
    let scale_factor = input.scale_factor.unwrap_or(2.0);
    let settings = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        db.get_settings()?
    };

    if input.source_type == "studio" {
        let (src, studio_dir) = {
            let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
            (db.get_studio_image(&input.source_id)?, db.studio_images_dir()?)
        };
        let prompt = if input.prompt.trim().is_empty() {
            src.prompt.clone()
        } else {
            input.prompt.trim().to_string()
        };
        let neg = input
            .negative_prompt
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(&src.negative_prompt)
            .to_string();
        let pref_ckpt = input
            .model_name
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .or_else(|| {
                if !src.model_name.trim().is_empty() {
                    Some(src.model_name.as_str())
                } else {
                    None
                }
            });

        let (image_id, saved_path, w, h, used_ckpt) = comfyui_ext::edit_image_via_comfyui(
            &app,
            &settings,
            "studio",
            std::path::Path::new(&src.file_path),
            &studio_dir,
            mode,
            &prompt,
            &neg,
            denoise,
            input.mask_data_url.as_deref(),
            scale_factor,
            pref_ckpt,
        )
        .await?;

        let label_prefix = match mode {
            "inpaint" => "[부분 수정] ",
            "upscale" => "[업스케일] ",
            _ => "[Img2Img] ",
        };
        let saved_prompt = if prompt.starts_with('[') {
            prompt
        } else {
            format!("{label_prefix}{prompt}")
        };

        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        let created = db.insert_studio_image(
            &image_id,
            &saved_path.to_string_lossy(),
            &saved_prompt,
            &neg,
            "comfyui",
            &used_ckpt,
            w,
            h,
        )?;
        Ok(EditImageResult {
            source_type: "studio".to_string(),
            library_image: None,
            studio_image: Some(created),
        })
    } else {
        let (src, book, book_dir) = {
            let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
            let img = db.get_image(&input.source_id)?;
            let b = db.get_book(&img.book_id)?;
            let dir = db.book_images_dir(&b.id)?;
            (img, b, dir)
        };
        let prompt = if input.prompt.trim().is_empty() {
            src.prompt.clone()
        } else {
            input.prompt.trim().to_string()
        };
        let neg = input
            .negative_prompt
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(&settings.comfyui_negative_prompt)
            .to_string();
        let pref_ckpt = input
            .model_name
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .or(book.image_model.as_deref());

        let (image_id, saved_path, _w, _h, _used_ckpt) = comfyui_ext::edit_image_via_comfyui(
            &app,
            &settings,
            &book.id,
            std::path::Path::new(&src.file_path),
            &book_dir,
            mode,
            &prompt,
            &neg,
            denoise,
            input.mask_data_url.as_deref(),
            scale_factor,
            pref_ckpt,
        )
        .await?;

        let suffix = match mode {
            "inpaint" => " · 부분 수정",
            "upscale" => " · 고화질 업스케일",
            _ => " · Img2Img",
        };
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        let created = db.insert_image(
            &image_id,
            &book.id,
            src.message_id.as_deref(),
            &saved_path.to_string_lossy(),
            &format!("{}{suffix}", src.caption),
            &format!("{}{suffix}", src.scene_title),
            &prompt,
            &src.art_style,
            src.turn_index,
        )?;
        Ok(EditImageResult {
            source_type: "library".to_string(),
            library_image: Some(created),
            studio_image: None,
        })
    }
}

#[tauri::command]
async fn animate_image(
    app: AppHandle,
    state: State<'_, AppState>,
    input: AnimateImageInput,
) -> Result<AnimateImageResult, String> {
    let engine = input
        .engine
        .as_deref()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or("ltxv_fast")
        .to_string();
    let duration_secs = input.duration_secs.unwrap_or(3).clamp(2, 5);
    let motion_prompt = input.motion_prompt.unwrap_or_default();
    let engine_label = if engine == "wan22_quality" {
        "Wan 2.2 5B (모션)"
    } else {
        "LTX-Video 2B (모션)"
    };

    if input.source_type == "studio" {
        let (src, settings, studio_dir) = {
            let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
            let src = db.get_studio_image(&input.source_id)?;
            let settings = db.get_settings()?;
            let dir = db.studio_images_dir()?;
            (src, settings, dir)
        };
        let combined_prompt = if motion_prompt.trim().is_empty() {
            src.prompt.clone()
        } else {
            format!("{}, {}", motion_prompt.trim(), src.prompt)
        };
        let (new_id, saved_path, w, h) = comfyui::animate_image_via_comfyui(
            &app,
            &settings,
            "studio",
            Some("studio"),
            std::path::Path::new(&src.file_path),
            &combined_prompt,
            &engine,
            duration_secs,
            &studio_dir,
        )
        .await?;

        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        let created = db.insert_studio_image(
            &new_id,
            &saved_path.to_string_lossy(),
            &combined_prompt,
            &src.negative_prompt,
            "comfyui",
            engine_label,
            w,
            h,
        )?;
        Ok(AnimateImageResult {
            source_type: "studio".to_string(),
            library_image: None,
            studio_image: Some(created),
        })
    } else {
        let (src, settings, images_dir) = {
            let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
            let src = db.get_image(&input.source_id)?;
            let settings = db.get_settings()?;
            let dir = db.book_images_dir(&src.book_id)?;
            (src, settings, dir)
        };
        let combined_prompt = if motion_prompt.trim().is_empty() {
            src.prompt.clone()
        } else {
            format!("{}, {}", motion_prompt.trim(), src.prompt)
        };
        let (new_id, saved_path, _w, _h) = comfyui::animate_image_via_comfyui(
            &app,
            &settings,
            &src.book_id,
            src.message_id.as_deref(),
            std::path::Path::new(&src.file_path),
            &combined_prompt,
            &engine,
            duration_secs,
            &images_dir,
        )
        .await?;

        let caption = if src.caption.contains("모션") {
            src.caption.clone()
        } else {
            format!("{} (움직이는 이미지)", src.caption)
        };
        let scene_title = if src.scene_title.trim().is_empty() {
            "움직이는 장면".to_string()
        } else {
            src.scene_title.clone()
        };

        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        let created = db.insert_image(
            &new_id,
            &src.book_id,
            src.message_id.as_deref(),
            &saved_path.to_string_lossy(),
            &caption,
            &scene_title,
            &combined_prompt,
            engine_label,
            src.turn_index,
        )?;
        Ok(AnimateImageResult {
            source_type: "library".to_string(),
            library_image: Some(created),
            studio_image: None,
        })
    }
}

#[tauri::command]
fn list_works(state: State<'_, AppState>, book_id: String) -> Result<Vec<Work>, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.list_works(&book_id)
}

#[tauri::command]
async fn transform_book_to_work(
    app: AppHandle,
    state: State<'_, AppState>,
    book_id: String,
    title: String,
    format: String,
    custom_instruction: String,
) -> Result<Work, String> {
    let (book, settings, data_dir, messages, images, scratch_dir) = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        let book = db.get_book(&book_id)?;
        let settings = db.get_settings()?;
        let data_dir = db.data_dir.clone();
        let messages = db.list_messages(&book_id)?;
        let images = db.list_images(&book_id)?;
        let scratch_dir = db.book_dir(&book_id).join("scratch");
        (book, settings, data_dir, messages, images, scratch_dir)
    };

    if messages.is_empty() {
        return Err("아직 플레이한 채팅 기록이 없습니다. 먼저 이야기를 시작해 보세요.".to_string());
    }

    let final_title = if title.trim().is_empty() {
        format!("{} ({})", book.title, format)
    } else {
        title.trim().to_string()
    };

    let provider = resolve_chat_provider(Some(&book), &settings);
    let markdown = if provider == "openai_compat" {
        llm::transform_book_via_llm(
            &app,
            &settings,
            &book,
            &messages,
            &images,
            &final_title,
            &format,
            &custom_instruction,
        )
        .await?
    } else if provider == "embedded" {
        let (emb, _device) = embedded_session(&data_dir, &settings, true).await?;
        llm::transform_book_via_llm(
            &app,
            &emb,
            &book,
            &messages,
            &images,
            &final_title,
            &format,
            &custom_instruction,
        )
        .await?
    } else {
        agy::transform_book_via_agy(
            &app,
            &settings,
            &book,
            &messages,
            &images,
            &final_title,
            &format,
            &custom_instruction,
            &scratch_dir,
        )
        .await?
    };

    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.insert_work(&book_id, &final_title, &format, &custom_instruction, &markdown)
}

#[tauri::command]
fn update_work(
    state: State<'_, AppState>,
    work_id: String,
    title: String,
    content_markdown: String,
) -> Result<Work, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.update_work(&work_id, &title, &content_markdown)
}

#[tauri::command]
fn delete_work(state: State<'_, AppState>, work_id: String) -> Result<(), String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.delete_work(&work_id)
}

#[tauri::command]
fn export_work(
    state: State<'_, AppState>,
    book_id: String,
    work_id: String,
    export_format: String,
) -> Result<ExportResult, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    let book = db.get_book(&book_id)?;
    let work = db.get_work(&work_id)?;
    let images = db.list_images(&book_id)?;

    match export_format.as_str() {
        "markdown" | "md" => export::export_work_as_markdown(&db, &book, &work, &images),
        _ => export::export_work_as_html(&db, &book, &work, &images),
    }
}

#[tauri::command]
async fn get_image_thumbnails(
    state: State<'_, AppState>,
    paths: Vec<String>,
) -> Result<std::collections::HashMap<String, String>, String> {
    let thumbs_dir = {
        let db = state
            .db
            .lock()
            .map_err(|_| "잠시 저장소에 접근할 수 없어요.".to_string())?;
        db.data_dir.join("thumbs")
    };

    tokio::task::spawn_blocking(move || {
        use std::collections::HashMap;
        use std::path::Path;

        let _ = std::fs::create_dir_all(&thumbs_dir);
        let mut out: HashMap<String, String> = HashMap::new();

        for raw_path in paths {
            let trimmed = raw_path.trim();
            if trimmed.is_empty() {
                continue;
            }
            let src = Path::new(trimmed);
            if !src.is_file() {
                continue;
            }
            let ext = src
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("")
                .to_lowercase();
            // Keep animated WebP/GIF untouched so motion previews stay animated
            if ext != "png" && ext != "jpg" && ext != "jpeg" {
                continue;
            }

            // Deterministic FNV-1a 64-bit cache key from path + modified timestamp
            let mtime_secs = std::fs::metadata(src)
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
                .unwrap_or(0);
            let mut h: u64 = 0xcbf29ce484222325;
            for b in trimmed.as_bytes().iter().chain(mtime_secs.to_le_bytes().iter()) {
                h ^= *b as u64;
                h = h.wrapping_mul(0x100000001b3);
            }
            let thumb_path = thumbs_dir.join(format!("{h:016x}.jpg"));

            if !thumb_path.exists() {
                if let Ok(img) = image::open(src) {
                    let thumb = img.thumbnail(420, 420);
                    let rgb = thumb.to_rgb8();
                    let tmp_path = thumbs_dir.join(format!("{h:016x}.tmp.jpg"));
                    if let Ok(mut f) = std::fs::File::create(&tmp_path) {
                        let mut enc =
                            image::codecs::jpeg::JpegEncoder::new_with_quality(&mut f, 82);
                        if enc.encode_image(&rgb).is_ok() {
                            let _ = std::fs::rename(&tmp_path, &thumb_path);
                        } else {
                            let _ = std::fs::remove_file(&tmp_path);
                        }
                    }
                }
            }

            if thumb_path.exists() {
                out.insert(
                    raw_path,
                    thumb_path.to_string_lossy().to_string(),
                );
            }
        }
        out
    })
    .await
    .map_err(|_| "썸네일 생성에 실패했어요.".to_string())
}

#[tauri::command]
async fn cancel_image_generation(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let url = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        db.get_settings()?.comfyui_url
    };
    let msg = comfyui::cancel_all_comfyui_jobs(&url).await?;
    let _ = app.emit(
        "image-progress",
        models::ImageProgressPayload {
            book_id: "studio".to_string(),
            message_id: None,
            status: "cancelled".to_string(),
            detail: msg.clone(),
        },
    );
    Ok(msg)
}

#[tauri::command]
async fn free_comfyui_memory(state: State<'_, AppState>) -> Result<String, String> {
    let url = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        db.get_settings()?.comfyui_url
    };
    comfyui::free_comfyui_memory(&url).await
}

#[tauri::command]
async fn get_face_lock_status(state: State<'_, AppState>) -> Result<FaceLockStatus, String> {
    let url = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        db.get_settings()?.comfyui_url
    };
    Ok(comfyui_ext::get_face_lock_status(&url).await)
}

#[tauri::command]
async fn install_face_lock_pack(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<FaceLockStatus, String> {
    let url = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        db.get_settings()?.comfyui_url
    };
    comfyui_ext::install_face_lock_pack(&app, &url).await
}

#[tauri::command]
fn create_full_backup(
    state: State<'_, AppState>,
    destination: Option<String>,
) -> Result<BackupResult, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    let dest = destination.as_deref().unwrap_or("downloads");
    backup::create_full_backup(&db, dest, None)
}

#[tauri::command]
fn list_backups(state: State<'_, AppState>) -> Result<Vec<BackupEntry>, String> {
    let data_dir = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        db.data_dir.clone()
    };
    Ok(backup::list_backups(&data_dir))
}

#[tauri::command]
async fn pick_backup_zip() -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(backup::pick_backup_zip_dialog)
        .await
        .map_err(|_| "파일 선택 작업이 중단되었어요.".to_string())?
}

#[tauri::command]
fn restore_full_backup(
    state: State<'_, AppState>,
    zip_path: String,
) -> Result<RestoreResult, String> {
    backup::restore_full_backup(&state.db, std::path::Path::new(zip_path.trim()))
}

#[tauri::command]
fn detect_gdrive_folders() -> Vec<GoogleDriveDetectedFolder> {
    gdrive_sync::detect_google_drive_folders()
}

#[tauri::command]
async fn pick_gdrive_sync_folder() -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(gdrive_sync::pick_sync_folder_dialog)
        .await
        .map_err(|_| "폴더 선택 작업이 중단되었어요.".to_string())?
}

#[tauri::command]
async fn start_gdrive_oauth_login(
    state: State<'_, AppState>,
    client_id: String,
    client_secret: Option<String>,
) -> Result<GoogleDriveOAuthResult, String> {
    gdrive_sync::start_gdrive_oauth_login(
        &state.db,
        &client_id,
        client_secret.as_deref().unwrap_or(""),
    )
    .await
}

#[tauri::command]
fn disconnect_gdrive_oauth(state: State<'_, AppState>) -> Result<AppSettings, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    let mut s = db.get_settings()?;
    s.gdrive_oauth_refresh_token.clear();
    s.gdrive_account_email.clear();
    s.gdrive_remote_folder_id.clear();
    s.gdrive_remote_folder_name.clear();
    if s.gdrive_sync_mode == "oauth" {
        s.gdrive_sync_enabled = false;
    }
    if let Ok(payload) = serde_json::to_string_pretty(&s) {
        let _ = std::fs::write(db.settings_json_path(), payload.as_bytes());
    }
    Ok(s)
}

#[tauri::command]
async fn list_gdrive_folders(
    state: State<'_, AppState>,
    parent_id: Option<String>,
) -> Result<Vec<GoogleDriveRemoteFolder>, String> {
    gdrive_sync::list_remote_folders(&state.db, parent_id.as_deref()).await
}

#[tauri::command]
async fn create_gdrive_folder(
    state: State<'_, AppState>,
    name: String,
    parent_id: Option<String>,
) -> Result<GoogleDriveRemoteFolder, String> {
    gdrive_sync::create_remote_folder(&state.db, &name, parent_id.as_deref()).await
}

#[tauri::command]
async fn upload_images_to_gdrive(
    app: AppHandle,
    state: State<'_, AppState>,
    file_paths: Option<Vec<String>>,
) -> Result<GoogleDriveSyncResult, String> {
    let res = gdrive_sync::upload_images_to_gdrive(&state.db, file_paths).await;
    if let Ok(ref ok) = res {
        let _ = app.emit("gdrive-sync-status", ok);
        let _ = app.emit("gdrive-synced-files-updated", ());
    }
    res
}

#[tauri::command]
fn list_gdrive_uploaded_paths(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.list_gdrive_uploaded_paths()
}

#[tauri::command]
async fn delete_images_from_gdrive(
    app: AppHandle,
    state: State<'_, AppState>,
    file_paths: Vec<String>,
) -> Result<GoogleDriveSyncResult, String> {
    let res = gdrive_sync::delete_images_from_gdrive(&state.db, file_paths).await;
    if let Ok(ref ok) = res {
        let _ = app.emit("gdrive-sync-status", ok);
        let _ = app.emit("gdrive-synced-files-updated", ());
    }
    res
}

#[tauri::command]
async fn sync_gdrive_now(
    app: AppHandle,
    state: State<'_, AppState>,
    direction: Option<String>,
) -> Result<GoogleDriveSyncResult, String> {
    let dir = direction.as_deref().unwrap_or("auto");
    let _ = app.emit(
        "gdrive-sync-status",
        GoogleDriveSyncResult {
            status: "syncing".to_string(),
            mode: String::new(),
            direction: dir.to_string(),
            detail: "Google Drive와 동기화하고 있어요...".to_string(),
            last_synced_at: String::new(),
            reloaded: false,
            book_count: 0,
            message_count: 0,
            image_count: 0,
        },
    );
    match gdrive_sync::run_gdrive_sync(&state.db, dir).await {
        Ok(res) => {
            let _ = app.emit("gdrive-sync-status", &res);
            let _ = app.emit("gdrive-synced-files-updated", ());
            Ok(res)
        }
        Err(err) => {
            let _ = app.emit(
                "gdrive-sync-status",
                GoogleDriveSyncResult {
                    status: "error".to_string(),
                    mode: String::new(),
                    direction: dir.to_string(),
                    detail: err.clone(),
                    last_synced_at: String::new(),
                    reloaded: false,
                    book_count: 0,
                    message_count: 0,
                    image_count: 0,
                },
            );
            Err(err)
        }
    }
}

#[tauri::command]
fn open_in_explorer(path: String) -> Result<(), String> {
    export::open_path_in_explorer(&path)
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    app.exit(0);
}

#[tauri::command]
async fn get_voice_engine_status(state: State<'_, AppState>) -> Result<VoiceEngineStatus, String> {
    let (data_dir, url) = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        let s = db.get_settings()?;
        (db.data_dir.clone(), s.voice_engine_url)
    };
    Ok(voice_tts::get_voice_engine_status(&data_dir, &url).await)
}

#[tauri::command]
async fn install_local_voice_engine(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<VoiceEngineStatus, String> {
    let (data_dir, url) = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        let s = db.get_settings()?;
        (db.data_dir.clone(), s.voice_engine_url)
    };
    voice_tts::install_local_voice_engine(&app, &data_dir, &url).await
}

#[tauri::command]
async fn start_local_voice_engine(
    state: State<'_, AppState>,
) -> Result<VoiceEngineStatus, String> {
    let (data_dir, url) = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        let s = db.get_settings()?;
        (db.data_dir.clone(), s.voice_engine_url)
    };
    voice_tts::start_local_voice_engine(&data_dir, &url).await
}

#[tauri::command]
async fn free_voice_engine_memory(state: State<'_, AppState>) -> Result<String, String> {
    let url = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        db.get_settings()?.voice_engine_url
    };
    voice_tts::free_voice_engine_memory(&url).await
}

#[tauri::command]
async fn pick_audio_file() -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(voice_tts::pick_audio_file_dialog)
        .await
        .map_err(|_| "파일 선택 작업이 중단되었어요.".to_string())?
}

#[tauri::command]
fn list_voice_samples(state: State<'_, AppState>) -> Result<Vec<VoiceSample>, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.list_voice_samples()
}

#[tauri::command]
fn create_voice_sample(
    state: State<'_, AppState>,
    input: CreateVoiceSampleInput,
) -> Result<VoiceSample, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    voice_tts::create_voice_sample(&db, input)
}

#[tauri::command]
fn delete_voice_sample(state: State<'_, AppState>, sample_id: String) -> Result<(), String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.delete_voice_sample(&sample_id)
}

#[tauri::command]
fn list_studio_voices(state: State<'_, AppState>) -> Result<Vec<StudioVoice>, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.list_studio_voices()
}

#[tauri::command]
async fn generate_voice(
    state: State<'_, AppState>,
    input: GenerateVoiceInput,
) -> Result<StudioVoice, String> {
    voice_tts::synthesize_voice(&state.db, input).await
}

#[tauri::command]
fn toggle_studio_voice_favorite(
    state: State<'_, AppState>,
    voice_id: String,
) -> Result<bool, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.toggle_studio_voice_favorite(&voice_id)
}

#[tauri::command]
fn delete_studio_voice(state: State<'_, AppState>, voice_id: String) -> Result<(), String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.delete_studio_voice(&voice_id)
}

#[tauri::command]
fn delete_all_studio_voices(state: State<'_, AppState>) -> Result<usize, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.delete_all_studio_voices()
}

fn show_and_focus_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let data_dir = resolve_data_dir(app.handle());
            let database = Database::init(data_dir)
                .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e))?;
            let comfyui_url = database
                .get_settings()
                .map(|s| s.comfyui_url)
                .unwrap_or_else(|_| "http://127.0.0.1:8188".to_string());
            app.manage(AppState {
                db: Mutex::new(database),
            });

            // Build native system tray icon so closing the window keeps background work alive
            {
                use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
                use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

                let show_item =
                    MenuItem::with_id(app, "tray_show", "StoryChat 열기", true, None::<&str>)?;
                let stop_free_item = MenuItem::with_id(
                    app,
                    "tray_stop_free",
                    "작업 중지 · GPU 메모리 비우기",
                    true,
                    None::<&str>,
                )?;
                let sep = PredefinedMenuItem::separator(app)?;
                let quit_item =
                    MenuItem::with_id(app, "tray_quit", "완전히 종료", true, None::<&str>)?;
                let menu =
                    Menu::with_items(app, &[&show_item, &stop_free_item, &sep, &quit_item])?;

                let mut tray_builder = TrayIconBuilder::with_id("storychat-tray")
                    .tooltip("StoryChat — 클릭해서 창 열기 (백그라운드 실행 중)")
                    .menu(&menu)
                    .show_menu_on_left_click(false)
                    .on_menu_event(|app_handle, event| match event.id.as_ref() {
                        "tray_show" => show_and_focus_main_window(app_handle),
                        "tray_stop_free" => {
                            let url = app_handle
                                .try_state::<AppState>()
                                .and_then(|s| {
                                    let db = s.db.lock().ok()?;
                                    db.get_settings().ok().map(|cfg| cfg.comfyui_url)
                                })
                                .unwrap_or_else(|| "http://127.0.0.1:8188".to_string());
                            tauri::async_runtime::spawn(async move {
                                let _ = comfyui::cancel_all_comfyui_jobs(&url).await;
                            });
                        }
                        "tray_quit" => {
                            app_handle.exit(0);
                        }
                        _ => {}
                    })
                    .on_tray_icon_event(|tray, event| match event {
                        TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        }
                        | TrayIconEvent::DoubleClick {
                            button: MouseButton::Left,
                            ..
                        } => {
                            show_and_focus_main_window(tray.app_handle());
                        }
                        _ => {}
                    });

                if let Some(icon) = app.default_window_icon().cloned() {
                    tray_builder = tray_builder.icon(icon);
                }
                let _ = tray_builder.build(app);
            }

            // Auto-start local art engine (ComfyUI) silently in the background when installed
            let app_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let st = comfyui::get_local_art_engine_status(&comfyui_url).await;
                if st.installed && !st.running {
                    if let Ok(started) = comfyui::start_local_art_engine(&comfyui_url).await {
                        let _ = app_handle.emit("local-art-engine-status", started);
                    }
                }
            });

            // Background storage hygiene: clean old installers, orphan thumbnails, ComfyUI leftovers, and truncate WAL
            let hygiene_app = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_secs(3)).await;
                let _ = tokio::task::spawn_blocking(move || {
                    let mut total_cleaned = 0usize;
                    if let Some(state) = hygiene_app.try_state::<AppState>() {
                        if let Ok(db) = state.db.lock() {
                            total_cleaned += db.run_storage_hygiene();
                        }
                    }
                    total_cleaned += comfyui::sweep_stale_comfyui_storychat_temp_files();
                    if total_cleaned > 0 {
                        local_llm::push_engine_log(
                            "StorageHygiene",
                            format!("불필요한 임시·캐시 파일 {total_cleaned}개를 자동 정리했어요."),
                        );
                    }
                })
                .await;
            });

            // Background Google Drive Auto-Sync scheduler (runs on startup, on data changes, and periodically)
            let sync_app = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_secs(5)).await;
                loop {
                    let (enabled, interval_mins) = sync_app
                        .try_state::<AppState>()
                        .and_then(|s| {
                            let db = s.db.lock().ok()?;
                            let cfg = db.get_settings().ok()?;
                            Some((cfg.gdrive_sync_enabled, cfg.gdrive_sync_interval_mins.clamp(1, 120)))
                        })
                        .unwrap_or((false, 5));

                    if enabled {
                        if let Some(state) = sync_app.try_state::<AppState>() {
                            if let Ok(res) = gdrive_sync::run_gdrive_sync(&state.db, "auto").await {
                                let _ = sync_app.emit("gdrive-sync-status", &res);
                                let _ = sync_app.emit("gdrive-synced-files-updated", ());
                            }
                        }
                    }

                    let wait_secs = (interval_mins.max(1) as u64) * 60;
                    tokio::select! {
                        _ = tokio::time::sleep(std::time::Duration::from_secs(wait_secs)) => {}
                        _ = gdrive_sync::sync_notify().notified() => {
                            // Debounce rapid turns/images so they sync cleanly together
                            tokio::time::sleep(std::time::Duration::from_secs(6)).await;
                        }
                    }
                }
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let minimize_to_tray = window
                    .app_handle()
                    .try_state::<AppState>()
                    .and_then(|s| {
                        let db = s.db.lock().ok()?;
                        db.get_settings().ok().map(|cfg| cfg.minimize_to_tray)
                    })
                    .unwrap_or(true);
                if minimize_to_tray {
                    api.prevent_close();
                    let _ = window.hide();
                    local_llm::push_engine_log(
                        "System",
                        "창을 시스템 트레이로 숨겼어요. 백그라운드 작업이 계속 유지돼요.",
                    );
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            check_agy_status,
            check_comfyui_status,
            check_llm_status,
            get_local_art_engine_status,
            start_local_art_engine,
            install_local_art_engine,
            get_hardware_profile,
            get_embedded_prompt_engine_status,
            install_embedded_prompt_engine,
            download_embedded_llm_model,
            delete_embedded_llm_model,
            download_comfyui_model,
            check_for_updates,
            download_and_install_update,
            open_external_url,
            get_settings,
            save_settings,
            export_settings_backup,
            import_settings_json,
            reset_settings,
            generate_random_themes,
            generate_story_ideas,
            list_books,
            get_book,
            create_book,
            update_book,
            update_book_story_memory,
            delete_book,
            set_book_cover,
            list_messages,
            reset_book_chat,
            update_message_content,
            rewind_chat_to_message,
            start_book_opening,
            send_chat_message,
            refresh_choices,
            regenerate_last_turn,
            list_images,
            generate_scene_image,
            repair_scene_image,
            toggle_image_favorite,
            delete_image,
            delete_images,
            delete_all_book_images,
            export_book_images,
            list_characters,
            upsert_character,
            delete_character,
            adjust_character_affinity,
            list_lorebook_entries,
            upsert_lorebook_entry,
            delete_lorebook_entry,
            generate_character_design,
            generate_character_avatar,
            list_studio_images,
            generate_studio_image,
            enhance_studio_prompt,
            toggle_studio_image_favorite,
            send_studio_image_to_book,
            get_engine_diagnostics,
            delete_studio_image,
            delete_studio_images,
            delete_all_studio_images,
            export_studio_images,
            edit_image,
            animate_image,
            list_works,
            transform_book_to_work,
            update_work,
            delete_work,
            export_work,
            get_image_thumbnails,
            cancel_image_generation,
            free_comfyui_memory,
            get_face_lock_status,
            install_face_lock_pack,
            create_full_backup,
            list_backups,
            pick_backup_zip,
            restore_full_backup,
            detect_gdrive_folders,
            pick_gdrive_sync_folder,
            start_gdrive_oauth_login,
            disconnect_gdrive_oauth,
            list_gdrive_folders,
            create_gdrive_folder,
            upload_images_to_gdrive,
            list_gdrive_uploaded_paths,
            delete_images_from_gdrive,
            sync_gdrive_now,
            open_in_explorer,
            quit_app,
            get_voice_engine_status,
            install_local_voice_engine,
            start_local_voice_engine,
            free_voice_engine_memory,
            pick_audio_file,
            list_voice_samples,
            create_voice_sample,
            delete_voice_sample,
            list_studio_voices,
            generate_voice,
            toggle_studio_voice_favorite,
            delete_studio_voice,
            delete_all_studio_voices,
        ])
        .build(tauri::generate_context!())
        .expect("error while building StoryChat")
        .run(|app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                if let Some(state) = app_handle.try_state::<AppState>() {
                    if let Ok(db) = state.db.lock() {
                        db.checkpoint_and_optimize();
                    }
                }
                comfyui::shutdown_cleanup_comfyui_on_exit();
                local_llm::shutdown_embedded_llm();
                voice_tts::shutdown_local_voice_engine();
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn story_meta_parsing_and_streaming_strip() {
        let raw = "안개 낀 부두에서 13번째 종소리가 울려 퍼졌다.\n\n<!--STORYCHAT_META {\"scene_title\":\"안개 낀 부두\",\"mood\":\"신비로움\",\"should_generate_image\":true,\"image_prompt\":\"Misty harbor at midnight\",\"choices\":[\"문을 연다\",\"기다린다\"]} -->";
        let (narrative, meta) = agy::extract_story_meta(raw);
        assert_eq!(narrative, "안개 낀 부두에서 13번째 종소리가 울려 퍼졌다.");
        assert_eq!(meta.scene_title.as_deref(), Some("안개 낀 부두"));
        assert_eq!(meta.mood.as_deref(), Some("신비로움"));
        assert!(meta.should_generate_image);
        assert_eq!(meta.choices.len(), 2);

        let partial = "이야기 본문\n<!--STORYCHAT_META {\"scene_title\":";
        assert_eq!(agy::strip_partial_meta_for_display(partial), "이야기 본문");
    }

    #[test]
    fn preview_limits_and_partial_story_metadata() {
        assert_eq!(preview_dimensions(1152, 768), (896, 640));
        assert_eq!(preview_dimensions(768, 1152), (640, 896));
        assert_eq!(preview_dimensions(768, 768), (768, 768));
        let (body, meta) = agy::extract_story_meta(
            r#"무대가 밝아졌다.
<!--STORYCHAT_META {"scene_key":"극장","should_generate_image":false,"choices":["#,
        );
        assert_eq!(body, "무대가 밝아졌다.");
        assert!(!meta.should_generate_image);
        assert_eq!(meta.scene_key.as_deref(), Some("극장"));
        let leaked = "항구의 아침이었다.\n**scene key: 항구 아침**\n메모";
        assert_eq!(agy::strip_partial_meta_for_display(leaked), "항구의 아침이었다.");
        assert_eq!(agy::extract_story_meta(leaked).0, "항구의 아침이었다.");
    }

    #[tokio::test]
    async fn chat_precedes_queued_art_without_interrupting_active_job() {
        let active = local_llm::reserve_device(false).await;
        let queued = tokio::spawn(local_llm::reserve_device(false));
        tokio::task::yield_now().await;
        let chat = tokio::spawn(local_llm::reserve_device(true));
        tokio::task::yield_now().await;
        assert!(!chat.is_finished());
        drop(active);
        let limit = std::time::Duration::from_secs(2);
        let chat_guard = tokio::time::timeout(limit, chat).await.unwrap().unwrap();
        assert!(!queued.is_finished());
        drop(chat_guard);
        drop(tokio::time::timeout(limit, queued).await.unwrap().unwrap());
    }

    #[test]
    fn upgrade_preserves_messages_and_can_run_twice() {
        let dir = std::env::temp_dir().join(format!("storychat_upgrade_{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let legacy = rusqlite::Connection::open(dir.join("storychat.db")).unwrap();
        legacy.execute_batch("CREATE TABLE messages (
            id TEXT, book_id TEXT, role TEXT, content TEXT, scene_title TEXT, mood TEXT,
            image_prompt TEXT, choices_json TEXT, turn_index INTEGER, created_at TEXT);
            INSERT INTO messages VALUES ('1','old','assistant','기존 본문',NULL,NULL,NULL,'[]',1,'');")
            .unwrap();
        drop(legacy);
        for _ in 0..2 {
            let db = Database::init(dir.clone()).unwrap();
            let messages = db.list_messages("old").unwrap();
            assert_eq!(messages[0].content, "기존 본문");
            assert!(messages[0].memory_note.is_none());
        }
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn sqlite_lifecycle_and_exports_with_illustrations() {
        let tmp = std::env::temp_dir().join(format!("storychat_test_{}", uuid::Uuid::new_v4()));
        let db = Database::init(tmp.clone()).expect("db init");

        let book = db
            .create_book(CreateBookInput {
                title: "안개 항구".to_string(),
                subtitle: Some("테스트 부제".to_string()),
                genre: "판타지".to_string(),
                concept: "안개 낀 항구의 시계수리공".to_string(),
                characters: Some("엘레나".to_string()),
                art_style: "Watercolor".to_string(),
                narrator_tone: None,
                auto_image: Some(true),
                is_adult: Some(true),
                adult_intensity: None,
                player_gender: Some("male".to_string()),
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
            .expect("create book");
        assert!(book.is_adult);

        let msg = db
            .insert_message(
                &book.id,
                "assistant",
                "종소리가 울렸다.",
                Some("첫 장면"),
                Some("긴장"),
                Some("Harbor bells"),
                &["확인한다".to_string()],
                1,
                Some(&agy::StoryMeta {
                    scene_key: Some("안개 항구".into()),
                    memory_note: Some("엘레나가 종을 울렸다.".into()),
                    ..Default::default()
                }),
            )
            .expect("insert msg");
        let history = db.list_messages(&book.id).unwrap();
        assert_eq!(history[0].memory_note.as_deref(), Some("엘레나가 종을 울렸다."));
        let mut meta = agy::StoryMeta {
            scene_key: Some("안개 항구".into()),
            should_generate_image: true,
            ..Default::default()
        };
        assert!(should_draw_scene(true, &[], &meta));
        assert!(!should_draw_scene(true, &history, &meta));
        meta.scene_key = Some("안개·항구".into());
        assert!(!should_draw_scene(true, &history, &meta));
        meta.scene_key = Some("산길".into());
        assert!(should_draw_scene(true, &history, &meta));
        assert!(!should_draw_scene(false, &history, &meta));
        meta.should_generate_image = false;
        assert!(!should_draw_scene(true, &history, &meta));

        let img_dir = db.book_images_dir(&book.id).expect("img dir");
        let img_path = img_dir.join("img1.png");
        fs::write(&img_path, b"\x89PNG\r\n\x1a\nFAKEPNGDATA").expect("write fake png");

        let img = db
            .insert_image(
                "img1",
                &book.id,
                Some(&msg.id),
                &img_path.to_string_lossy(),
                "안개 항구 일러스트",
                "첫 장면",
                "Harbor bells",
                "Watercolor",
                1,
            )
            .expect("insert image");

        let work = db
            .insert_work(
                &book.id,
                "안개 항구 소설판",
                "novel",
                "",
                "## 제1장\n\n종소리가 울렸다.\n\n![안개 항구 일러스트](storychat-img://img1)\n",
            )
            .expect("insert work");

        let refreshed_book = db.get_book(&book.id).expect("get book");
        assert_eq!(refreshed_book.cover_image_id.as_deref(), Some("img1"));
        assert_eq!(refreshed_book.message_count, 1);
        assert_eq!(refreshed_book.image_count, 1);
        assert_eq!(refreshed_book.work_count, 1);

        let html_res =
            export::export_work_as_html(&db, &refreshed_book, &work, &[img.clone()])
                .expect("html export");
        let html_content = fs::read_to_string(&html_res.file_path).expect("read html");
        assert!(html_content.contains("data:image/png;base64,"));
        assert!(html_content.contains("안개 항구 일러스트"));

        let md_res = export::export_work_as_markdown(&db, &refreshed_book, &work, &[img])
            .expect("md export");
        let md_content = fs::read_to_string(&md_res.file_path).expect("read md");
        assert!(md_content.contains("./images/scene_01_img1.png"));

        let _ = fs::remove_dir_all(tmp);
    }

    #[test]
    fn character_sync_and_scene_identity_lock() {
        let tmp = std::env::temp_dir().join(format!("storychat_chars_{}", uuid::Uuid::new_v4()));
        let db = Database::init(tmp.clone()).expect("db init");

        let book = db
            .create_book(CreateBookInput {
                title: "붉은 시계탑".to_string(),
                subtitle: None,
                genre: "다크 판타지".to_string(),
                concept: "시간이 멈춘 탑".to_string(),
                characters: Some(
                    "- 엘레나 (여성): 비밀을 감춘 의뢰인\n- 카엘 (남성) - 냉혹한 시계공".to_string(),
                ),
                art_style: "2D webtoon".to_string(),
                narrator_tone: None,
                auto_image: Some(true),
                is_adult: Some(false),
                adult_intensity: None,
                player_gender: Some("male".to_string()),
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
            .expect("create book");

        let chars = db.list_characters(&book.id).expect("list chars");
        assert_eq!(chars.len(), 3);
        assert!(chars[0].is_protagonist);
        assert_eq!(chars[0].name, "나");
        assert_eq!(chars[0].gender, "male");
        assert_eq!(chars[1].name, "엘레나");
        assert_eq!(chars[1].gender, "female");
        assert_eq!(chars[1].role_summary, "비밀을 감춘 의뢰인");
        assert_eq!(chars[2].name, "카엘");
        assert_eq!(chars[2].gender, "male");
        assert!(chars[1].seed > 0);
        assert!(chars[1].lock_design);

        let updated = db
            .upsert_character(UpsertCharacterInput {
                id: Some(chars[1].id.clone()),
                book_id: book.id.clone(),
                name: "엘레나".to_string(),
                gender: Some("female".to_string()),
                role_summary: Some("비밀을 감춘 의뢰인".to_string()),
                visual_design: Some("1girl, silver long hair, emerald eyes, black lace coat".to_string()),
                seed: Some(chars[1].seed),
                lock_design: Some(true),
                is_protagonist: Some(false),
                ..Default::default()
            })
            .expect("update design");

        let sanitized = sanitize_character_visual_design(
            "1girl, solo, anime watercolor style, moody neon lighting, upper body portrait, looking at viewer, silver long hair, emerald eyes, cream knit cardigan, clean background",
        );
        assert_eq!(sanitized, "silver long hair, emerald eyes, cream knit cardigan");

        let (comfy_prompt, id_block, _) = build_scene_character_consistency(
            &[updated],
            "엘레나가 촛불 아래에서 고개를 들었다.",
            "시계탑 내부",
            "standing inside an antique clocktower by candlelight",
        );
        assert!(comfy_prompt.contains("silver long hair, emerald eyes"));
        assert!(!comfy_prompt.contains("portrait"));
        assert!(id_block.contains("엘레나"));

        // Verify follow-up chat prompts include updated characters immediately
        let renamed = db
            .upsert_character(UpsertCharacterInput {
                id: Some(chars[1].id.clone()),
                book_id: book.id.clone(),
                name: "세라핀".to_string(),
                gender: Some("female".to_string()),
                role_summary: Some("정체를 드러낸 마법사".to_string()),
                visual_design: Some("1girl, silver long hair, emerald eyes".to_string()),
                seed: Some(chars[1].seed),
                lock_design: Some(true),
                is_protagonist: Some(false),
                ..Default::default()
            })
            .expect("rename char");
        let synced_book = db.get_book(&book.id).expect("synced book");
        assert!(synced_book.characters.contains("세라핀"));
        assert!(!synced_book.characters.contains("엘레나"));

        let enriched = enrich_book_with_character_sheets(&synced_book, &[renamed]);
        let follow_up_prompt = agy::build_chat_prompt(&enriched, "말을 건다", false, false);
        assert!(follow_up_prompt.contains("세라핀"));
        assert!(follow_up_prompt.contains("정체를 드러낸 마법사"));

        // Verify book edit sync removes deleted NPCs cleanly while preserving protagonist
        db.update_book(UpdateBookInput {
            id: book.id.clone(),
            title: None,
            subtitle: None,
            genre: None,
            concept: None,
            characters: Some("- 루카스 (남성): 새로운 동료".to_string()),
            art_style: None,
            narrator_tone: None,
            auto_image: None,
            is_adult: None,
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
            cover_image_id: None,
        })
        .expect("update book characters");
        let after_chars = db.list_characters(&book.id).expect("chars after book edit");
        assert_eq!(after_chars.len(), 2);
        assert!(after_chars[0].is_protagonist);
        assert_eq!(after_chars[1].name, "루카스");

        // Player persona sync -> protagonist profile + chat prompt
        let persona_book = db
            .update_book(UpdateBookInput {
                id: book.id.clone(),
                title: None,
                subtitle: None,
                genre: None,
                concept: None,
                characters: None,
                art_style: None,
                narrator_tone: None,
                auto_image: None,
                is_adult: None,
                adult_intensity: Some("unrestricted".to_string()),
                player_gender: None,
                player_name: Some("지훈".to_string()),
                player_persona: Some("25살 복학생 선배, 무뚝뚝하지만 다정함".to_string()),
                image_provider: None,
                image_model: None,
                lora_name: None,
                lora_strength: None,
                chat_provider: None,
                chat_model: None,
                agy_model: None,
                cover_image_id: None,
            })
            .expect("update persona");
        assert_eq!(persona_book.adult_intensity, "unrestricted");
        let protag = db
            .list_characters(&book.id)
            .expect("chars after persona")
            .into_iter()
            .find(|c| c.is_protagonist)
            .expect("protagonist");
        assert_eq!(protag.name, "지훈");
        assert!(protag.role_summary.contains("복학생"));
        let persona_prompt = agy::build_chat_prompt(&persona_book, "인사한다", false, false);
        assert!(persona_prompt.contains("지훈"));
        assert!(persona_prompt.contains("복학생"));

        let _ = fs::remove_dir_all(tmp);
    }

    #[test]
    fn semver_update_comparison() {
        assert!(updater::is_newer_version("0.1.0", "0.2.0"));
        assert!(updater::is_newer_version("0.1.0", "v0.1.1"));
        assert!(updater::is_newer_version("0.9.9", "1.0.0"));
        assert!(!updater::is_newer_version("0.2.0", "0.2.0"));
        assert!(!updater::is_newer_version("0.2.0", "0.1.9"));
    }

    #[test]
    fn strips_fake_image_lines_and_rescues_leaked_choices() {
        let leaked = r#"내 심장은 멋대로 두근거렸다.

📸 이미지를 생성합니다: [생성된 이미지: 강채원과 주인공이 카페에서 대화하는 장면]

강채원: "그래요, 오늘 오후 시간 있으세요?"

→ [선택지]

"시간 없는데... 뭐 하시려고요?" – 경계심이 섞인 목소리로 반응하기
"그런가? 나야 관심 있어." – 대화를 흘러가게 만들기
"우리는 너무 다르잖아…" – 진중하게 회피하기
원하시는 선택지를 말씀해주세요 — 이야기는 지금 시작됩니다 ✨"#;

        let (narrative, meta) = agy::extract_story_meta(leaked);
        assert!(narrative.contains("내 심장은 멋대로 두근거렸다."));
        assert!(narrative.contains("그래요, 오늘 오후 시간 있으세요?"));
        assert!(!narrative.contains("📸"));
        assert!(!narrative.contains("생성된 이미지"));
        assert!(!narrative.contains("[선택지]"));
        assert!(!narrative.contains("원하시는 선택지를"));
        assert_eq!(meta.choices.len(), 3);
        assert!(meta.choices[0].contains("시간 없는데"));

        let leaked_conclusion = r#"강채연은 미소 지으며 창밖을 바라보았다.

**[결론]**
- 강채원: *아~? 이건 진짜 놀랐네.*

> **[상황 분기]**
> 대화가 계속될수록 두 사람의 관계는 점점 더 복잡하게 흘러간다.

당신은 어떻게 할 계획인가요?"#;
        let (clean2, meta2) = agy::extract_story_meta(leaked_conclusion);
        assert_eq!(clean2, "강채연은 미소 지으며 창밖을 바라보았다.");
        assert!(meta2.choices.is_empty());
    }
}

