use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Book {
    pub id: String,
    pub title: String,
    pub subtitle: String,
    pub genre: String,
    pub concept: String,
    pub characters: String,
    pub art_style: String,
    pub narrator_tone: String,
    pub auto_image: bool,
    pub is_adult: bool,
    pub agy_conversation_id: Option<String>,
    pub agy_model: Option<String>,
    pub cover_image_id: Option<String>,
    pub cover_image_path: Option<String>,
    pub message_count: i64,
    pub image_count: i64,
    pub work_count: i64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateBookInput {
    pub title: String,
    pub subtitle: Option<String>,
    pub genre: String,
    pub concept: String,
    pub characters: Option<String>,
    pub art_style: String,
    pub narrator_tone: Option<String>,
    pub auto_image: Option<bool>,
    pub is_adult: Option<bool>,
    pub agy_model: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateBookInput {
    pub id: String,
    pub title: Option<String>,
    pub subtitle: Option<String>,
    pub genre: Option<String>,
    pub concept: Option<String>,
    pub characters: Option<String>,
    pub art_style: Option<String>,
    pub narrator_tone: Option<String>,
    pub auto_image: Option<bool>,
    pub is_adult: Option<bool>,
    pub agy_model: Option<String>,
    pub cover_image_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Message {
    pub id: String,
    pub book_id: String,
    pub role: String,
    pub content: String,
    pub scene_title: Option<String>,
    pub mood: Option<String>,
    pub image_prompt: Option<String>,
    pub choices: Vec<String>,
    pub turn_index: i64,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryImage {
    pub id: String,
    pub book_id: String,
    pub message_id: Option<String>,
    pub file_path: String,
    pub caption: String,
    pub scene_title: String,
    pub prompt: String,
    pub art_style: String,
    pub turn_index: i64,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Work {
    pub id: String,
    pub book_id: String,
    pub title: String,
    pub format: String,
    pub custom_instruction: String,
    pub content_markdown: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub agy_path: String,
    pub default_model: String,
    pub default_effort: String,
    pub data_dir: String,
    pub image_provider: String,
    pub comfyui_url: String,
    pub comfyui_checkpoint: String,
    pub comfyui_width: i64,
    pub comfyui_height: i64,
    pub comfyui_steps: i64,
    pub comfyui_cfg: f64,
    pub comfyui_negative_prompt: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveSettingsInput {
    pub agy_path: String,
    pub default_model: String,
    pub default_effort: String,
    pub image_provider: Option<String>,
    pub comfyui_url: Option<String>,
    pub comfyui_checkpoint: Option<String>,
    pub comfyui_width: Option<i64>,
    pub comfyui_height: Option<i64>,
    pub comfyui_steps: Option<i64>,
    pub comfyui_cfg: Option<f64>,
    pub comfyui_negative_prompt: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComfyUiStatus {
    pub available: bool,
    pub url: String,
    pub message: String,
    pub checkpoints: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgyStatus {
    pub available: bool,
    pub agy_path: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatTurnResult {
    pub user_message: Message,
    pub assistant_message: Message,
    pub should_generate_image: bool,
    pub suggested_image_prompt: Option<String>,
    pub conversation_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatStreamPayload {
    pub book_id: String,
    pub delta: String,
    pub full_text: String,
    pub status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkStreamPayload {
    pub book_id: String,
    pub delta: String,
    pub full_text: String,
    pub status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageProgressPayload {
    pub book_id: String,
    pub message_id: Option<String>,
    pub status: String,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportResult {
    pub file_path: String,
    pub folder_path: String,
    pub format: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThemeSuggestion {
    pub name: String,
    pub tagline: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoryIdea {
    pub title: String,
    pub subtitle: String,
    pub genre: String,
    pub concept: String,
    pub characters: String,
    pub art_style: String,
    pub narrator_tone: String,
}
