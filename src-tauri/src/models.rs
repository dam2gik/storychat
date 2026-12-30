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
    pub adult_intensity: String,
    pub player_gender: String,
    pub player_name: String,
    pub player_persona: String,
    pub image_provider: Option<String>,
    pub image_model: Option<String>,
    pub lora_name: Option<String>,
    pub lora_strength: f64,
    pub chat_provider: Option<String>,
    pub chat_model: Option<String>,
    pub agy_conversation_id: Option<String>,
    pub agy_model: Option<String>,
    pub cover_image_id: Option<String>,
    pub cover_image_path: Option<String>,
    pub story_memory: String,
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
    pub adult_intensity: Option<String>,
    pub player_gender: Option<String>,
    pub player_name: Option<String>,
    pub player_persona: Option<String>,
    pub image_provider: Option<String>,
    pub image_model: Option<String>,
    pub lora_name: Option<String>,
    pub lora_strength: Option<f64>,
    pub chat_provider: Option<String>,
    pub chat_model: Option<String>,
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
    pub adult_intensity: Option<String>,
    pub player_gender: Option<String>,
    pub player_name: Option<String>,
    pub player_persona: Option<String>,
    pub image_provider: Option<String>,
    pub image_model: Option<String>,
    pub lora_name: Option<String>,
    pub lora_strength: Option<f64>,
    pub chat_provider: Option<String>,
    pub chat_model: Option<String>,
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
    #[serde(default, skip_serializing)]
    pub memory_note: Option<String>,
    #[serde(default, skip_serializing)]
    pub scene_key: Option<String>,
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
    #[serde(default)]
    pub is_favorite: bool,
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

