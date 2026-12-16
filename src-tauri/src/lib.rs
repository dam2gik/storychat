mod agy;
mod comfyui;
mod db;
mod export;
mod llm;
mod models;
mod updater;

use db::Database;
use models::{
    AgyStatus, AppSettings, Book, CharacterProfile, ChatTurnResult, ComfyUiStatus, CreateBookInput,
    ExportResult, GenerateStudioImageInput, LibraryImage, LlmStatus, LocalArtEngineStatus, Message,
    SaveSettingsInput, StoryIdea, StudioImage, ThemeSuggestion, UpdateBookInput, UpdateInfo,
    UpsertCharacterInput, Work,
};

fn gender_label_ko(gender: &str) -> &'static str {
    match gender {
        "female" => "여성",
        "male" => "남성",
        "other" => "기타",
        _ => "",
    }
}

fn ensure_gender_in_visual_design(gender: &str, design: &str) -> String {
    let trimmed = design.trim();
    let lower = trimmed.to_lowercase();
    let prefix = match gender {
        "female"
            if !lower.contains("1girl")
                && !lower.contains("woman")
                && !lower.contains("female")
                && !lower.contains("girl") =>
        {
            "1girl, female"
        }
        "male"
            if !lower.contains("1boy")
                && !lower.contains("man")
                && !lower.contains("male")
                && !lower.contains("boy") =>
        {
            "1boy, male"
        }
        "other" if !lower.contains("androgynous") => "androgynous character",
        _ => "",
    };

    if prefix.is_empty() {
        trimmed.to_string()
    } else if trimmed.is_empty() {
        prefix.to_string()
    } else {
        format!("{prefix}, {trimmed}")
    }
}

fn enrich_book_with_character_sheets(book: &Book, characters: &[CharacterProfile]) -> Book {
    if characters.is_empty() {
        return book.clone();
    }
    let mut enriched = book.clone();
    let mut lines = Vec::new();
    for c in characters {
        let mut line = format!("- {}", c.name);
        let g_label = gender_label_ko(&c.gender);
        if !g_label.is_empty() {
            line.push_str(&format!(" ({g_label})"));
        }
        if !c.role_summary.trim().is_empty() {
            line.push_str(&format!(": {}", c.role_summary.trim()));
        }
        if c.lock_design && !c.visual_design.trim().is_empty() {
            line.push_str(&format!(
                " [고정 외형 디자인(반드시 일관 유지): {}]",
                ensure_gender_in_visual_design(&c.gender, &c.visual_design)
            ));
        }
        lines.push(line);
    }
    enriched.characters = lines.join("\n");
    enriched
}

fn character_matches_text(char_name: &str, haystack_lower: &str) -> bool {
    let trimmed = char_name.trim().to_lowercase();
    if trimmed.is_empty() {
        return false;
    }
    if haystack_lower.contains(&trimmed) {
        return true;
    }
    // Check significant name tokens (e.g. first name of "엘레나 폰 하르트")
    for token in trimmed.split_whitespace() {
        if token.chars().count() >= 2 && haystack_lower.contains(token) {
            return true;
        }
    }
    false
}

fn build_scene_character_consistency(
    characters: &[CharacterProfile],
    message_text: &str,
    scene_title: &str,
    prompt: &str,
) -> (String, String, Vec<(String, PathBuf)>) {
    let haystack_lower = format!("{}\n{}\n{}", message_text, scene_title, prompt).to_lowercase();
    let locked: Vec<&CharacterProfile> = characters
        .iter()
        .filter(|c| c.lock_design)
        .collect();

    if locked.is_empty() {
        return (prompt.to_string(), String::new(), Vec::new());
    }

    let matched: Vec<&CharacterProfile> = locked
        .iter()
        .copied()
        .filter(|c| character_matches_text(&c.name, &haystack_lower))
        .collect();

    if matched.is_empty() {
        return (prompt.to_string(), String::new(), Vec::new());
    }

    let mut design_tags: Vec<String> = Vec::new();
    let mut identity_lines: Vec<String> = Vec::new();
    let mut ref_images: Vec<(String, PathBuf)> = Vec::new();

    for c in matched {
        let design = ensure_gender_in_visual_design(&c.gender, &c.visual_design);
        if !design.is_empty() {
            design_tags.push(design.clone());
            identity_lines.push(format!("- {}: {}", c.name, design));
        }
        if let Some(av) = c.avatar_image_path.as_deref() {
            let p = PathBuf::from(av);
            if p.exists() {
                ref_images.push((c.name.clone(), p));
            }
        }
    }

    let comfyui_prompt = if design_tags.is_empty() {
        prompt.to_string()
    } else {
        format!(
            "consistent character design, {}, {}",
            design_tags.join(", "),
            prompt.trim()
        )
    };

    (comfyui_prompt, identity_lines.join("\n"), ref_images)
}

