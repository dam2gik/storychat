mod agy;
mod comfyui;
mod db;
mod export;
mod models;

use db::Database;
use models::{
    AgyStatus, AppSettings, Book, ChatTurnResult, ComfyUiStatus, CreateBookInput, ExportResult,
    LibraryImage, Message, SaveSettingsInput, StoryIdea, ThemeSuggestion, UpdateBookInput, Work,
};
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State};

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
    agy::generate_story_ideas_for_theme(&settings, &theme, is_adult).await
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
        let book = db.get_book(&book_id)?;
        let settings = db.get_settings()?;
        let turn_index = db.next_turn_index(&book_id)?;
        (book, settings, turn_index)
    };

    let prompt = agy::build_chat_prompt(&book, "", true, true);
    let output = agy::run_story_chat_turn(&app, &settings, &book, &prompt).await?;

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
        should_generate_image: book.auto_image && output.meta.should_generate_image,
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

    let (book, settings, user_message, is_first_turn) = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        let book = db.get_book(&book_id)?;
        let settings = db.get_settings()?;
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
        (book, settings, user_msg, is_first)
    };

    let prompt = agy::build_chat_prompt(&book, trimmed, is_first_turn, false);
    let output = agy::run_story_chat_turn(&app, &settings, &book, &prompt).await?;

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
        should_generate_image: book.auto_image && output.meta.should_generate_image,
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

    let new_choices = agy::generate_fresh_choices(&settings, &book, &messages, &prev_choices).await?;

    let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
    db.update_message_choices(&message_id, &new_choices)
}

#[tauri::command]
async fn regenerate_last_turn(
    app: AppHandle,
    state: State<'_, AppState>,
    book_id: String,
) -> Result<ChatTurnResult, String> {
    let (book, settings, last_assistant, last_user_text) = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        let book = db.get_book(&book_id)?;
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
        (book, settings, last_ai, last_user)
    };

    let prompt = agy::build_regenerate_prompt(&book, last_user_text.as_deref());
    let output = agy::run_story_chat_turn(&app, &settings, &book, &prompt).await?;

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
        should_generate_image: book.auto_image && output.meta.should_generate_image,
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
    let (book, settings, images_dir) = {
        let db = state.db.lock().map_err(|_| "DB lock poisoned".to_string())?;
        let book = db.get_book(&book_id)?;
        let settings = db.get_settings()?;
        let images_dir = db.book_images_dir(&book_id)?;
        (book, settings, images_dir)
    };

    let (image_id, saved_path) = if settings.image_provider == "comfyui" {
        comfyui::generate_image_via_comfyui(
            &app,
            &settings,
            &book,
            message_id.as_deref(),
            &prompt,
            &images_dir,
        )
        .await?
    } else {
        agy::generate_image_via_agy(
            &app,
            &settings,
            &book,
            message_id.as_deref(),
            &prompt,
            &images_dir,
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

    let markdown = agy::transform_book_via_agy(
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
    .await?;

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
            app.manage(AppState {
                db: Mutex::new(database),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            check_agy_status,
            check_comfyui_status,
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
                "안개 항구 삽화",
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
                "## 제1장\n\n종소리가 울렸다.\n\n![안개 항구 삽화](storychat-img://img1)\n",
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
        assert!(html_content.contains("안개 항구 삽화"));

        let md_res = export::export_work_as_markdown(&db, &refreshed_book, &work, &[img])
            .expect("md export");
        let md_content = fs::read_to_string(&md_res.file_path).expect("read md");
        assert!(md_content.contains("./images/scene_01_img1.png"));

        let _ = fs::remove_dir_all(tmp);
    }
}