fn default_agy_path() -> String {
    "agy".to_string()
}
fn default_effort() -> String {
    "medium".to_string()
}
fn default_chat_provider() -> String {
    "agy".to_string()
}
fn default_llm_url() -> String {
    "http://127.0.0.1:11434/v1".to_string()
}
fn default_llm_temp() -> f64 {
    0.85
}
fn default_true() -> bool {
    true
}
fn default_same() -> String {
    "same".to_string()
}
fn default_comfyui_url() -> String {
    "http://127.0.0.1:8188".to_string()
}
fn default_lora_strength() -> f64 {
    0.75
}
fn default_width() -> i64 {
    768
}
fn default_height() -> i64 {
    1024
}
fn default_steps() -> i64 {
    24
}
fn default_cfg() -> f64 {
    6.5
}
fn default_negative_prompt() -> String {
    "lowres, bad anatomy, bad hands, text, watermark, signature, blurry, worst quality, low quality"
        .to_string()
}
fn default_auto() -> String {
    "auto".to_string()
}
fn default_sync_mode() -> String {
    "folder".to_string()
}
fn default_sync_interval() -> i64 {
    5
}
fn default_voice_engine_url() -> String {
    "http://127.0.0.1:8192".to_string()
}
fn default_voice_model_size() -> String {
    "0.6b".to_string()
}
fn default_face_lock_strength() -> f64 {
    0.65
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayerPersonaPreset {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub gender: String,
    #[serde(default)]
    pub persona: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    #[serde(default = "default_agy_path")]
    pub agy_path: String,
    #[serde(default)]
    pub default_model: String,
    #[serde(default = "default_effort")]
    pub default_effort: String,
    #[serde(default)]
    pub player_gender: String,
    #[serde(default)]
    pub player_name: String,
    #[serde(default)]
    pub player_persona: String,
    #[serde(default)]
    pub saved_personas: Vec<PlayerPersonaPreset>,
    #[serde(default)]
    pub data_dir: String,
    #[serde(default = "default_chat_provider")]
    pub chat_provider: String,
    #[serde(default = "default_llm_url")]
    pub llm_base_url: String,
    #[serde(default)]
    pub llm_api_key: String,
    #[serde(default)]
    pub llm_model: String,
    #[serde(default = "default_llm_temp")]
    pub llm_temperature: f64,
    #[serde(default)]
    pub embedded_chat_model: String,
    #[serde(default = "default_true")]
    pub embedded_llm_gpu: bool,
    #[serde(default = "default_true")]
    pub gemini_support_enabled: bool,
    #[serde(default)]
    pub llm_models_dir: String,
    #[serde(default = "default_same")]
    pub image_prompt_provider: String,
    #[serde(default = "default_llm_url")]
    pub image_prompt_base_url: String,
    #[serde(default)]
    pub image_prompt_api_key: String,
    #[serde(default)]
    pub image_prompt_model: String,
    #[serde(default = "default_chat_provider")]
    pub image_provider: String,
    #[serde(default = "default_comfyui_url")]
    pub comfyui_url: String,
    #[serde(default)]
    pub comfyui_checkpoint: String,
    #[serde(default)]
    pub comfyui_lora: String,
    #[serde(default = "default_lora_strength")]
    pub comfyui_lora_strength: f64,
    #[serde(default = "default_width")]
    pub comfyui_width: i64,
    #[serde(default = "default_height")]
    pub comfyui_height: i64,
    #[serde(default = "default_steps")]
    pub comfyui_steps: i64,
    #[serde(default = "default_cfg")]
    pub comfyui_cfg: f64,
    #[serde(default = "default_negative_prompt")]
    pub comfyui_negative_prompt: String,
    #[serde(default)]
    pub setup_completed: bool,
    #[serde(default)]
    pub blur_media: bool,
    #[serde(default)]
    pub use_image_background: bool,
    #[serde(default = "default_auto")]
    pub performance_preset: String,
    #[serde(default = "default_true")]
    pub face_lock_enabled: bool,
    #[serde(default = "default_face_lock_strength")]
    pub face_lock_strength: f64,
    #[serde(default = "default_true")]
    pub minimize_to_tray: bool,
    #[serde(default)]
    pub gdrive_sync_enabled: bool,
    #[serde(default = "default_sync_mode")]
    pub gdrive_sync_mode: String,
    #[serde(default)]
    pub gdrive_sync_folder: String,
    #[serde(default = "default_sync_interval")]
    pub gdrive_sync_interval_mins: i64,
    #[serde(default)]
    pub gdrive_oauth_client_id: String,
    #[serde(default)]
    pub gdrive_oauth_client_secret: String,
    #[serde(default)]
    pub gdrive_oauth_refresh_token: String,
    #[serde(default)]
    pub gdrive_account_email: String,
    #[serde(default)]
    pub gdrive_last_synced_at: String,
    #[serde(default)]
    pub gdrive_remote_folder_id: String,
    #[serde(default)]
    pub gdrive_remote_folder_name: String,
    #[serde(default = "default_voice_engine_url")]
    pub voice_engine_url: String,
    #[serde(default = "default_voice_model_size")]
    pub voice_model_size: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveSettingsInput {
    pub agy_path: String,
    pub default_model: String,
    pub default_effort: String,
    pub player_gender: Option<String>,
    pub player_name: Option<String>,
    pub player_persona: Option<String>,
    pub saved_personas: Option<Vec<PlayerPersonaPreset>>,
    pub chat_provider: Option<String>,
    pub llm_base_url: Option<String>,
    pub llm_api_key: Option<String>,
    pub llm_model: Option<String>,
    pub llm_temperature: Option<f64>,
    pub embedded_chat_model: Option<String>,
    pub embedded_llm_gpu: Option<bool>,
    pub gemini_support_enabled: Option<bool>,
    pub llm_models_dir: Option<String>,
    pub image_prompt_provider: Option<String>,
    pub image_prompt_base_url: Option<String>,
    pub image_prompt_api_key: Option<String>,
    pub image_prompt_model: Option<String>,
    pub image_provider: Option<String>,
    pub comfyui_url: Option<String>,
    pub comfyui_checkpoint: Option<String>,
    pub comfyui_lora: Option<String>,
    pub comfyui_lora_strength: Option<f64>,
    pub comfyui_width: Option<i64>,
    pub comfyui_height: Option<i64>,
    pub comfyui_steps: Option<i64>,
    pub comfyui_cfg: Option<f64>,
    pub comfyui_negative_prompt: Option<String>,
    pub setup_completed: Option<bool>,
    pub blur_media: Option<bool>,
    pub use_image_background: Option<bool>,
    pub performance_preset: Option<String>,
    pub face_lock_enabled: Option<bool>,
    pub face_lock_strength: Option<f64>,
    pub minimize_to_tray: Option<bool>,
    pub gdrive_sync_enabled: Option<bool>,
    pub gdrive_sync_mode: Option<String>,
    pub gdrive_sync_folder: Option<String>,
    pub gdrive_sync_interval_mins: Option<i64>,
    pub gdrive_oauth_client_id: Option<String>,
    pub gdrive_oauth_client_secret: Option<String>,
    pub gdrive_oauth_refresh_token: Option<String>,
    pub gdrive_account_email: Option<String>,
    pub gdrive_last_synced_at: Option<String>,
    pub gdrive_remote_folder_id: Option<String>,
    pub gdrive_remote_folder_name: Option<String>,
    pub voice_engine_url: Option<String>,
    pub voice_model_size: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HardwareProfile {
    pub gpu_name: String,
    pub vram_mb: u64,
    pub ram_gb: u64,
    pub cpu_cores: usize,
    pub has_discrete_gpu: bool,
    pub recommended_tier: String,
    pub summary: String,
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
pub struct LlmStatus {
    pub available: bool,
    pub base_url: String,
    pub message: String,
    pub models: Vec<String>,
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
pub struct ExportImagesResult {
    pub count: usize,
    pub path: String,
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

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub release_name: String,
    pub release_notes: String,
    pub release_url: String,
    pub asset_name: Option<String>,
    pub asset_download_url: Option<String>,
    pub asset_size: u64,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgressPayload {
    pub status: String,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub percent: u8,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalArtEngineStatus {
    pub installed: bool,
    pub running: bool,
    pub install_dir: String,
    pub checkpoints_dir: String,
    pub loras_dir: String,
    pub installed_models: Vec<String>,
    pub installed_loras: Vec<String>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EmbeddedPromptEngineStatus {
    pub installed: bool,
    pub running: bool,
    pub gpu_supported: bool,
    pub active_model_file: String,
    pub model_name: String,
    pub installed_models: Vec<String>,
    pub install_dir: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MessageChoicesUpdatedPayload {
    pub book_id: String,
    pub message_id: String,
    pub choices: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelDownloadProgressPayload {
    pub model_id: String,
    pub file_name: String,
    pub status: String,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub percent: u8,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineInstallProgressPayload {
    pub status: String,
    pub step: String,
    pub detail: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudioGenerationParams {
    #[serde(default)]
    pub lora_name: String,
    #[serde(default)]
    pub lora_strength: f64,
    #[serde(default)]
    pub steps: i64,
    #[serde(default)]
    pub cfg: f64,
    #[serde(default)]
    pub seed: String,
    #[serde(default)]
    pub sampler: String,
    #[serde(default)]
    pub scheduler: String,
    #[serde(default)]
    pub refiner: String,
    #[serde(default)]
    pub refiner_switch: i64,
    #[serde(default)]
    pub safe_mode: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudioImage {
    pub id: String,
    pub file_path: String,
    pub prompt: String,
    pub negative_prompt: String,
    pub provider: String,
    pub model_name: String,
    pub width: i64,
    pub height: i64,
    #[serde(default)]
    pub is_favorite: bool,
    #[serde(default)]
    pub generation_params: Option<StudioGenerationParams>,
    pub created_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GenerateStudioImageInput {
    pub prompt: String,
    pub negative_prompt: Option<String>,
    pub provider: String,
    pub model_name: Option<String>,
    pub lora_name: Option<String>,
    pub lora_strength: Option<f64>,
    pub width: Option<i64>,
    pub height: Option<i64>,
    pub steps: Option<i64>,
    pub cfg: Option<f64>,
    pub sampling: Option<StudioSampling>,
    pub safe_mode: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnhancedStudioPrompt {
    pub prompt: String,
    pub negative_prompt: String,
    pub style_family: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudioSampling {
    pub seed: Option<String>,
    pub sampler: Option<String>,
    pub scheduler: Option<String>,
    pub refiner: Option<String>,
    pub refiner_switch: Option<f64>,
}

fn default_voice_pitch() -> f64 {
    1.0
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CharacterProfile {
    pub id: String,
    pub book_id: String,
    pub name: String,
    pub gender: String,
    pub role_summary: String,
    pub visual_design: String,
    pub seed: i64,
    pub lock_design: bool,
    pub is_protagonist: bool,
    pub avatar_image_path: Option<String>,
    #[serde(default)]
    pub voice_name: String,
    #[serde(default = "default_voice_pitch")]
    pub voice_pitch: f64,
    #[serde(default)]
    pub voice_sample_id: String,
    #[serde(default)]
    pub affinity: i64,
    #[serde(default)]
    pub relationship_note: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpsertCharacterInput {
    pub id: Option<String>,
    pub book_id: String,
    pub name: String,
    pub gender: Option<String>,
    pub role_summary: Option<String>,
    pub visual_design: Option<String>,
    pub seed: Option<i64>,
    pub lock_design: Option<bool>,
    pub is_protagonist: Option<bool>,
    pub voice_name: Option<String>,
    pub voice_pitch: Option<f64>,
    pub voice_sample_id: Option<String>,
    pub affinity: Option<i64>,
    pub relationship_note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LorebookEntry {
    pub id: String,
    pub book_id: String,
    pub title: String,
    pub keywords: String,
    pub content: String,
    pub always_active: bool,
    pub enabled: bool,
    pub priority: i64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpsertLorebookEntryInput {
    pub id: Option<String>,
    pub book_id: String,
    pub title: String,
    pub keywords: Option<String>,
    pub content: String,
    pub always_active: Option<bool>,
    pub enabled: Option<bool>,
    pub priority: Option<i64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnimateImageInput {
    pub source_type: String,
    pub source_id: String,
    pub motion_prompt: Option<String>,
    pub engine: Option<String>,
    pub duration_secs: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnimateImageResult {
    pub source_type: String,
    pub library_image: Option<LibraryImage>,
    pub studio_image: Option<StudioImage>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineDiagnostics {
    pub gpu_name: String,
    pub vram_used_mb: u64,
    pub vram_total_mb: u64,
    pub ram_gb: u64,
    pub comfyui_installed: bool,
    pub comfyui_running: bool,
    pub comfyui_active_url: String,
    pub comfyui_dir: String,
    pub comfyui_model_count: usize,
    pub llm_installed: bool,
    pub llm_running: bool,
    pub llm_active_model: String,
    pub llm_gpu_layers: i32,
    pub llm_preset: String,
    pub llm_port: u16,
    pub llm_model_count: usize,
    pub agy_available: bool,
    pub logs: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupResult {
    pub path: String,
    pub size_bytes: u64,
    pub book_count: usize,
    pub message_count: usize,
    pub image_count: usize,
    pub studio_image_count: usize,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupEntry {
    pub file_name: String,
    pub path: String,
    pub size_bytes: u64,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreResult {
    pub safety_backup_path: String,
    pub book_count: usize,
    pub message_count: usize,
    pub image_count: usize,
    pub studio_image_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FaceLockStatus {
    pub available: bool,
    pub mode: String,
    pub node_installed: bool,
    pub ipadapter_model: String,
    pub clip_vision_model: String,
    pub message: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EditImageInput {
    pub source_type: String,
    pub source_id: String,
    pub mode: String,
    pub prompt: String,
    pub negative_prompt: Option<String>,
    pub denoise: Option<f64>,
    pub mask_data_url: Option<String>,
    pub scale_factor: Option<f64>,
    pub model_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EditImageResult {
    pub source_type: String,
    pub library_image: Option<LibraryImage>,
    pub studio_image: Option<StudioImage>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GoogleDriveSyncResult {
    pub status: String,
    pub mode: String,
    pub direction: String,
    pub detail: String,
    pub last_synced_at: String,
    pub reloaded: bool,
    pub book_count: usize,
    pub message_count: usize,
    pub image_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GoogleDriveDetectedFolder {
    pub label: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GoogleDriveOAuthResult {
    pub email: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GoogleDriveRemoteFolder {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceEngineStatus {
    pub installed: bool,
    pub running: bool,
    pub url: String,
    pub device: String,
    pub cuda_available: bool,
    pub loaded_model: String,
    pub loaded_mode: String,
    pub busy: bool,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceEngineProgressPayload {
    pub status: String,
    pub step: String,
    pub percent: u8,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceSample {
    pub id: String,
    pub name: String,
    pub mode: String, // "clone" | "custom" | "design"
    pub ref_audio_path: String,
    pub ref_text: String,
    pub speaker: String,
    pub instruct: String,
    pub language: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateVoiceSampleInput {
    pub id: Option<String>,
    pub name: String,
    pub mode: String,
    pub source_audio_path: Option<String>,
    pub audio_data_base64: Option<String>,
    pub audio_ext: Option<String>,
    pub ref_text: Option<String>,
    pub speaker: Option<String>,
    pub instruct: Option<String>,
    pub language: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudioVoice {
    pub id: String,
    pub file_path: String,
    pub text: String,
    pub mode: String,
    pub model_variant: String,
    pub sample_id: String,
    pub sample_name: String,
    pub speaker: String,
    pub instruct: String,
    pub language: String,
    pub duration_sec: f64,
    #[serde(default)]
    pub is_favorite: bool,
    pub created_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GenerateVoiceInput {
    pub text: String,
    pub mode: String, // "clone" | "custom" | "design"
    pub model_size: Option<String>, // "0.6b" | "1.7b"
    pub sample_id: Option<String>,
    pub ref_audio_path: Option<String>,
    pub ref_text: Option<String>,
    pub speaker: Option<String>,
    pub instruct: Option<String>,
    pub language: Option<String>,
    pub save_to_studio: Option<bool>,
}