fn use_compat_llm(book: Option<&Book>, settings: &AppSettings) -> bool {
    let provider = book
        .and_then(|b| b.chat_provider.as_deref())
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or(settings.chat_provider.as_str());
    provider == "openai_compat"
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
    if !url.starts_with("https://") && !url.starts_with("http://") {
        return Err("열 수 없는 주소예요.".to_string());
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("cmd")
            .args(["/C", "start", "", &url])
            .spawn()
            .map_err(|_| "브라우저를 열지 못했어요.".to_string())?;
    }
    Ok(())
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
async fn generate_random_themes(
    state: State<'_, AppState>,
    is_adult: bool,
) -> Result<Vec<ThemeSuggestion>, String> {
    let settings = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        db.get_settings()?
    };
    agy::generate_random_themes(&settings, is_adult).await
}

#[tauri::command]
async fn generate_story_ideas(
    state: State<'_, AppState>,
    theme: String,
    is_adult: bool,
) -> Result<Vec<StoryIdea>, String> {
    let settings = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        db.get_settings()?
    };
    if use_compat_llm(None, &settings) {
        llm::generate_story_ideas_for_theme(&settings, &theme, is_adult).await
    } else {
        agy::generate_story_ideas_for_theme(&settings, &theme, is_adult).await
    }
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
    let (book, settings, turn_index) = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        let raw_book = db.get_book(&book_id)?;
        let chars = db.list_characters(&book_id).unwrap_or_default();
        let book = enrich_book_with_character_sheets(&raw_book, &chars);
        let settings = db.get_settings()?;
        let turn_index = db.next_turn_index(&book_id)?;
        (book, settings, turn_index)
    };

    let output = if use_compat_llm(Some(&book), &settings) {
        llm::run_story_chat_turn(
            &app,
            &settings,
            &book,
            &[],
            "이야기의 매혹적인 첫 장면을 열어 주세요. 세계관과 분위기를 감각적으로 보여주고, 플레이어가 이야기에 뛰어들 수 있도록 상황을 제시해 주세요. (첫 장면이므로 should_generate_image는 반드시 true로 설정하세요.)",
        )
        .await?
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
        )?;
        (sys_msg, ai_msg)
    };

    Ok(ChatTurnResult {
        user_message,
        assistant_message,
        should_generate_image: book.auto_image,
        suggested_image_prompt: output.meta.image_prompt,
        conversation_id: output.conversation_id,
    })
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

    let (book, settings, history_before, user_message, is_first_turn) = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        let raw_book = db.get_book(&book_id)?;
        let chars = db.list_characters(&book_id).unwrap_or_default();
        let book = enrich_book_with_character_sheets(&raw_book, &chars);
        let settings = db.get_settings()?;
        let history_before = db.list_messages(&book_id)?;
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
        )?;
        (book, settings, history_before, user_msg, is_first)
    };

    let output = if use_compat_llm(Some(&book), &settings) {
        llm::run_story_chat_turn(&app, &settings, &book, &history_before, trimmed).await?
    } else {
        let prompt = agy::build_chat_prompt(&book, trimmed, is_first_turn, false);
        agy::run_story_chat_turn(&app, &settings, &book, &prompt).await?
    };

    let assistant_message = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        if let Some(cid) = &output.conversation_id {
            db.set_book_conversation_id(&book_id, Some(cid))?;
        }
        let next_turn = db.next_turn_index(&book_id)?;
        db.insert_message(
            &book_id,
            "assistant",
            &output.narrative,
            output.meta.scene_title.as_deref(),
            output.meta.mood.as_deref(),
            output.meta.image_prompt.as_deref(),
            &output.meta.choices,
            next_turn,
        )?
    };

    Ok(ChatTurnResult {
        user_message,
        assistant_message,
        should_generate_image: book.auto_image,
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
    let (book, settings, messages, prev_choices) = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        let book = db.get_book(&book_id)?;
        let settings = db.get_settings()?;
        let messages = db.list_messages(&book_id)?;
        let prev = messages
            .iter()
            .find(|m| m.id == message_id)
            .map(|m| m.choices.clone())
            .unwrap_or_default();
        (book, settings, messages, prev)
    };

    let new_choices = if use_compat_llm(Some(&book), &settings) {
        llm::generate_fresh_choices(&settings, &book, &messages, &prev_choices).await?
    } else {
        agy::generate_fresh_choices(&settings, &book, &messages, &prev_choices).await?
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
    let (book, settings, history_before, last_assistant, last_user_text) = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        let raw_book = db.get_book(&book_id)?;
        let chars = db.list_characters(&book_id).unwrap_or_default();
        let book = enrich_book_with_character_sheets(&raw_book, &chars);
        let settings = db.get_settings()?;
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
        (book, settings, hist, last_ai, last_user)
    };

    let output = if use_compat_llm(Some(&book), &settings) {
        let directive = match last_user_text.as_deref() {
            Some(u) if !u.trim().is_empty() => format!(
                "직전 장면을 새로운 시선과 다른 대사로 다시 써 주세요. 플레이어의 행동: {}",
                u.trim()
            ),
            _ => "이야기의 첫 장면을 완전히 새로운 분위기와 다른 구도로 다시 열어 주세요."
                .to_string(),
        };
        llm::run_story_chat_turn(&app, &settings, &book, &history_before, &directive).await?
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
        )?
    };

    Ok(ChatTurnResult {
        user_message: assistant_message.clone(),
        assistant_message,
        should_generate_image: book.auto_image,
        suggested_image_prompt: output.meta.image_prompt,
        conversation_id: output.conversation_id,
    })
}

#[tauri::command]
fn list_images(state: State<'_, AppState>, book_id: String) -> Result<Vec<LibraryImage>, String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.list_images(&book_id)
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
) -> Result<LibraryImage, String> {
    let (book, settings, images_dir, characters, target_msg_content) = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        let book = db.get_book(&book_id)?;
        let settings = db.get_settings()?;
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
        (book, settings, images_dir, characters, msg_content)
    };

    let (comfyui_prompt, identity_block, ref_images) = build_scene_character_consistency(
        &characters,
        &target_msg_content,
        scene_title.as_deref().unwrap_or(""),
        &prompt,
    );

    let effective_provider = book
        .image_provider
        .as_deref()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or(settings.image_provider.as_str());

    let (image_id, saved_path) = if effective_provider == "comfyui" {
        comfyui::generate_image_via_comfyui(
            &app,
            &settings,
            &book,
            message_id.as_deref(),
            &comfyui_prompt,
            &images_dir,
        )
        .await?
    } else {
        agy::generate_image_via_agy_with_refs(
            &app,
            &settings,
            &book,
            message_id.as_deref(),
            &prompt,
            &images_dir,
            &ref_images,
            &identity_block,
            false,
        )
        .await?
    };

    let final_scene_title = scene_title
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| format!("{}의 한 장면", book.title));
    let final_caption = caption
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| final_scene_title.clone());

    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.insert_image(
        &image_id,
        &book_id,
        message_id.as_deref(),
        &saved_path.to_string_lossy(),
        &final_caption,
        &final_scene_title,
        &prompt,
        &book.art_style,
        turn_index.unwrap_or(0),
    )
}

#[tauri::command]
fn delete_image(state: State<'_, AppState>, image_id: String) -> Result<(), String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.delete_image(&image_id)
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
async fn generate_character_design(
    state: State<'_, AppState>,
    book_id: String,
    character_id: String,
) -> Result<CharacterProfile, String> {
    let (book, settings, character) = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        (
            db.get_book(&book_id)?,
            db.get_settings()?,
            db.get_character(&character_id)?,
        )
    };

    let design = if use_compat_llm(Some(&book), &settings) {
        llm::generate_character_visual_design_via_llm(&settings, &book, &character).await?
    } else {
        agy::generate_character_visual_design(&settings, &book, &character).await?
    };

    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.upsert_character(UpsertCharacterInput {
        id: Some(character.id),
        book_id,
        name: character.name,
        gender: Some(character.gender),
        role_summary: Some(character.role_summary),
        visual_design: Some(design),
        seed: Some(character.seed),
        lock_design: Some(character.lock_design),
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
    let (book, settings, mut character, chars_dir) = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        (
            db.get_book(&book_id)?,
            db.get_settings()?,
            db.get_character(&character_id)?,
            db.book_characters_dir(&book_id)?,
        )
    };

    // Ensure the character has a locked visual design sheet before drawing their portrait
    let mut visual_design = character.visual_design.trim().to_string();
    if visual_design.is_empty() {
        let synthesized = if use_compat_llm(Some(&book), &settings) {
            llm::generate_character_visual_design_via_llm(&settings, &book, &character).await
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
    let portrait_prompt = format!(
        "solo, upper body portrait, head and shoulders centered, looking at viewer, detailed eyes, expressive face, clean subtle background, {}",
        effective_design
    );

    let (_img_id, saved_path) = if effective_provider == "comfyui" {
        comfyui::generate_image_via_comfyui_with_options(
            &app,
            &settings,
            &book,
            Some(&format!("char:{}", character.id)),
            &portrait_prompt,
            &chars_dir,
            Some(next_seed as u64),
            Some((768, 768)),
            Some(&format!("{}의 프로필 이미지를 그리는 중이에요...", character.name)),
        )
        .await?
    } else {
        let identity_block = format!("- {}: {}", character.name, visual_design);
        agy::generate_image_via_agy_with_refs(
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
        .await?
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
    let neg = input
        .negative_prompt
        .as_deref()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| settings.comfyui_negative_prompt.clone());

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
        is_adult: true,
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
        message_count: 0,
        image_count: 0,
        work_count: 0,
        created_at: String::new(),
        updated_at: String::new(),
    };

    let (image_id, saved_path) = if provider == "comfyui" {
        comfyui::generate_image_via_comfyui(
            &app,
            &settings,
            &virtual_book,
            Some("studio"),
            &prompt_trimmed,
            &studio_dir,
        )
        .await?
    } else {
        agy::generate_image_via_agy(
            &app,
            &settings,
            &virtual_book,
            Some("studio"),
            &prompt_trimmed,
            &studio_dir,
        )
        .await?
    };

    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.insert_studio_image(
        &image_id,
        &saved_path.to_string_lossy(),
        &prompt_trimmed,
        &neg,
        &provider,
        &model_name,
        width,
        height,
    )
}

#[tauri::command]
fn delete_studio_image(state: State<'_, AppState>, image_id: String) -> Result<(), String> {
    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.delete_studio_image(&image_id)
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
    let (book, settings, messages, images, scratch_dir) = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        let book = db.get_book(&book_id)?;
        let settings = db.get_settings()?;
        let messages = db.list_messages(&book_id)?;
        let images = db.list_images(&book_id)?;
        let scratch_dir = db.book_dir(&book_id).join("scratch");
        (book, settings, messages, images, scratch_dir)
    };

    if messages.is_empty() {
        return Err("아직 플레이한 채팅 기록이 없습니다. 먼저 이야기를 시작해 보세요.".to_string());
    }

    let final_title = if title.trim().is_empty() {
        format!("{} ({})", book.title, format)
    } else {
        title.trim().to_string()
    };

    let markdown = if use_compat_llm(Some(&book), &settings) {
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
fn open_in_explorer(path: String) -> Result<(), String> {
    export::open_path_in_explorer(&path)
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
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            check_agy_status,
            check_comfyui_status,
            check_llm_status,
            get_local_art_engine_status,
            start_local_art_engine,
            install_local_art_engine,
            download_comfyui_model,
            check_for_updates,
            download_and_install_update,
            open_external_url,
            get_settings,
            save_settings,
            generate_random_themes,
            generate_story_ideas,
            list_books,
            get_book,
            create_book,
            update_book,
            delete_book,
            set_book_cover,
            list_messages,
            reset_book_chat,
            start_book_opening,
            send_chat_message,
            refresh_choices,
            regenerate_last_turn,
            list_images,
            generate_scene_image,
            delete_image,
            list_characters,
            upsert_character,
            delete_character,
            generate_character_design,
            generate_character_avatar,
            list_studio_images,
            generate_studio_image,
            delete_studio_image,
            list_works,
            transform_book_to_work,
            update_work,
            delete_work,
            export_work,
            open_in_explorer,
        ])
        .run(tauri::generate_context!())
        .expect("error while running StoryChat");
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
            )
            .expect("insert msg");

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
        assert_eq!(chars.len(), 2);
        assert_eq!(chars[0].name, "엘레나");
        assert_eq!(chars[0].gender, "female");
        assert_eq!(chars[0].role_summary, "비밀을 감춘 의뢰인");
        assert_eq!(chars[1].name, "카엘");
        assert_eq!(chars[1].gender, "male");
        assert!(chars[0].seed > 0);
        assert!(chars[0].lock_design);

        let updated = db
            .upsert_character(UpsertCharacterInput {
                id: Some(chars[0].id.clone()),
                book_id: book.id.clone(),
                name: "엘레나".to_string(),
                gender: Some("female".to_string()),
                role_summary: Some("비밀을 감춘 의뢰인".to_string()),
                visual_design: Some("1girl, silver long hair, emerald eyes, black lace coat".to_string()),
                seed: Some(chars[0].seed),
                lock_design: Some(true),
            })
            .expect("update design");

        let (comfy_prompt, id_block, _) = build_scene_character_consistency(
            &[updated],
            "엘레나가 촛불 아래에서 고개를 들었다.",
            "시계탑 내부",
            "standing inside an antique clocktower by candlelight",
        );
        assert!(comfy_prompt.contains("silver long hair, emerald eyes"));
        assert!(id_block.contains("엘레나"));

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
}

