use crate::models::{
    AppSettings, Book, CharacterProfile, CreateBookInput, LibraryImage, LorebookEntry, Message,
    SaveSettingsInput, StudioGenerationParams, StudioImage, StudioVoice, UpdateBookInput,
    UpsertCharacterInput, UpsertLorebookEntryInput, VoiceSample, Work,
};
use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use std::fs;
use std::path::{Path, PathBuf};
use uuid::Uuid;

pub struct Database {
    pub conn: Connection,
    pub data_dir: PathBuf,
}

impl Database {
    pub fn init(data_dir: PathBuf) -> Result<Self, String> {
        fs::create_dir_all(&data_dir)
            .map_err(|e| format!("Failed to create app data directory: {e}"))?;
        fs::create_dir_all(data_dir.join("books"))
            .map_err(|e| format!("Failed to create books directory: {e}"))?;

        let db_path = data_dir.join("storychat.db");
        let conn = Connection::open(&db_path)
            .map_err(|e| format!("Failed to open SQLite database: {e}"))?;

        conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = NORMAL;
            PRAGMA temp_store = MEMORY;
            PRAGMA cache_size = -16000;
            PRAGMA mmap_size = 67108864;
            PRAGMA foreign_keys = ON;

            CREATE TABLE IF NOT EXISTS books (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                subtitle TEXT NOT NULL DEFAULT '',
                genre TEXT NOT NULL DEFAULT '판타지',
                concept TEXT NOT NULL DEFAULT '',
                characters TEXT NOT NULL DEFAULT '',
                art_style TEXT NOT NULL DEFAULT '',
                narrator_tone TEXT NOT NULL DEFAULT '몰입감 있고 서정적인 인터랙티브 스토리텔링',
                auto_image INTEGER NOT NULL DEFAULT 1,
                is_adult INTEGER NOT NULL DEFAULT 0,
                image_provider TEXT,
                image_model TEXT,
                lora_name TEXT,
                lora_strength REAL NOT NULL DEFAULT 0.75,
                chat_provider TEXT,
                chat_model TEXT,
                agy_conversation_id TEXT,
                agy_model TEXT,
                cover_image_id TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS messages (
                id TEXT PRIMARY KEY,
                book_id TEXT NOT NULL,
                role TEXT NOT NULL,
                content TEXT NOT NULL,
                scene_title TEXT,
                mood TEXT,
                image_prompt TEXT,
                choices_json TEXT NOT NULL DEFAULT '[]',
                turn_index INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_messages_book_turn
                ON messages(book_id, turn_index, created_at);

            CREATE TABLE IF NOT EXISTS images (
                id TEXT PRIMARY KEY,
                book_id TEXT NOT NULL,
                message_id TEXT,
                file_path TEXT NOT NULL,
                caption TEXT NOT NULL DEFAULT '',
                scene_title TEXT NOT NULL DEFAULT '',
                prompt TEXT NOT NULL DEFAULT '',
                art_style TEXT NOT NULL DEFAULT '',
                turn_index INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE,
                FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE SET NULL
            );

            CREATE INDEX IF NOT EXISTS idx_images_book
                ON images(book_id, created_at);

            CREATE INDEX IF NOT EXISTS idx_images_message
                ON images(message_id);

            CREATE TABLE IF NOT EXISTS works (
                id TEXT PRIMARY KEY,
                book_id TEXT NOT NULL,
                title TEXT NOT NULL,
                format TEXT NOT NULL,
                custom_instruction TEXT NOT NULL DEFAULT '',
                content_markdown TEXT NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_works_book
                ON works(book_id, updated_at);

            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS studio_images (
                id TEXT PRIMARY KEY,
                file_path TEXT NOT NULL,
                prompt TEXT NOT NULL,
                negative_prompt TEXT NOT NULL DEFAULT '',
                provider TEXT NOT NULL DEFAULT 'agy',
                model_name TEXT NOT NULL DEFAULT '',
                width INTEGER NOT NULL DEFAULT 768,
                height INTEGER NOT NULL DEFAULT 1024,
                created_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_studio_images_created
                ON studio_images(created_at DESC);

            CREATE TABLE IF NOT EXISTS book_characters (
                id TEXT PRIMARY KEY,
                book_id TEXT NOT NULL,
                name TEXT NOT NULL,
                gender TEXT NOT NULL DEFAULT '',
                role_summary TEXT NOT NULL DEFAULT '',
                visual_design TEXT NOT NULL DEFAULT '',
                seed INTEGER NOT NULL DEFAULT 0,
                lock_design INTEGER NOT NULL DEFAULT 1,
                avatar_image_path TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS gdrive_uploaded_files (
                file_path TEXT PRIMARY KEY,
                drive_file_id TEXT NOT NULL,
                drive_file_name TEXT NOT NULL,
                folder_id TEXT NOT NULL DEFAULT '',
                uploaded_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS voice_samples (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                mode TEXT NOT NULL DEFAULT 'clone',
                ref_audio_path TEXT NOT NULL DEFAULT '',
                ref_text TEXT NOT NULL DEFAULT '',
                speaker TEXT NOT NULL DEFAULT 'Sohee',
                instruct TEXT NOT NULL DEFAULT '',
                language TEXT NOT NULL DEFAULT 'Korean',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS studio_voices (
                id TEXT PRIMARY KEY,
                file_path TEXT NOT NULL,
                text TEXT NOT NULL,
                mode TEXT NOT NULL DEFAULT 'clone',
                model_variant TEXT NOT NULL DEFAULT '',
                sample_id TEXT NOT NULL DEFAULT '',
                sample_name TEXT NOT NULL DEFAULT '',
                speaker TEXT NOT NULL DEFAULT '',
                instruct TEXT NOT NULL DEFAULT '',
                language TEXT NOT NULL DEFAULT 'Korean',
                duration_sec REAL NOT NULL DEFAULT 0.0,
                is_favorite INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_studio_voices_created
                ON studio_voices(created_at DESC);

            CREATE INDEX IF NOT EXISTS idx_book_characters_book
                ON book_characters(book_id, created_at);

            CREATE TABLE IF NOT EXISTS lorebook_entries (
                id TEXT PRIMARY KEY,
                book_id TEXT NOT NULL,
                title TEXT NOT NULL,
                keywords TEXT NOT NULL DEFAULT '',
                content TEXT NOT NULL DEFAULT '',
                always_active INTEGER NOT NULL DEFAULT 0,
                enabled INTEGER NOT NULL DEFAULT 1,
                priority INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_lorebook_book
                ON lorebook_entries(book_id, priority DESC, created_at ASC);
            ",
        )
        .map_err(|e| format!("Failed to initialize SQLite schema: {e}"))?;

        // Lightweight migrations for existing databases
        let _ = conn.execute(
            "ALTER TABLE books ADD COLUMN is_adult INTEGER NOT NULL DEFAULT 0",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE books ADD COLUMN adult_intensity TEXT NOT NULL DEFAULT 'explicit'",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE books ADD COLUMN player_gender TEXT NOT NULL DEFAULT ''",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE books ADD COLUMN player_name TEXT NOT NULL DEFAULT ''",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE books ADD COLUMN player_persona TEXT NOT NULL DEFAULT ''",
            [],
        );
        let _ = conn.execute("ALTER TABLE books ADD COLUMN image_provider TEXT", []);
        let _ = conn.execute("ALTER TABLE books ADD COLUMN image_model TEXT", []);
        let _ = conn.execute("ALTER TABLE books ADD COLUMN lora_name TEXT", []);
        let _ = conn.execute(
            "ALTER TABLE books ADD COLUMN lora_strength REAL NOT NULL DEFAULT 0.75",
            [],
        );
        let _ = conn.execute("ALTER TABLE books ADD COLUMN chat_provider TEXT", []);
        let _ = conn.execute("ALTER TABLE books ADD COLUMN chat_model TEXT", []);
        let _ = conn.execute(
            "ALTER TABLE books ADD COLUMN story_memory TEXT NOT NULL DEFAULT ''",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE studio_images ADD COLUMN generation_params TEXT NOT NULL DEFAULT ''",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE book_characters ADD COLUMN voice_sample_id TEXT NOT NULL DEFAULT ''",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE book_characters ADD COLUMN gender TEXT NOT NULL DEFAULT ''",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE book_characters ADD COLUMN is_protagonist INTEGER NOT NULL DEFAULT 0",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE book_characters ADD COLUMN voice_name TEXT NOT NULL DEFAULT ''",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE book_characters ADD COLUMN voice_pitch REAL NOT NULL DEFAULT 1.0",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE book_characters ADD COLUMN affinity INTEGER NOT NULL DEFAULT 0",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE book_characters ADD COLUMN relationship_note TEXT NOT NULL DEFAULT ''",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE images ADD COLUMN is_favorite INTEGER NOT NULL DEFAULT 0",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE studio_images ADD COLUMN is_favorite INTEGER NOT NULL DEFAULT 0",
            [],
        );

        for column in ["memory_note", "scene_key"] {
            let exists: bool = conn.query_row(
                "SELECT EXISTS(SELECT 1 FROM pragma_table_info('messages') WHERE name = ?1)",
                [column], |row| row.get(0),
            ).map_err(|e| e.to_string())?;
            if !exists {
                conn.execute(&format!("ALTER TABLE messages ADD COLUMN {column} TEXT"), [])
                    .map_err(|e| format!("Failed to migrate message metadata: {e}"))?;
            }
        }

        Ok(Self { conn, data_dir })
    }

    pub fn book_dir(&self, book_id: &str) -> PathBuf {
        self.data_dir.join("books").join(book_id)
    }

    pub fn book_images_dir(&self, book_id: &str) -> Result<PathBuf, String> {
        let dir = self.book_dir(book_id).join("images");
        fs::create_dir_all(&dir)
            .map_err(|e| format!("Failed to create book images dir: {e}"))?;
        Ok(dir)
    }

    pub fn book_exports_dir(&self, book_id: &str) -> Result<PathBuf, String> {
        let dir = self.book_dir(book_id).join("exports");
        fs::create_dir_all(&dir)
            .map_err(|e| format!("Failed to create book exports dir: {e}"))?;
        Ok(dir)
    }

    pub fn book_characters_dir(&self, book_id: &str) -> Result<PathBuf, String> {
        let dir = self.book_dir(book_id).join("characters");
        fs::create_dir_all(&dir)
            .map_err(|e| format!("Failed to create book characters dir: {e}"))?;
        Ok(dir)
    }

    pub fn studio_images_dir(&self) -> Result<PathBuf, String> {
        let dir = self.data_dir.join("studio_images");
        fs::create_dir_all(&dir)
            .map_err(|e| format!("Failed to create studio images dir: {e}"))?;
        Ok(dir)
    }

    pub fn settings_json_path(&self) -> PathBuf {
        self.data_dir.join("settings.json")
    }

    fn write_settings_json(&self, settings: &AppSettings) -> Result<(), String> {
        let path = self.settings_json_path();
        let tmp_path = self.data_dir.join("settings.json.tmp");
        let payload = serde_json::to_string_pretty(settings)
            .map_err(|e| format!("설정 JSON 직렬화에 실패했어요: {e}"))?;
        fs::write(&tmp_path, payload.as_bytes())
            .map_err(|e| format!("설정 임시 파일 저장에 실패했어요: {e}"))?;
        if let Err(_) = fs::rename(&tmp_path, &path) {
            fs::write(&path, payload.as_bytes())
                .map_err(|e| format!("settings.json 저장에 실패했어요: {e}"))?;
            let _ = fs::remove_file(&tmp_path);
        }
        Ok(())
    }

    fn load_legacy_settings_from_sqlite(&self) -> AppSettings {
        let get_val = |key: &str, default: &str| -> String {
            self.conn
                .query_row("SELECT value FROM settings WHERE key = ?1", [key], |r| {
                    r.get::<_, String>(0)
                })
                .optional()
                .ok()
                .flatten()
                .unwrap_or_else(|| default.to_string())
        };

        let legacy_row_count: i64 = self
            .conn
            .query_row("SELECT COUNT(*) FROM settings", [], |r| r.get(0))
            .unwrap_or(0);
        let books_count: i64 = self
            .conn
            .query_row("SELECT COUNT(*) FROM books", [], |r| r.get(0))
            .unwrap_or(0);

        let embedded_chat_model = get_val("embedded_chat_model", "");
        let comfyui_checkpoint = get_val("comfyui_checkpoint", "");
        let llm_model = get_val("llm_model", "");

        // Fresh install (no legacy settings rows) or nothing configured yet -> show Setup Wizard
        let setup_completed = legacy_row_count > 0
            && (books_count > 0
                || !embedded_chat_model.trim().is_empty()
                || !comfyui_checkpoint.trim().is_empty()
                || !llm_model.trim().is_empty());

        AppSettings {
            agy_path: get_val("agy_path", "agy"),
            default_model: get_val("default_model", ""),
            default_effort: get_val("default_effort", "medium"),
            player_gender: get_val("player_gender", ""),
            player_name: get_val("player_name", ""),
            player_persona: get_val("player_persona", ""),
            saved_personas: Vec::new(),
            data_dir: self.data_dir.to_string_lossy().to_string(),
            chat_provider: get_val("chat_provider", "agy"),
            llm_base_url: get_val("llm_base_url", "http://127.0.0.1:11434/v1"),
            llm_api_key: get_val("llm_api_key", ""),
            llm_model,
            llm_temperature: get_val("llm_temperature", "0.85").parse().unwrap_or(0.85),
            embedded_chat_model,
            embedded_llm_gpu: get_val("embedded_llm_gpu", "1") != "0",
            gemini_support_enabled: get_val("gemini_support_enabled", "1") != "0",
            llm_models_dir: get_val("llm_models_dir", ""),
            image_prompt_provider: get_val("image_prompt_provider", "same"),
            image_prompt_base_url: get_val("image_prompt_base_url", "http://127.0.0.1:11434/v1"),
            image_prompt_api_key: get_val("image_prompt_api_key", ""),
            image_prompt_model: get_val("image_prompt_model", ""),
            image_provider: get_val("image_provider", "agy"),
            comfyui_url: get_val("comfyui_url", "http://127.0.0.1:8188"),
            comfyui_checkpoint,
            comfyui_lora: get_val("comfyui_lora", ""),
            comfyui_lora_strength: get_val("comfyui_lora_strength", "0.75")
                .parse()
                .unwrap_or(0.75),
            comfyui_width: get_val("comfyui_width", "768").parse().unwrap_or(768),
            comfyui_height: get_val("comfyui_height", "1024").parse().unwrap_or(1024),
            comfyui_steps: get_val("comfyui_steps", "24").parse().unwrap_or(24),
            comfyui_cfg: get_val("comfyui_cfg", "6.5").parse().unwrap_or(6.5),
            comfyui_negative_prompt: get_val(
                "comfyui_negative_prompt",
                "lowres, bad anatomy, bad hands, text, watermark, signature, blurry, worst quality, low quality",
            ),
            setup_completed,
            blur_media: get_val("blur_media", "0") == "1",
            use_image_background: get_val("use_image_background", "0") == "1",
            performance_preset: get_val("performance_preset", "auto"),
            face_lock_enabled: get_val("face_lock_enabled", "1") != "0",
            face_lock_strength: get_val("face_lock_strength", "0.65")
                .parse()
                .unwrap_or(0.65),
            minimize_to_tray: get_val("minimize_to_tray", "1") != "0",
            gdrive_sync_enabled: false,
            gdrive_sync_mode: "folder".to_string(),
            gdrive_sync_folder: String::new(),
            gdrive_sync_interval_mins: 5,
            gdrive_oauth_client_id: String::new(),
            gdrive_oauth_client_secret: String::new(),
            gdrive_oauth_refresh_token: String::new(),
            gdrive_account_email: String::new(),
            gdrive_last_synced_at: String::new(),
            gdrive_remote_folder_id: String::new(),
            gdrive_remote_folder_name: String::new(),
            voice_engine_url: "http://127.0.0.1:8192".to_string(),
            voice_model_size: "0.6b".to_string(),
        }
    }

    pub fn get_settings(&self) -> Result<AppSettings, String> {
        let path = self.settings_json_path();
        if path.exists() {
            if let Ok(raw) = fs::read_to_string(&path) {
                if let Ok(mut parsed) = serde_json::from_str::<AppSettings>(&raw) {
                    parsed.data_dir = self.data_dir.to_string_lossy().to_string();
                    parsed.player_gender = Self::normalize_gender(&parsed.player_gender);
                    parsed.comfyui_lora_strength = parsed.comfyui_lora_strength.clamp(0.0, 1.5);
                    return Ok(parsed);
                }
            }
        }

        // One-time migration from legacy SQLite settings table -> settings.json
        let migrated = self.load_legacy_settings_from_sqlite();
        let _ = self.write_settings_json(&migrated);
        Ok(migrated)
    }

    pub fn save_settings(&self, input: SaveSettingsInput) -> Result<AppSettings, String> {
        let current = self.get_settings()?;
        let next = AppSettings {
            agy_path: {
                let v = input.agy_path.trim().to_string();
                if v.is_empty() {
                    current.agy_path
                } else {
                    v
                }
            },
            default_model: input.default_model.trim().to_string(),
            default_effort: {
                let v = input.default_effort.trim().to_string();
                if v.is_empty() {
                    current.default_effort
                } else {
                    v
                }
            },
            player_gender: Self::normalize_gender(
                input
                    .player_gender
                    .as_deref()
                    .unwrap_or(&current.player_gender),
            ),
            player_name: input
                .player_name
                .unwrap_or(current.player_name)
                .trim()
                .to_string(),
            player_persona: input
                .player_persona
                .unwrap_or(current.player_persona)
                .trim()
                .to_string(),
            saved_personas: input
                .saved_personas
                .unwrap_or(current.saved_personas)
                .into_iter()
                .filter_map(|mut p| {
                    p.name = p.name.trim().to_string();
                    p.persona = p.persona.trim().to_string();
                    p.gender = Self::normalize_gender(&p.gender);
                    if p.id.trim().is_empty() {
                        p.id = Uuid::new_v4().to_string();
                    }
                    if p.name.is_empty() && p.persona.is_empty() {
                        None
                    } else {
                        Some(p)
                    }
                })
                .collect(),
            data_dir: self.data_dir.to_string_lossy().to_string(),
            chat_provider: input
                .chat_provider
                .unwrap_or(current.chat_provider)
                .trim()
                .to_string(),
            llm_base_url: input
                .llm_base_url
                .unwrap_or(current.llm_base_url)
                .trim()
                .to_string(),
            llm_api_key: input
                .llm_api_key
                .unwrap_or(current.llm_api_key)
                .trim()
                .to_string(),
            llm_model: input
                .llm_model
                .unwrap_or(current.llm_model)
                .trim()
                .to_string(),
            llm_temperature: input
                .llm_temperature
                .unwrap_or(current.llm_temperature)
                .clamp(0.0, 2.0),
            embedded_chat_model: input
                .embedded_chat_model
                .unwrap_or(current.embedded_chat_model)
                .trim()
                .to_string(),
            embedded_llm_gpu: input.embedded_llm_gpu.unwrap_or(current.embedded_llm_gpu),
            gemini_support_enabled: input
                .gemini_support_enabled
                .unwrap_or(current.gemini_support_enabled),
            llm_models_dir: input
                .llm_models_dir
                .unwrap_or(current.llm_models_dir)
                .trim()
                .to_string(),
            image_prompt_provider: input
                .image_prompt_provider
                .unwrap_or(current.image_prompt_provider)
                .trim()
                .to_string(),
            image_prompt_base_url: input
                .image_prompt_base_url
                .unwrap_or(current.image_prompt_base_url)
                .trim()
                .to_string(),
            image_prompt_api_key: input
                .image_prompt_api_key
                .unwrap_or(current.image_prompt_api_key)
                .trim()
                .to_string(),
            image_prompt_model: input
                .image_prompt_model
                .unwrap_or(current.image_prompt_model)
                .trim()
                .to_string(),
            image_provider: input
                .image_provider
                .unwrap_or(current.image_provider)
                .trim()
                .to_string(),
            comfyui_url: input
                .comfyui_url
                .unwrap_or(current.comfyui_url)
                .trim()
                .to_string(),
            comfyui_checkpoint: input
                .comfyui_checkpoint
                .unwrap_or(current.comfyui_checkpoint)
                .trim()
                .to_string(),
            comfyui_lora: input
                .comfyui_lora
                .unwrap_or(current.comfyui_lora)
                .trim()
                .to_string(),
            comfyui_lora_strength: input
                .comfyui_lora_strength
                .unwrap_or(current.comfyui_lora_strength)
                .clamp(0.0, 1.5),
            comfyui_width: input.comfyui_width.unwrap_or(current.comfyui_width),
            comfyui_height: input.comfyui_height.unwrap_or(current.comfyui_height),
            comfyui_steps: input.comfyui_steps.unwrap_or(current.comfyui_steps),
            comfyui_cfg: input.comfyui_cfg.unwrap_or(current.comfyui_cfg),
            comfyui_negative_prompt: input
                .comfyui_negative_prompt
                .unwrap_or(current.comfyui_negative_prompt)
                .trim()
                .to_string(),
            setup_completed: input.setup_completed.unwrap_or(current.setup_completed),
            blur_media: input.blur_media.unwrap_or(current.blur_media),
            use_image_background: input
                .use_image_background
                .unwrap_or(current.use_image_background),
            performance_preset: {
                let raw = input
                    .performance_preset
                    .unwrap_or(current.performance_preset)
                    .trim()
                    .to_lowercase();
                match raw.as_str() {
                    "low" | "balanced" | "high" | "auto" => raw,
                    _ => "auto".to_string(),
                }
            },
            face_lock_enabled: input.face_lock_enabled.unwrap_or(current.face_lock_enabled),
            face_lock_strength: input
                .face_lock_strength
                .unwrap_or(current.face_lock_strength)
                .clamp(0.15, 1.0),
            minimize_to_tray: input.minimize_to_tray.unwrap_or(current.minimize_to_tray),
            gdrive_sync_enabled: input
                .gdrive_sync_enabled
                .unwrap_or(current.gdrive_sync_enabled),
            gdrive_sync_mode: match input
                .gdrive_sync_mode
                .as_deref()
                .unwrap_or(&current.gdrive_sync_mode)
                .trim()
                .to_lowercase()
                .as_str()
            {
                "oauth" => "oauth".to_string(),
                _ => "folder".to_string(),
            },
            gdrive_sync_folder: input
                .gdrive_sync_folder
                .unwrap_or(current.gdrive_sync_folder)
                .trim()
                .to_string(),
            gdrive_sync_interval_mins: input
                .gdrive_sync_interval_mins
                .unwrap_or(current.gdrive_sync_interval_mins)
                .clamp(1, 120),
            gdrive_oauth_client_id: input
                .gdrive_oauth_client_id
                .unwrap_or(current.gdrive_oauth_client_id)
                .trim()
                .to_string(),
            gdrive_oauth_client_secret: input
                .gdrive_oauth_client_secret
                .unwrap_or(current.gdrive_oauth_client_secret)
                .trim()
                .to_string(),
            gdrive_oauth_refresh_token: input
                .gdrive_oauth_refresh_token
                .unwrap_or(current.gdrive_oauth_refresh_token)
                .trim()
                .to_string(),
            gdrive_account_email: input
                .gdrive_account_email
                .unwrap_or(current.gdrive_account_email)
                .trim()
                .to_string(),
            gdrive_last_synced_at: input
                .gdrive_last_synced_at
                .unwrap_or(current.gdrive_last_synced_at)
                .trim()
                .to_string(),
            gdrive_remote_folder_id: input
                .gdrive_remote_folder_id
                .unwrap_or(current.gdrive_remote_folder_id)
                .trim()
                .to_string(),
            gdrive_remote_folder_name: input
                .gdrive_remote_folder_name
                .unwrap_or(current.gdrive_remote_folder_name)
                .trim()
                .to_string(),
            voice_engine_url: {
                let raw = input
                    .voice_engine_url
                    .unwrap_or(current.voice_engine_url)
                    .trim()
                    .trim_end_matches('/')
                    .to_string();
                if raw.is_empty() {
                    "http://127.0.0.1:8192".to_string()
                } else {
                    raw
                }
            },
            voice_model_size: match input
                .voice_model_size
                .as_deref()
                .unwrap_or(&current.voice_model_size)
                .trim()
                .to_lowercase()
                .as_str()
            {
                "1.7b" => "1.7b".to_string(),
                _ => "0.6b".to_string(),
            },
        };

        self.write_settings_json(&next)?;
        Ok(next)
    }

    pub fn export_settings_backup(&self) -> Result<String, String> {
        let mut s = self.get_settings()?;
        // Strip sensitive API keys & OAuth tokens from backup file for safety
        s.llm_api_key.clear();
        s.image_prompt_api_key.clear();
        s.gdrive_oauth_client_secret.clear();
        s.gdrive_oauth_refresh_token.clear();

        let exports_dir = self.data_dir.join("exports");
        fs::create_dir_all(&exports_dir)
            .map_err(|e| format!("백업 폴더 생성에 실패했어요: {e}"))?;
        let ts = Utc::now().format("%Y%m%d-%H%M%S");
        let file_path = exports_dir.join(format!("storychat-settings-{ts}.json"));
        let payload = serde_json::to_string_pretty(&s)
            .map_err(|e| format!("백업 JSON 생성에 실패했어요: {e}"))?;
        fs::write(&file_path, payload.as_bytes())
            .map_err(|e| format!("백업 파일 저장에 실패했어요: {e}"))?;
        Ok(file_path.to_string_lossy().to_string())
    }

    pub fn import_settings_json(&self, raw_json: &str) -> Result<AppSettings, String> {
        let current = self.get_settings()?;
        let mut imported: AppSettings = serde_json::from_str(raw_json)
            .map_err(|e| format!("설정 파일 형식이 올바르지 않아요: {e}"))?;

        if imported.llm_api_key.trim().is_empty() {
            imported.llm_api_key = current.llm_api_key;
        }
        if imported.image_prompt_api_key.trim().is_empty() {
            imported.image_prompt_api_key = current.image_prompt_api_key;
        }
        if imported.gdrive_oauth_client_secret.trim().is_empty() {
            imported.gdrive_oauth_client_secret = current.gdrive_oauth_client_secret;
        }
        if imported.gdrive_oauth_refresh_token.trim().is_empty() {
            imported.gdrive_oauth_refresh_token = current.gdrive_oauth_refresh_token;
        }
        imported.data_dir = self.data_dir.to_string_lossy().to_string();
        imported.player_gender = Self::normalize_gender(&imported.player_gender);
        imported.player_name = imported.player_name.trim().to_string();
        imported.player_persona = imported.player_persona.trim().to_string();
        imported.comfyui_lora_strength = imported.comfyui_lora_strength.clamp(0.0, 1.5);
        imported.llm_temperature = imported.llm_temperature.clamp(0.0, 2.0);
        imported.llm_models_dir = imported.llm_models_dir.trim().to_string();

        self.write_settings_json(&imported)?;
        Ok(imported)
    }

    pub fn reset_settings(&self, keep_setup_completed: bool) -> Result<AppSettings, String> {
        let mut fresh: AppSettings = serde_json::from_str("{}")
            .map_err(|e| format!("기본 설정 초기화에 실패했어요: {e}"))?;
        fresh.data_dir = self.data_dir.to_string_lossy().to_string();
        fresh.setup_completed = keep_setup_completed;
        self.write_settings_json(&fresh)?;
        Ok(fresh)
    }

    fn normalize_adult_intensity(raw: &str) -> String {
        match raw.trim().to_lowercase().as_str() {
            "sensual" | "soft" | "romantic" => "sensual".to_string(),
            "unrestricted" | "extreme" | "max" => "unrestricted".to_string(),
            _ => "explicit".to_string(),
        }
    }

    pub fn list_books(&self) -> Result<Vec<Book>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "
                SELECT
                    b.id, b.title, b.subtitle, b.genre, b.concept, b.characters,
                    b.art_style, b.narrator_tone, b.auto_image, b.is_adult, b.adult_intensity,
                    b.player_gender, b.player_name, b.player_persona,
                    b.image_provider, b.image_model, b.lora_name, b.lora_strength,
                    b.chat_provider, b.chat_model,
                    b.agy_conversation_id,
                    b.agy_model, b.cover_image_id,
                    (SELECT file_path FROM images WHERE id = b.cover_image_id) AS cover_image_path,
                    b.story_memory,
                    (SELECT COUNT(*) FROM messages WHERE book_id = b.id) AS message_count,
                    (SELECT COUNT(*) FROM images WHERE book_id = b.id) AS image_count,
                    (SELECT COUNT(*) FROM works WHERE book_id = b.id) AS work_count,
                    b.created_at, b.updated_at
                FROM books b
                ORDER BY b.updated_at DESC
                ",
            )
            .map_err(|e| format!("Failed to prepare list_books query: {e}"))?;

        let rows = stmt
            .query_map([], |row| {
                Ok(Book {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    subtitle: row.get(2)?,
                    genre: row.get(3)?,
                    concept: row.get(4)?,
                    characters: row.get(5)?,
                    art_style: row.get(6)?,
                    narrator_tone: row.get(7)?,
                    auto_image: row.get::<_, i64>(8)? != 0,
                    is_adult: row.get::<_, i64>(9)? != 0,
                    adult_intensity: Self::normalize_adult_intensity(
                        &row.get::<_, Option<String>>(10)?.unwrap_or_default(),
                    ),
                    player_gender: row.get::<_, Option<String>>(11)?.unwrap_or_default(),
                    player_name: row.get::<_, Option<String>>(12)?.unwrap_or_default(),
                    player_persona: row.get::<_, Option<String>>(13)?.unwrap_or_default(),
                    image_provider: row.get(14)?,
                    image_model: row.get(15)?,
                    lora_name: row.get(16)?,
                    lora_strength: row.get::<_, Option<f64>>(17)?.unwrap_or(0.75),
                    chat_provider: row.get(18)?,
                    chat_model: row.get(19)?,
                    agy_conversation_id: row.get(20)?,
                    agy_model: row.get(21)?,
                    cover_image_id: row.get(22)?,
                    cover_image_path: row.get(23)?,
                    story_memory: row.get::<_, Option<String>>(24)?.unwrap_or_default(),
                    message_count: row.get(25)?,
                    image_count: row.get(26)?,
                    work_count: row.get(27)?,
                    created_at: row.get(28)?,
                    updated_at: row.get(29)?,
                })
            })
            .map_err(|e| format!("Failed to query books: {e}"))?;

        let mut books = Vec::new();
        for item in rows {
            books.push(item.map_err(|e| format!("Row read error: {e}"))?);
        }
        Ok(books)
    }

    pub fn get_book(&self, book_id: &str) -> Result<Book, String> {
        self.conn
            .query_row(
                "
                SELECT
                    b.id, b.title, b.subtitle, b.genre, b.concept, b.characters,
                    b.art_style, b.narrator_tone, b.auto_image, b.is_adult, b.adult_intensity,
                    b.player_gender, b.player_name, b.player_persona,
                    b.image_provider, b.image_model, b.lora_name, b.lora_strength,
                    b.chat_provider, b.chat_model,
                    b.agy_conversation_id,
                    b.agy_model, b.cover_image_id,
                    (SELECT file_path FROM images WHERE id = b.cover_image_id) AS cover_image_path,
                    b.story_memory,
                    (SELECT COUNT(*) FROM messages WHERE book_id = b.id) AS message_count,
                    (SELECT COUNT(*) FROM images WHERE book_id = b.id) AS image_count,
                    (SELECT COUNT(*) FROM works WHERE book_id = b.id) AS work_count,
                    b.created_at, b.updated_at
                FROM books b
                WHERE b.id = ?1
                ",
                [book_id],
                |row| {
                    Ok(Book {
                        id: row.get(0)?,
                        title: row.get(1)?,
                        subtitle: row.get(2)?,
                        genre: row.get(3)?,
                        concept: row.get(4)?,
                        characters: row.get(5)?,
                        art_style: row.get(6)?,
                        narrator_tone: row.get(7)?,
                        auto_image: row.get::<_, i64>(8)? != 0,
                        is_adult: row.get::<_, i64>(9)? != 0,
                        adult_intensity: Self::normalize_adult_intensity(
                            &row.get::<_, Option<String>>(10)?.unwrap_or_default(),
                        ),
                        player_gender: row.get::<_, Option<String>>(11)?.unwrap_or_default(),
                        player_name: row.get::<_, Option<String>>(12)?.unwrap_or_default(),
                        player_persona: row.get::<_, Option<String>>(13)?.unwrap_or_default(),
                        image_provider: row.get(14)?,
                        image_model: row.get(15)?,
                        lora_name: row.get(16)?,
                        lora_strength: row.get::<_, Option<f64>>(17)?.unwrap_or(0.75),
                        chat_provider: row.get(18)?,
                        chat_model: row.get(19)?,
                        agy_conversation_id: row.get(20)?,
                        agy_model: row.get(21)?,
                        cover_image_id: row.get(22)?,
                        cover_image_path: row.get(23)?,
                        story_memory: row.get::<_, Option<String>>(24)?.unwrap_or_default(),
                        message_count: row.get(25)?,
                        image_count: row.get(26)?,
                        work_count: row.get(27)?,
                        created_at: row.get(28)?,
                        updated_at: row.get(29)?,
                    })
                },
            )
            .map_err(|e| format!("Book not found ({book_id}): {e}"))
    }

    pub fn create_book(&self, input: CreateBookInput) -> Result<Book, String> {
        let id = Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();
        let subtitle = input.subtitle.unwrap_or_default();
        let characters = input.characters.unwrap_or_default();
        let narrator_tone = input
            .narrator_tone
            .unwrap_or_else(|| "몰입감 있고 서정적인 인터랙티브 스토리텔링".to_string());
        let auto_image = if input.auto_image.unwrap_or(true) { 1 } else { 0 };
        let is_adult = if input.is_adult.unwrap_or(false) { 1 } else { 0 };
        let adult_intensity =
            Self::normalize_adult_intensity(input.adult_intensity.as_deref().unwrap_or("explicit"));
        let player_gender = Self::normalize_gender(input.player_gender.as_deref().unwrap_or(""));
        let player_name = input.player_name.unwrap_or_default().trim().to_string();
        let player_persona = input.player_persona.unwrap_or_default().trim().to_string();
        let image_provider = input.image_provider.filter(|s| !s.trim().is_empty());
        let image_model = input.image_model.filter(|s| !s.trim().is_empty());
        let lora_name = input.lora_name.filter(|s| !s.trim().is_empty());
        let lora_strength = input.lora_strength.unwrap_or(0.75).clamp(0.0, 1.5);
        let chat_provider = input.chat_provider.filter(|s| !s.trim().is_empty());
        let chat_model = input.chat_model.filter(|s| !s.trim().is_empty());

        self.conn
            .execute(
                "INSERT INTO books (
                    id, title, subtitle, genre, concept, characters,
                    art_style, narrator_tone, auto_image, is_adult, adult_intensity,
                    player_gender, player_name, player_persona,
                    image_provider, image_model, lora_name, lora_strength,
                    chat_provider, chat_model,
                    agy_model, created_at, updated_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23)",
                params![
                    id,
                    input.title.trim(),
                    subtitle.trim(),
                    input.genre.trim(),
                    input.concept.trim(),
                    characters.trim(),
                    input.art_style.trim(),
                    narrator_tone.trim(),
                    auto_image,
                    is_adult,
                    adult_intensity,
                    player_gender,
                    player_name,
                    player_persona,
                    image_provider,
                    image_model,
                    lora_name,
                    lora_strength,
                    chat_provider,
                    chat_model,
                    input.agy_model.filter(|m| !m.trim().is_empty()),
                    now,
                    now
                ],
            )
            .map_err(|e| format!("Failed to create book: {e}"))?;

        let _ = self.book_images_dir(&id)?;
        let _ = self.book_exports_dir(&id)?;
        let _ = self.book_characters_dir(&id)?;

        let created = self.get_book(&id)?;
        let _ = self.ensure_protagonist_character(&id);
        if !created.characters.trim().is_empty() {
            let _ = self.sync_characters_from_book_text(&id, &created.characters);
        }
        Ok(created)
    }

    pub fn update_book(&self, input: UpdateBookInput) -> Result<Book, String> {
        let current = self.get_book(&input.id)?;
        let now = Utc::now().to_rfc3339();

        let title = input.title.unwrap_or(current.title);
        let subtitle = input.subtitle.unwrap_or(current.subtitle);
        let genre = input.genre.unwrap_or(current.genre);
        let concept = input.concept.unwrap_or(current.concept);
        let characters_updated = input.characters.is_some();
        let characters = input.characters.unwrap_or(current.characters);
        let art_style = input.art_style.unwrap_or(current.art_style);
        let narrator_tone = input.narrator_tone.unwrap_or(current.narrator_tone);
        let auto_image = if input.auto_image.unwrap_or(current.auto_image) {
            1
        } else {
            0
        };
        let is_adult = if input.is_adult.unwrap_or(current.is_adult) {
            1
        } else {
            0
        };
        let adult_intensity = match input.adult_intensity {
            Some(v) => Self::normalize_adult_intensity(&v),
            None => current.adult_intensity,
        };
        let player_gender_updated = input.player_gender.is_some();
        let player_gender = match input.player_gender {
            Some(g) => Self::normalize_gender(&g),
            None => current.player_gender,
        };
        let player_name_updated = input.player_name.is_some();
        let player_name = match input.player_name {
            Some(n) => n.trim().to_string(),
            None => current.player_name,
        };
        let player_persona_updated = input.player_persona.is_some();
        let player_persona = match input.player_persona {
            Some(p) => p.trim().to_string(),
            None => current.player_persona,
        };
        let image_provider = match input.image_provider {
            Some(p) if !p.trim().is_empty() => Some(p),
            Some(_) => None,
            None => current.image_provider,
        };
        let image_model = match input.image_model {
            Some(m) if !m.trim().is_empty() => Some(m),
            Some(_) => None,
            None => current.image_model,
        };
        let lora_name = match input.lora_name {
            Some(l) if !l.trim().is_empty() => Some(l),
            Some(_) => None,
            None => current.lora_name,
        };
        let lora_strength = input
            .lora_strength
            .unwrap_or(current.lora_strength)
            .clamp(0.0, 1.5);
        let chat_provider = match input.chat_provider {
            Some(p) if !p.trim().is_empty() => Some(p),
            Some(_) => None,
            None => current.chat_provider,
        };
        let chat_model = match input.chat_model {
            Some(m) if !m.trim().is_empty() => Some(m),
            Some(_) => None,
            None => current.chat_model,
        };
        let agy_model = match input.agy_model {
            Some(m) if !m.trim().is_empty() => Some(m),
            Some(_) => None,
            None => current.agy_model,
        };
        let cover_image_id = input.cover_image_id.or(current.cover_image_id);

        self.conn
            .execute(
                "UPDATE books SET
                    title = ?1, subtitle = ?2, genre = ?3, concept = ?4, characters = ?5,
                    art_style = ?6, narrator_tone = ?7, auto_image = ?8, is_adult = ?9, adult_intensity = ?10,
                    player_gender = ?11, player_name = ?12, player_persona = ?13,
                    image_provider = ?14, image_model = ?15, lora_name = ?16, lora_strength = ?17,
                    chat_provider = ?18, chat_model = ?19,
                    agy_model = ?20, cover_image_id = ?21, updated_at = ?22
                 WHERE id = ?23",
                params![
                    title,
                    subtitle,
                    genre,
                    concept,
                    characters,
                    art_style,
                    narrator_tone,
                    auto_image,
                    is_adult,
                    adult_intensity,
                    player_gender,
                    player_name,
                    player_persona,
                    image_provider,
                    image_model,
                    lora_name,
                    lora_strength,
                    chat_provider,
                    chat_model,
                    agy_model,
                    cover_image_id,
                    now,
                    input.id
                ],
            )
            .map_err(|e| format!("Failed to update book: {e}"))?;

        let updated = self.get_book(&input.id)?;
        let _ = self.ensure_protagonist_character(&input.id);
        if player_gender_updated || player_name_updated || player_persona_updated {
            let protag_name = if updated.player_name.trim().is_empty() {
                "나".to_string()
            } else {
                updated.player_name.trim().to_string()
            };
            let protag_role = if updated.player_persona.trim().is_empty() {
                "이야기의 주인공 (플레이어)".to_string()
            } else {
                updated.player_persona.trim().to_string()
            };
            let _ = self.conn.execute(
                "UPDATE book_characters SET name = ?1, gender = ?2, role_summary = ?3, updated_at = ?4 WHERE book_id = ?5 AND is_protagonist = 1",
                params![protag_name, updated.player_gender, protag_role, now, input.id],
            );
        }
        if characters_updated {
            let _ = self.sync_characters_from_book_text(&input.id, &updated.characters);
        }
        self.get_book(&input.id)
    }

    pub fn set_book_conversation_id(
        &self,
        book_id: &str,
        conversation_id: Option<&str>,
    ) -> Result<(), String> {
        let now = Utc::now().to_rfc3339();
        self.conn
            .execute(
                "UPDATE books SET agy_conversation_id = ?1, updated_at = ?2 WHERE id = ?3",
                params![conversation_id, now, book_id],
            )
            .map_err(|e| format!("Failed to update conversation id: {e}"))?;
        Ok(())
    }

    pub fn set_book_cover(&self, book_id: &str, image_id: &str) -> Result<Book, String> {
        let now = Utc::now().to_rfc3339();
        self.conn
            .execute(
                "UPDATE books SET cover_image_id = ?1, updated_at = ?2 WHERE id = ?3",
                params![image_id, now, book_id],
            )
            .map_err(|e| format!("Failed to set cover image: {e}"))?;
        self.get_book(book_id)
    }

    pub fn delete_book(&self, book_id: &str) -> Result<(), String> {
        // Collect all image and avatar paths first so their cached thumbnails in thumbs/ are also deleted
        let mut media_paths: Vec<String> = Vec::new();
        if let Ok(mut stmt) = self
            .conn
            .prepare("SELECT file_path FROM images WHERE book_id = ?1")
        {
            if let Ok(rows) = stmt.query_map([book_id], |r| r.get::<_, String>(0)) {
                for p in rows.flatten() {
                    media_paths.push(p);
                }
            }
        }
        if let Ok(mut stmt) = self
            .conn
            .prepare("SELECT avatar_image_path FROM book_characters WHERE book_id = ?1 AND avatar_image_path IS NOT NULL")
        {
            if let Ok(rows) = stmt.query_map([book_id], |r| r.get::<_, String>(0)) {
                for p in rows.flatten() {
                    media_paths.push(p);
                }
            }
        }

        self.conn
            .execute("DELETE FROM books WHERE id = ?1", [book_id])
            .map_err(|e| format!("Failed to delete book: {e}"))?;

        for fp in &media_paths {
            self.remove_image_and_thumb(fp);
        }

        let dir = self.book_dir(book_id);
        if dir.exists() {
            let _ = fs::remove_dir_all(dir);
        }
        Ok(())
    }

    pub fn touch_book(&self, book_id: &str) -> Result<(), String> {
        let now = Utc::now().to_rfc3339();
        self.conn
            .execute(
                "UPDATE books SET updated_at = ?1 WHERE id = ?2",
                params![now, book_id],
            )
            .map_err(|e| format!("Failed to touch book: {e}"))?;
        Ok(())
    }

    pub fn list_messages(&self, book_id: &str) -> Result<Vec<Message>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT id, book_id, role, content, scene_title, mood, image_prompt, choices_json, turn_index, created_at, memory_note, scene_key
                 FROM messages WHERE book_id = ?1
                 ORDER BY turn_index ASC, created_at ASC",
            )
            .map_err(|e| format!("Failed to prepare list_messages: {e}"))?;

        let rows = stmt
            .query_map([book_id], |row| {
                let choices_str: String = row.get(7)?;
                let choices: Vec<String> = serde_json::from_str(&choices_str).unwrap_or_default();
                Ok(Message {
                    id: row.get(0)?,
                    book_id: row.get(1)?,
                    role: row.get(2)?,
                    content: row.get(3)?,
                    scene_title: row.get(4)?,
                    mood: row.get(5)?,
                    image_prompt: row.get(6)?,
                    choices,
                    turn_index: row.get(8)?,
                    created_at: row.get(9)?,
                    memory_note: row.get(10)?,
                    scene_key: row.get(11)?,
                })
            })
            .map_err(|e| format!("Failed to query messages: {e}"))?;

        let mut list = Vec::new();
        for item in rows {
            list.push(item.map_err(|e| format!("Row read error: {e}"))?);
        }
        Ok(list)
    }

    pub fn next_turn_index(&self, book_id: &str) -> Result<i64, String> {
        let max_idx: Option<i64> = self
            .conn
            .query_row(
                "SELECT MAX(turn_index) FROM messages WHERE book_id = ?1",
                [book_id],
                |r| r.get(0),
            )
            .map_err(|e| format!("Failed to read turn index: {e}"))?;
        Ok(max_idx.unwrap_or(0) + 1)
    }

    pub fn insert_message(
        &self,
        book_id: &str,
        role: &str,
        content: &str,
        scene_title: Option<&str>,
        mood: Option<&str>,
        image_prompt: Option<&str>,
        choices: &[String],
        turn_index: i64,
        meta: Option<&crate::agy::StoryMeta>,
    ) -> Result<Message, String> {
        let id = Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();
        let memory_note = meta.and_then(|m| m.memory_note.as_deref())
            .map(str::trim).filter(|s| !s.is_empty()).map(|s| s.chars().take(160).collect::<String>());
        let scene_key = meta.and_then(|m| m.scene_key.as_deref())
            .map(str::trim).filter(|s| !s.is_empty()).map(|s| s.chars().take(60).collect::<String>());
        let choices_json = serde_json::to_string(choices).unwrap_or_else(|_| "[]".to_string());

        self.conn
            .execute(
                "INSERT INTO messages (
                    id, book_id, role, content, scene_title, mood, image_prompt, choices_json, turn_index, created_at, memory_note, scene_key
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
                params![
                    id,
                    book_id,
                    role,
                    content,
                    scene_title,
                    mood,
                    image_prompt,
                    choices_json,
                    turn_index,
                    now,
                    memory_note,
                    scene_key
                ],
            )
            .map_err(|e| format!("Failed to insert message: {e}"))?;

        self.touch_book(book_id)?;

        Ok(Message {
            id,
            book_id: book_id.to_string(),
            role: role.to_string(),
            content: content.to_string(),
            scene_title: scene_title.map(|s| s.to_string()),
            mood: mood.map(|s| s.to_string()),
            image_prompt: image_prompt.map(|s| s.to_string()),
            memory_note,
            scene_key,
            choices: choices.to_vec(),
            turn_index,
            created_at: now,
        })
    }

    pub fn update_book_story_memory(&self, book_id: &str, memory: &str) -> Result<(), String> {
        let now = Utc::now().to_rfc3339();
        self.conn
            .execute(
                "UPDATE books SET story_memory = ?1, updated_at = ?2 WHERE id = ?3",
                params![memory.trim(), now, book_id],
            )
            .map_err(|e| format!("Failed to update story memory: {e}"))?;
        Ok(())
    }

    pub fn reset_book_chat(&self, book_id: &str) -> Result<(), String> {
        self.conn
            .execute("DELETE FROM messages WHERE book_id = ?1", [book_id])
            .map_err(|e| format!("Failed to clear messages: {e}"))?;
        self.set_book_conversation_id(book_id, None)?;
        let _ = self.update_book_story_memory(book_id, "");
        Ok(())
    }

    pub fn update_message_image_prompt(
        &self,
        message_id: &str,
        image_prompt: &str,
    ) -> Result<(), String> {
        self.conn
            .execute(
                "UPDATE messages SET image_prompt = ?1 WHERE id = ?2",
                params![image_prompt.trim(), message_id],
            )
            .map_err(|e| format!("Failed to update message image prompt: {e}"))?;
        Ok(())
    }

    pub fn update_message_choices(
        &self,
        message_id: &str,
        choices: &[String],
    ) -> Result<Message, String> {
        let choices_json = serde_json::to_string(choices).unwrap_or_else(|_| "[]".to_string());
        self.conn
            .execute(
                "UPDATE messages SET choices_json = ?1 WHERE id = ?2",
                params![choices_json, message_id],
            )
            .map_err(|e| format!("Failed to update choices: {e}"))?;

        self.conn
            .query_row(
                "SELECT id, book_id, role, content, scene_title, mood, image_prompt, choices_json, turn_index, created_at, memory_note, scene_key
                 FROM messages WHERE id = ?1",
                [message_id],
                |row| {
                    let cs: String = row.get(7)?;
                    let parsed: Vec<String> = serde_json::from_str(&cs).unwrap_or_default();
                    Ok(Message {
                        id: row.get(0)?,
                        book_id: row.get(1)?,
                        role: row.get(2)?,
                        content: row.get(3)?,
                        scene_title: row.get(4)?,
                        mood: row.get(5)?,
                        image_prompt: row.get(6)?,
                        choices: parsed,
                        turn_index: row.get(8)?,
                        created_at: row.get(9)?,
                        memory_note: row.get(10)?,
                        scene_key: row.get(11)?,
                    })
                },
            )
            .map_err(|e| format!("Failed to fetch updated message: {e}"))
    }

    pub fn update_message_content(
        &self,
        message_id: &str,
        content: &str,
    ) -> Result<Message, String> {
        let trimmed = content.trim();
        if trimmed.is_empty() {
            return Err("메시지 내용이 비어 있어요.".to_string());
        }
        self.conn
            .execute(
                "UPDATE messages SET content = ?1 WHERE id = ?2",
                params![trimmed, message_id],
            )
            .map_err(|e| format!("Failed to update message content: {e}"))?;

        let msg = self
            .conn
            .query_row(
                "SELECT id, book_id, role, content, scene_title, mood, image_prompt, choices_json, turn_index, created_at, memory_note, scene_key
                 FROM messages WHERE id = ?1",
                [message_id],
                |row| {
                    let cs: String = row.get(7)?;
                    let parsed: Vec<String> = serde_json::from_str(&cs).unwrap_or_default();
                    Ok(Message {
                        id: row.get(0)?,
                        book_id: row.get(1)?,
                        role: row.get(2)?,
                        content: row.get(3)?,
                        scene_title: row.get(4)?,
                        mood: row.get(5)?,
                        image_prompt: row.get(6)?,
                        choices: parsed,
                        turn_index: row.get(8)?,
                        created_at: row.get(9)?,
                        memory_note: row.get(10)?,
                        scene_key: row.get(11)?,
                    })
                },
            )
            .map_err(|e| format!("Failed to fetch updated message: {e}"))?;
        let _ = self.touch_book(&msg.book_id);
        Ok(msg)
    }

    pub fn rewind_chat_to_message(
        &self,
        book_id: &str,
        message_id: &str,
    ) -> Result<Vec<Message>, String> {
        let (target_turn, target_created): (i64, String) = self
            .conn
            .query_row(
                "SELECT turn_index, created_at FROM messages WHERE id = ?1 AND book_id = ?2",
                params![message_id, book_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .map_err(|_| "되돌릴 메시지를 찾지 못했어요.".to_string())?;

        self.conn
            .execute(
                "DELETE FROM messages
                 WHERE book_id = ?1
                   AND (turn_index > ?2 OR (turn_index = ?2 AND created_at > ?3))",
                params![book_id, target_turn, target_created],
            )
            .map_err(|e| format!("Failed to rewind chat: {e}"))?;

        // Reset remote CLI conversation id so next turn re-syncs cleanly with the rewound history
        let _ = self.set_book_conversation_id(book_id, None);
        self.list_messages(book_id)
    }

    pub fn delete_message(&self, message_id: &str) -> Result<(), String> {
        self.conn
            .execute("DELETE FROM messages WHERE id = ?1", [message_id])
            .map_err(|e| format!("Failed to delete message: {e}"))?;
        Ok(())
    }

    pub fn list_images(&self, book_id: &str) -> Result<Vec<LibraryImage>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT id, book_id, message_id, file_path, caption, scene_title, prompt, art_style, turn_index, COALESCE(is_favorite, 0), created_at
                 FROM images WHERE book_id = ?1
                 ORDER BY created_at DESC",
            )
            .map_err(|e| format!("Failed to prepare list_images: {e}"))?;

        let rows = stmt
            .query_map([book_id], |row| {
                Ok(LibraryImage {
                    id: row.get(0)?,
                    book_id: row.get(1)?,
                    message_id: row.get(2)?,
                    file_path: row.get(3)?,
                    caption: row.get(4)?,
                    scene_title: row.get(5)?,
                    prompt: row.get(6)?,
                    art_style: row.get(7)?,
                    turn_index: row.get(8)?,
                    is_favorite: row.get::<_, i64>(9)? != 0,
                    created_at: row.get(10)?,
                })
            })
            .map_err(|e| format!("Failed to query images: {e}"))?;

        let mut list = Vec::new();
        for item in rows {
            list.push(item.map_err(|e| format!("Row read error: {e}"))?);
        }
        Ok(list)
    }

    pub fn insert_image(
        &self,
        id: &str,
        book_id: &str,
        message_id: Option<&str>,
        file_path: &str,
        caption: &str,
        scene_title: &str,
        prompt: &str,
        art_style: &str,
        turn_index: i64,
    ) -> Result<LibraryImage, String> {
        let now = Utc::now().to_rfc3339();
        self.conn
            .execute(
                "INSERT INTO images (
                    id, book_id, message_id, file_path, caption, scene_title, prompt, art_style, turn_index, is_favorite, created_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 0, ?10)",
                params![
                    id,
                    book_id,
                    message_id,
                    file_path,
                    caption,
                    scene_title,
                    prompt,
                    art_style,
                    turn_index,
                    now
                ],
            )
            .map_err(|e| format!("Failed to insert image: {e}"))?;

        // Automatically set first generated image as book cover if none exists
        let book = self.get_book(book_id)?;
        if book.cover_image_id.is_none() {
            let _ = self.set_book_cover(book_id, id);
        } else {
            let _ = self.touch_book(book_id);
        }

        Ok(LibraryImage {
            id: id.to_string(),
            book_id: book_id.to_string(),
            message_id: message_id.map(|s| s.to_string()),
            file_path: file_path.to_string(),
            caption: caption.to_string(),
            scene_title: scene_title.to_string(),
            prompt: prompt.to_string(),
            art_style: art_style.to_string(),
            turn_index,
            is_favorite: false,
            created_at: now,
        })
    }

    pub fn get_image(&self, image_id: &str) -> Result<LibraryImage, String> {
        self.conn
            .query_row(
                "SELECT id, book_id, message_id, file_path, caption, scene_title, prompt, art_style, turn_index, COALESCE(is_favorite, 0), created_at
                 FROM images WHERE id = ?1",
                [image_id],
                |row| {
                    Ok(LibraryImage {
                        id: row.get(0)?,
                        book_id: row.get(1)?,
                        message_id: row.get(2)?,
                        file_path: row.get(3)?,
                        caption: row.get(4)?,
                        scene_title: row.get(5)?,
                        prompt: row.get(6)?,
                        art_style: row.get(7)?,
                        turn_index: row.get(8)?,
                        is_favorite: row.get::<_, i64>(9)? != 0,
                        created_at: row.get(10)?,
                    })
                },
            )
            .map_err(|_| "원본 이미지를 찾지 못했어요.".to_string())
    }

    pub fn toggle_image_favorite(&self, image_id: &str) -> Result<bool, String> {
        let current: i64 = self
            .conn
            .query_row(
                "SELECT COALESCE(is_favorite, 0) FROM images WHERE id = ?1",
                [image_id],
                |r| r.get(0),
            )
            .map_err(|_| "이미지를 찾지 못했어요.".to_string())?;
        let next = if current == 0 { 1 } else { 0 };
        self.conn
            .execute(
                "UPDATE images SET is_favorite = ?1 WHERE id = ?2",
                params![next, image_id],
            )
            .map_err(|e| format!("즐겨찾기 저장에 실패했어요: {e}"))?;
        Ok(next != 0)
    }

    fn remove_image_and_thumb(&self, file_path: &str) {
        let trimmed = file_path.trim();
        if trimmed.is_empty() {
            return;
        }
        let p = Path::new(trimmed);
        if p.is_file() {
            if let Some(thumb_name) = Self::compute_thumb_filename(trimmed) {
                let thumb_path = self.data_dir.join("thumbs").join(thumb_name);
                if thumb_path.is_file() {
                    let _ = fs::remove_file(&thumb_path);
                }
            }
            let _ = fs::remove_file(p);
        }
        let _ = self.conn.execute(
            "DELETE FROM gdrive_uploaded_files WHERE file_path = ?1",
            [trimmed],
        );
    }

    pub fn compute_thumb_filename(file_path: &str) -> Option<String> {
        let trimmed = file_path.trim();
        if trimmed.is_empty() {
            return None;
        }
        let p = Path::new(trimmed);
        let mtime_secs = fs::metadata(p)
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
        Some(format!("{h:016x}.jpg"))
    }

    pub fn checkpoint_and_optimize(&self) {
        let _ = self.conn.execute_batch(
            "PRAGMA wal_checkpoint(TRUNCATE);
             PRAGMA optimize;",
        );
    }

    /// Automatic storage hygiene: prevents old installers, orphan thumbnails, stale backup stages,
    /// orphan book directories, OS temp leftovers, and SQLite WAL files from accumulating on disk.
    pub fn run_storage_hygiene(&self) -> usize {
        use std::collections::HashSet;
        use std::time::{Duration, SystemTime};

        let mut removed = 0usize;

        // 1. Delete old update installers inside updates/ (no longer needed once app boots)
        let updates_dir = self.data_dir.join("updates");
        if let Ok(entries) = fs::read_dir(&updates_dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.is_file() {
                    if fs::remove_file(&p).is_ok() {
                        removed += 1;
                    }
                }
            }
        }

        // 2. Clean backups/: delete stale gdrive_stage_*.zip & keep only the 2 newest pre_restore_*.zip
        let backups_dir = self.data_dir.join("backups");
        if let Ok(entries) = fs::read_dir(&backups_dir) {
            let mut pre_restores: Vec<(SystemTime, PathBuf)> = Vec::new();
            for entry in entries.flatten() {
                let p = entry.path();
                if !p.is_file() {
                    continue;
                }
                let name = p
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("")
                    .to_ascii_lowercase();
                if name.starts_with("gdrive_stage_") || name.ends_with(".tmp") {
                    if fs::remove_file(&p).is_ok() {
                        removed += 1;
                    }
                } else if name.starts_with("pre_restore_") && name.ends_with(".zip") {
                    let mtime = fs::metadata(&p)
                        .and_then(|m| m.modified())
                        .unwrap_or(SystemTime::UNIX_EPOCH);
                    pre_restores.push((mtime, p));
                }
            }
            if pre_restores.len() > 2 {
                pre_restores.sort_by(|a, b| b.0.cmp(&a.0));
                for (_, old_path) in pre_restores.into_iter().skip(2) {
                    if fs::remove_file(&old_path).is_ok() {
                        removed += 1;
                    }
                }
            }
        }

        // 3. Garbage-collect orphan thumbnails and *.tmp.jpg in thumbs/
        let thumbs_dir = self.data_dir.join("thumbs");
        if thumbs_dir.is_dir() {
            let mut live_thumbs: HashSet<String> = HashSet::new();
            for sql in [
                "SELECT file_path FROM images",
                "SELECT file_path FROM studio_images",
                "SELECT avatar_image_path FROM book_characters WHERE avatar_image_path IS NOT NULL AND avatar_image_path != ''",
            ] {
                if let Ok(mut stmt) = self.conn.prepare(sql) {
                    if let Ok(rows) = stmt.query_map([], |r| r.get::<_, String>(0)) {
                        for fp in rows.flatten() {
                            if let Some(tname) = Self::compute_thumb_filename(&fp) {
                                live_thumbs.insert(tname);
                            }
                        }
                    }
                }
            }
            if let Ok(entries) = fs::read_dir(&thumbs_dir) {
                for entry in entries.flatten() {
                    let p = entry.path();
                    if !p.is_file() {
                        continue;
                    }
                    let name = p
                        .file_name()
                        .and_then(|n| n.to_str())
                        .unwrap_or("")
                        .to_string();
                    if name.ends_with(".tmp.jpg") || !live_thumbs.contains(&name) {
                        if fs::remove_file(&p).is_ok() {
                            removed += 1;
                        }
                    }
                }
            }
        }

        // 4. Remove orphan book folders under data_dir/books/ that no longer exist in SQLite
        let books_dir = self.data_dir.join("books");
        if books_dir.is_dir() {
            let mut live_book_ids: HashSet<String> = HashSet::new();
            if let Ok(mut stmt) = self.conn.prepare("SELECT id FROM books") {
                if let Ok(rows) = stmt.query_map([], |r| r.get::<_, String>(0)) {
                    for id in rows.flatten() {
                        live_book_ids.insert(id);
                    }
                }
            }
            if let Ok(entries) = fs::read_dir(&books_dir) {
                for entry in entries.flatten() {
                    let p = entry.path();
                    if p.is_dir() {
                        if let Some(dir_name) = p.file_name().and_then(|n| n.to_str()) {
                            if !live_book_ids.contains(dir_name) && fs::remove_dir_all(&p).is_ok() {
                                removed += 1;
                            }
                        }
                    }
                }
            }
        }

        // 5. Remove stale StoryChat temporary folders/files in OS %TEMP% older than 1 hour
        let one_hour = Duration::from_secs(3600);
        if let Ok(entries) = fs::read_dir(std::env::temp_dir()) {
            let now = SystemTime::now();
            for entry in entries.flatten() {
                let p = entry.path();
                let name = p
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("")
                    .to_ascii_lowercase();
                let is_storychat_tmp = name.starts_with("storychat_backup_")
                    || name.starts_with("storychat_restore_")
                    || name.starts_with("storychat_gdrive_pull_")
                    || name.starts_with("storychat_mask_")
                    || name.starts_with("storychat_comfy_")
                    || name.starts_with("storychat_chat_tts_");
                if !is_storychat_tmp {
                    continue;
                }
                let is_old = fs::metadata(&p)
                    .and_then(|m| m.modified())
                    .ok()
                    .and_then(|m| now.duration_since(m).ok())
                    .is_some_and(|age| age >= one_hour);
                if is_old {
                    let ok = if p.is_dir() {
                        fs::remove_dir_all(&p).is_ok()
                    } else {
                        fs::remove_file(&p).is_ok()
                    };
                    if ok {
                        removed += 1;
                    }
                }
            }
        }

        // 6. Clean orphan gdrive_uploaded_files records pointing to deleted files
        if let Ok(paths) = self.list_gdrive_uploaded_paths() {
            for fp in paths {
                if !Path::new(&fp).is_file() {
                    let _ = self.delete_gdrive_uploaded_record(&fp);
                }
            }
        }

        // 7. Truncate SQLite WAL and optimize query planner stats
        self.checkpoint_and_optimize();
        removed
    }

    pub fn delete_image(&self, image_id: &str) -> Result<(), String> {
        let info: Option<(String, String)> = self
            .conn
            .query_row(
                "SELECT book_id, file_path FROM images WHERE id = ?1",
                [image_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .map_err(|e| format!("Failed to find image: {e}"))?;

        if let Some((book_id, file_path)) = info {
            self.conn
                .execute(
                    "UPDATE books SET cover_image_id = NULL WHERE id = ?1 AND cover_image_id = ?2",
                    params![book_id, image_id],
                )
                .map_err(|e| format!("Failed to unset cover image: {e}"))?;
            self.conn
                .execute("DELETE FROM images WHERE id = ?1", [image_id])
                .map_err(|e| format!("Failed to delete image record: {e}"))?;

            self.remove_image_and_thumb(&file_path);
        }
        Ok(())
    }

    pub fn delete_images(&self, image_ids: &[String]) -> Result<usize, String> {
        let mut deleted = 0usize;
        for id in image_ids {
            let trimmed = id.trim();
            if trimmed.is_empty() {
                continue;
            }
            self.delete_image(trimmed)?;
            deleted += 1;
        }
        Ok(deleted)
    }

    pub fn delete_all_book_images(&self, book_id: &str) -> Result<usize, String> {
        let mut stmt = self
            .conn
            .prepare("SELECT file_path FROM images WHERE book_id = ?1")
            .map_err(|e| format!("Failed to list book images for delete: {e}"))?;
        let paths: Vec<String> = stmt
            .query_map([book_id], |r| r.get(0))
            .map_err(|e| format!("Failed to query book image paths: {e}"))?
            .filter_map(|r| r.ok())
            .collect();
        drop(stmt);

        self.conn
            .execute(
                "UPDATE books SET cover_image_id = NULL WHERE id = ?1",
                [book_id],
            )
            .map_err(|e| format!("Failed to clear cover image: {e}"))?;
        let count = self
            .conn
            .execute("DELETE FROM images WHERE book_id = ?1", [book_id])
            .map_err(|e| format!("Failed to delete all book images: {e}"))?;

        for fp in &paths {
            self.remove_image_and_thumb(fp);
        }
        Ok(count)
    }

    pub fn list_works(&self, book_id: &str) -> Result<Vec<Work>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT id, book_id, title, format, custom_instruction, content_markdown, created_at, updated_at
                 FROM works WHERE book_id = ?1
                 ORDER BY updated_at DESC",
            )
            .map_err(|e| format!("Failed to prepare list_works: {e}"))?;

        let rows = stmt
            .query_map([book_id], |row| {
                Ok(Work {
                    id: row.get(0)?,
                    book_id: row.get(1)?,
                    title: row.get(2)?,
                    format: row.get(3)?,
                    custom_instruction: row.get(4)?,
                    content_markdown: row.get(5)?,
                    created_at: row.get(6)?,
                    updated_at: row.get(7)?,
                })
            })
            .map_err(|e| format!("Failed to query works: {e}"))?;

        let mut list = Vec::new();
        for item in rows {
            list.push(item.map_err(|e| format!("Row read error: {e}"))?);
        }
        Ok(list)
    }

    pub fn get_work(&self, work_id: &str) -> Result<Work, String> {
        self.conn
            .query_row(
                "SELECT id, book_id, title, format, custom_instruction, content_markdown, created_at, updated_at
                 FROM works WHERE id = ?1",
                [work_id],
                |row| {
                    Ok(Work {
                        id: row.get(0)?,
                        book_id: row.get(1)?,
                        title: row.get(2)?,
                        format: row.get(3)?,
                        custom_instruction: row.get(4)?,
                        content_markdown: row.get(5)?,
                        created_at: row.get(6)?,
                        updated_at: row.get(7)?,
                    })
                },
            )
            .map_err(|e| format!("Work not found ({work_id}): {e}"))
    }

    pub fn insert_work(
        &self,
        book_id: &str,
        title: &str,
        format: &str,
        custom_instruction: &str,
        content_markdown: &str,
    ) -> Result<Work, String> {
        let id = Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();
        self.conn
            .execute(
                "INSERT INTO works (
                    id, book_id, title, format, custom_instruction, content_markdown, created_at, updated_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![
                    id,
                    book_id,
                    title.trim(),
                    format.trim(),
                    custom_instruction.trim(),
                    content_markdown,
                    now,
                    now
                ],
            )
            .map_err(|e| format!("Failed to insert work: {e}"))?;

        self.touch_book(book_id)?;
        self.get_work(&id)
    }

    pub fn update_work(
        &self,
        work_id: &str,
        title: &str,
        content_markdown: &str,
    ) -> Result<Work, String> {
        let now = Utc::now().to_rfc3339();
        self.conn
            .execute(
                "UPDATE works SET title = ?1, content_markdown = ?2, updated_at = ?3 WHERE id = ?4",
                params![title.trim(), content_markdown, now, work_id],
            )
            .map_err(|e| format!("Failed to update work: {e}"))?;
        self.get_work(work_id)
    }

    pub fn delete_work(&self, work_id: &str) -> Result<(), String> {
        self.conn
            .execute("DELETE FROM works WHERE id = ?1", [work_id])
            .map_err(|e| format!("Failed to delete work: {e}"))?;
        Ok(())
    }

    pub fn list_studio_images(&self) -> Result<Vec<StudioImage>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT id, file_path, prompt, negative_prompt, provider, model_name, width, height, COALESCE(is_favorite, 0), COALESCE(generation_params, ''), created_at
                 FROM studio_images
                 ORDER BY created_at DESC",
            )
            .map_err(|e| format!("Failed to prepare list_studio_images: {e}"))?;

        let rows = stmt
            .query_map([], |row| {
                let raw_params: String = row.get(9)?;
                let generation_params = if raw_params.trim().is_empty() {
                    None
                } else {
                    serde_json::from_str::<StudioGenerationParams>(&raw_params).ok()
                };
                Ok(StudioImage {
                    id: row.get(0)?,
                    file_path: row.get(1)?,
                    prompt: row.get(2)?,
                    negative_prompt: row.get(3)?,
                    provider: row.get(4)?,
                    model_name: row.get(5)?,
                    width: row.get(6)?,
                    height: row.get(7)?,
                    is_favorite: row.get::<_, i64>(8)? != 0,
                    generation_params,
                    created_at: row.get(10)?,
                })
            })
            .map_err(|e| format!("Failed to query studio_images: {e}"))?;

        let mut list = Vec::new();
        for item in rows {
            list.push(item.map_err(|e| format!("Row read error: {e}"))?);
        }
        Ok(list)
    }

    pub fn insert_studio_image(
        &self,
        id: &str,
        file_path: &str,
        prompt: &str,
        negative_prompt: &str,
        provider: &str,
        model_name: &str,
        width: i64,
        height: i64,
    ) -> Result<StudioImage, String> {
        self.insert_studio_image_with_params(
            id,
            file_path,
            prompt,
            negative_prompt,
            provider,
            model_name,
            width,
            height,
            None,
        )
    }

    pub fn insert_studio_image_with_params(
        &self,
        id: &str,
        file_path: &str,
        prompt: &str,
        negative_prompt: &str,
        provider: &str,
        model_name: &str,
        width: i64,
        height: i64,
        generation_params: Option<&StudioGenerationParams>,
    ) -> Result<StudioImage, String> {
        let now = Utc::now().to_rfc3339();
        let params_json = generation_params
            .and_then(|p| serde_json::to_string(p).ok())
            .unwrap_or_default();
        self.conn
            .execute(
                "INSERT INTO studio_images (
                    id, file_path, prompt, negative_prompt, provider, model_name, width, height, is_favorite, generation_params, created_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 0, ?9, ?10)",
                params![
                    id,
                    file_path,
                    prompt,
                    negative_prompt,
                    provider,
                    model_name,
                    width,
                    height,
                    params_json,
                    now
                ],
            )
            .map_err(|e| format!("Failed to insert studio image: {e}"))?;

        Ok(StudioImage {
            id: id.to_string(),
            file_path: file_path.to_string(),
            prompt: prompt.to_string(),
            negative_prompt: negative_prompt.to_string(),
            provider: provider.to_string(),
            model_name: model_name.to_string(),
            width,
            height,
            is_favorite: false,
            generation_params: generation_params.cloned(),
            created_at: now,
        })
    }

    pub fn get_studio_image(&self, image_id: &str) -> Result<StudioImage, String> {
        self.conn
            .query_row(
                "SELECT id, file_path, prompt, negative_prompt, provider, model_name, width, height, COALESCE(is_favorite, 0), COALESCE(generation_params, ''), created_at
                 FROM studio_images WHERE id = ?1",
                [image_id],
                |row| {
                    let raw_params: String = row.get(9)?;
                    let generation_params = if raw_params.trim().is_empty() {
                        None
                    } else {
                        serde_json::from_str::<StudioGenerationParams>(&raw_params).ok()
                    };
                    Ok(StudioImage {
                        id: row.get(0)?,
                        file_path: row.get(1)?,
                        prompt: row.get(2)?,
                        negative_prompt: row.get(3)?,
                        provider: row.get(4)?,
                        model_name: row.get(5)?,
                        width: row.get(6)?,
                        height: row.get(7)?,
                        is_favorite: row.get::<_, i64>(8)? != 0,
                        generation_params,
                        created_at: row.get(10)?,
                    })
                },
            )
            .map_err(|_| "원본 스튜디오 이미지를 찾지 못했어요.".to_string())
    }

    pub fn toggle_studio_image_favorite(&self, image_id: &str) -> Result<bool, String> {
        let current: i64 = self
            .conn
            .query_row(
                "SELECT COALESCE(is_favorite, 0) FROM studio_images WHERE id = ?1",
                [image_id],
                |r| r.get(0),
            )
            .map_err(|_| "스튜디오 이미지를 찾지 못했어요.".to_string())?;
        let next = if current == 0 { 1 } else { 0 };
        self.conn
            .execute(
                "UPDATE studio_images SET is_favorite = ?1 WHERE id = ?2",
                params![next, image_id],
            )
            .map_err(|e| format!("즐겨찾기 저장에 실패했어요: {e}"))?;
        Ok(next != 0)
    }

    pub fn delete_studio_image(&self, image_id: &str) -> Result<(), String> {
        let file_path: Option<String> = self
            .conn
            .query_row(
                "SELECT file_path FROM studio_images WHERE id = ?1",
                [image_id],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| format!("Failed to find studio image: {e}"))?;

        self.conn
            .execute("DELETE FROM studio_images WHERE id = ?1", [image_id])
            .map_err(|e| format!("Failed to delete studio image: {e}"))?;

        if let Some(fp) = file_path {
            self.remove_image_and_thumb(&fp);
        }
        Ok(())
    }

    pub fn delete_studio_images(&self, image_ids: &[String]) -> Result<usize, String> {
        let mut deleted = 0usize;
        for id in image_ids {
            let trimmed = id.trim();
            if trimmed.is_empty() {
                continue;
            }
            self.delete_studio_image(trimmed)?;
            deleted += 1;
        }
        Ok(deleted)
    }

    pub fn delete_all_studio_images(&self) -> Result<usize, String> {
        let mut stmt = self
            .conn
            .prepare("SELECT file_path FROM studio_images")
            .map_err(|e| format!("Failed to list studio images for delete: {e}"))?;
        let paths: Vec<String> = stmt
            .query_map([], |r| r.get(0))
            .map_err(|e| format!("Failed to query studio image paths: {e}"))?
            .filter_map(|r| r.ok())
            .collect();
        drop(stmt);

        let count = self
            .conn
            .execute("DELETE FROM studio_images", [])
            .map_err(|e| format!("Failed to delete all studio images: {e}"))?;

        for fp in &paths {
            self.remove_image_and_thumb(fp);
        }
        Ok(count)
    }

    pub fn generate_random_seed() -> i64 {
        let u = Uuid::new_v4();
        let b = u.as_bytes();
        // Keep positive 48-bit seed safe for JS numbers & SQLite INTEGER
        let val = u64::from_le_bytes([b[0], b[1], b[2], b[3], b[4], b[5], 0, 0]);
        ((val % 999_999_999_999) + 1) as i64
    }

    pub fn normalize_gender(raw: &str) -> String {
        let lower = raw.trim().to_lowercase();
        match lower.as_str() {
            "female" | "f" | "woman" | "girl" | "여" | "여성" | "여자" => "female".to_string(),
            "male" | "m" | "man" | "boy" | "남" | "남성" | "남자" => "male".to_string(),
            "other" | "nonbinary" | "기타" | "중성" | "무성" => "other".to_string(),
            _ => String::new(),
        }
    }

    pub fn parse_character_lines(raw: &str) -> Vec<(String, String, String)> {
        let mut results: Vec<(String, String, String)> = Vec::new();
        for line in raw.lines() {
            let mut s = line.trim();
            if s.is_empty() {
                continue;
            }
            // Strip common list bullets / numbering
            s = s.trim_start_matches(|c: char| matches!(c, '-' | '*' | '•' | '·' | '▪' | ' '));
            // Strip leading "1. " or "1) "
            if let Some(rest) = s
                .split_once(". ")
                .filter(|(num, _)| !num.is_empty() && num.chars().all(|c| c.is_ascii_digit()))
                .map(|(_, r)| r)
            {
                s = rest.trim();
            } else if let Some(rest) = s
                .split_once(") ")
                .filter(|(num, _)| !num.is_empty() && num.chars().all(|c| c.is_ascii_digit()))
                .map(|(_, r)| r)
            {
                s = rest.trim();
            }

            if s.is_empty() {
                continue;
            }

            let (name_raw, role_part) = if let Some((n, r)) = s.split_once(':') {
                (n.trim(), r.trim())
            } else if let Some((n, r)) = s.split_once('：') {
                (n.trim(), r.trim())
            } else if let Some((n, r)) = s.split_once(" - ") {
                (n.trim(), r.trim())
            } else if let Some((n, r)) = s.split_once(" — ") {
                (n.trim(), r.trim())
            } else if let Some(open_idx) = s.find('(') {
                let n = s[..open_idx].trim();
                let inside = s[open_idx + 1..].trim().trim_end_matches(')').trim();
                let maybe_gender = Self::normalize_gender(inside);
                if !maybe_gender.is_empty() {
                    (s.trim(), "")
                } else {
                    (n, inside)
                }
            } else {
                (s.trim(), "")
            };

            // Extract optional gender tag in parentheses/brackets from name_raw: e.g. "엘레나 (여성)" or "카엘 [남성]"
            let mut gender = String::new();
            let mut name_candidate = name_raw.to_string();

            for (open_ch, close_ch) in [('(', ')'), ('[', ']')] {
                if let (Some(o), Some(c)) = (name_candidate.rfind(open_ch), name_candidate.rfind(close_ch)) {
                    if c > o {
                        let inside = name_candidate[o + 1..c].trim();
                        let norm = Self::normalize_gender(inside);
                        if !norm.is_empty() {
                            gender = norm;
                            name_candidate = format!(
                                "{}{}",
                                name_candidate[..o].trim(),
                                name_candidate[c + 1..].trim()
                            )
                            .trim()
                            .to_string();
                            break;
                        }
                    }
                }
            }

            let clean_name = name_candidate
                .trim_matches(|c: char| matches!(c, '*' | '_' | '"' | '\'' | '「' | '」' | '[' | ']'))
                .trim();

            if !clean_name.is_empty() && clean_name.chars().count() <= 32 {
                if !results
                    .iter()
                    .any(|(existing, _, _)| existing.eq_ignore_ascii_case(clean_name))
                {
                    results.push((clean_name.to_string(), gender, role_part.to_string()));
                }
            }
        }
        results
    }

    fn format_characters_text(chars: &[CharacterProfile]) -> String {
        chars
            .iter()
            .filter(|c| !c.is_protagonist && !c.name.trim().is_empty())
            .map(|c| {
                let gender_ko = match c.gender.as_str() {
                    "female" => " (여성)",
                    "male" => " (남성)",
                    "other" => " (기타)",
                    _ => "",
                };
                if c.role_summary.trim().is_empty() {
                    format!("- {}{}", c.name.trim(), gender_ko)
                } else {
                    format!("- {}{}: {}", c.name.trim(), gender_ko, c.role_summary.trim())
                }
            })
            .collect::<Vec<_>>()
            .join("\n")
    }

    fn sync_book_characters_text(&self, book_id: &str) {
        if let Ok(chars) = self.list_characters_raw(book_id) {
            let serialized = Self::format_characters_text(&chars);
            let now = Utc::now().to_rfc3339();
            let _ = self.conn.execute(
                "UPDATE books SET characters = ?1, updated_at = ?2 WHERE id = ?3",
                params![serialized, now, book_id],
            );
        }
    }

    pub fn ensure_protagonist_character(&self, book_id: &str) -> Result<CharacterProfile, String> {
        let existing = self.list_characters_raw(book_id)?;
        if let Some(protag) = existing.into_iter().find(|c| c.is_protagonist) {
            return Ok(protag);
        }
        let book = self.get_book(book_id).ok();
        let player_gender = book.as_ref().map(|b| b.player_gender.clone()).unwrap_or_default();
        let player_name = book
            .as_ref()
            .map(|b| b.player_name.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "나".to_string());
        let player_persona = book
            .as_ref()
            .map(|b| b.player_persona.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "이야기의 주인공 (플레이어)".to_string());
        self.upsert_character_internal(
            UpsertCharacterInput {
                id: None,
                book_id: book_id.to_string(),
                name: player_name,
                gender: Some(player_gender),
                role_summary: Some(player_persona),
                visual_design: Some(String::new()),
                seed: None,
                lock_design: Some(true),
                is_protagonist: Some(true),
                ..Default::default()
            },
            false,
        )
    }

    pub fn sync_characters_from_book_text(
        &self,
        book_id: &str,
        raw_characters: &str,
    ) -> Result<Vec<CharacterProfile>, String> {
        let parsed = Self::parse_character_lines(raw_characters);
        let existing = self.list_characters_raw(book_id)?;
        let mut kept_ids: Vec<String> = existing
            .iter()
            .filter(|c| c.is_protagonist)
            .map(|c| c.id.clone())
            .collect();

        for (name, gender, role_summary) in &parsed {
            if let Some(found) = existing
                .iter()
                .find(|c| !c.is_protagonist && c.name.trim().eq_ignore_ascii_case(name))
            {
                kept_ids.push(found.id.clone());
                if gender != &found.gender || role_summary != &found.role_summary {
                    let now = Utc::now().to_rfc3339();
                    let _ = self.conn.execute(
                        "UPDATE book_characters SET gender = ?1, role_summary = ?2, updated_at = ?3 WHERE id = ?4",
                        params![gender, role_summary, now, found.id],
                    );
                }
            } else {
                if let Ok(created) = self.upsert_character_internal(
                    UpsertCharacterInput {
                        id: None,
                        book_id: book_id.to_string(),
                        name: name.clone(),
                        gender: Some(gender.clone()),
                        role_summary: Some(role_summary.clone()),
                        visual_design: Some(String::new()),
                        seed: None,
                        lock_design: Some(true),
                        is_protagonist: Some(false),
                        ..Default::default()
                    },
                    false,
                ) {
                    kept_ids.push(created.id);
                }
            }
        }

        // Remove NPC characters that were deleted or renamed away in Book settings (never delete protagonist)
        for old in &existing {
            if !old.is_protagonist && !kept_ids.iter().any(|id| id == &old.id) {
                let _ = self.delete_character_internal(&old.id, false);
            }
        }

        self.list_characters_raw(book_id)
    }

    fn list_characters_raw(&self, book_id: &str) -> Result<Vec<CharacterProfile>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT id, book_id, name, gender, role_summary, visual_design, seed, lock_design, is_protagonist, avatar_image_path, voice_name, voice_pitch, COALESCE(voice_sample_id, ''), affinity, relationship_note, created_at, updated_at
                 FROM book_characters
                 WHERE book_id = ?1
                 ORDER BY is_protagonist DESC, created_at ASC",
            )
            .map_err(|e| format!("Failed to prepare list_characters: {e}"))?;

        let rows = stmt
            .query_map([book_id], |row| {
                let lock_int: i64 = row.get(7)?;
                let protag_int: i64 = row.get(8)?;
                Ok(CharacterProfile {
                    id: row.get(0)?,
                    book_id: row.get(1)?,
                    name: row.get(2)?,
                    gender: row.get(3)?,
                    role_summary: row.get(4)?,
                    visual_design: row.get(5)?,
                    seed: row.get(6)?,
                    lock_design: lock_int != 0,
                    is_protagonist: protag_int != 0,
                    avatar_image_path: row.get(9)?,
                    voice_name: row.get::<_, Option<String>>(10)?.unwrap_or_default(),
                    voice_pitch: row.get::<_, Option<f64>>(11)?.unwrap_or(1.0),
                    voice_sample_id: row.get::<_, Option<String>>(12)?.unwrap_or_default(),
                    affinity: row.get::<_, Option<i64>>(13)?.unwrap_or(0),
                    relationship_note: row.get::<_, Option<String>>(14)?.unwrap_or_default(),
                    created_at: row.get(15)?,
                    updated_at: row.get(16)?,
                })
            })
            .map_err(|e| format!("Failed to query characters: {e}"))?;

        let mut list = Vec::new();
        for item in rows {
            list.push(item.map_err(|e| format!("Row read error: {e}"))?);
        }
        Ok(list)
    }

    pub fn list_characters(&self, book_id: &str) -> Result<Vec<CharacterProfile>, String> {
        let _ = self.ensure_protagonist_character(book_id);
        let existing = self.list_characters_raw(book_id)?;
        let has_npcs = existing.iter().any(|c| !c.is_protagonist);
        if !has_npcs {
            if let Ok(book) = self.get_book(book_id) {
                if !book.characters.trim().is_empty() {
                    return self.sync_characters_from_book_text(book_id, &book.characters);
                }
            }
        }
        Ok(existing)
    }

    pub fn get_character(&self, character_id: &str) -> Result<CharacterProfile, String> {
        self.conn
            .query_row(
                "SELECT id, book_id, name, gender, role_summary, visual_design, seed, lock_design, is_protagonist, avatar_image_path, voice_name, voice_pitch, COALESCE(voice_sample_id, ''), affinity, relationship_note, created_at, updated_at
                 FROM book_characters
                 WHERE id = ?1",
                [character_id],
                |row| {
                    let lock_int: i64 = row.get(7)?;
                    let protag_int: i64 = row.get(8)?;
                    Ok(CharacterProfile {
                        id: row.get(0)?,
                        book_id: row.get(1)?,
                        name: row.get(2)?,
                        gender: row.get(3)?,
                        role_summary: row.get(4)?,
                        visual_design: row.get(5)?,
                        seed: row.get(6)?,
                        lock_design: lock_int != 0,
                        is_protagonist: protag_int != 0,
                        avatar_image_path: row.get(9)?,
                        voice_name: row.get::<_, Option<String>>(10)?.unwrap_or_default(),
                        voice_pitch: row.get::<_, Option<f64>>(11)?.unwrap_or(1.0),
                        voice_sample_id: row.get::<_, Option<String>>(12)?.unwrap_or_default(),
                        affinity: row.get::<_, Option<i64>>(13)?.unwrap_or(0),
                        relationship_note: row.get::<_, Option<String>>(14)?.unwrap_or_default(),
                        created_at: row.get(15)?,
                        updated_at: row.get(16)?,
                    })
                },
            )
            .map_err(|e| format!("Character not found: {e}"))
    }

    pub fn upsert_character(&self, input: UpsertCharacterInput) -> Result<CharacterProfile, String> {
        self.upsert_character_internal(input, true)
    }

    fn upsert_character_internal(
        &self,
        input: UpsertCharacterInput,
        sync_book_text: bool,
    ) -> Result<CharacterProfile, String> {
        let clean_name = input.name.trim().to_string();
        if clean_name.is_empty() {
            return Err("등장인물 이름을 입력해 주세요.".to_string());
        }
        let now = Utc::now().to_rfc3339();

        if let Some(existing_id) = input.id.filter(|s| !s.trim().is_empty()) {
            let current = self.get_character(&existing_id)?;
            let gender = match input.gender {
                Some(g) => Self::normalize_gender(&g),
                None => current.gender,
            };
            let role_summary = input
                .role_summary
                .unwrap_or(current.role_summary)
                .trim()
                .to_string();
            let visual_design = input
                .visual_design
                .unwrap_or(current.visual_design)
                .trim()
                .to_string();
            let seed = input
                .seed
                .filter(|&s| s > 0)
                .unwrap_or_else(|| {
                    if current.seed > 0 {
                        current.seed
                    } else {
                        Self::generate_random_seed()
                    }
                });
            let lock_int = if input.lock_design.unwrap_or(current.lock_design) {
                1
            } else {
                0
            };
            let is_protagonist = input.is_protagonist.unwrap_or(current.is_protagonist);
            let protag_int = if is_protagonist { 1 } else { 0 };
            let voice_name = input
                .voice_name
                .unwrap_or(current.voice_name)
                .trim()
                .to_string();
            let voice_pitch = input
                .voice_pitch
                .unwrap_or(current.voice_pitch)
                .clamp(0.6, 1.5);
            let voice_sample_id = input
                .voice_sample_id
                .unwrap_or(current.voice_sample_id)
                .trim()
                .to_string();
            let affinity = input.affinity.unwrap_or(current.affinity).clamp(-100, 100);
            let relationship_note = input
                .relationship_note
                .unwrap_or(current.relationship_note)
                .trim()
                .to_string();

            self.conn
                .execute(
                    "UPDATE book_characters
                     SET name = ?1, gender = ?2, role_summary = ?3, visual_design = ?4, seed = ?5, lock_design = ?6, is_protagonist = ?7, voice_name = ?8, voice_pitch = ?9, voice_sample_id = ?10, affinity = ?11, relationship_note = ?12, updated_at = ?13
                     WHERE id = ?14",
                    params![
                        clean_name,
                        gender,
                        role_summary,
                        visual_design,
                        seed,
                        lock_int,
                        protag_int,
                        voice_name,
                        voice_pitch,
                        voice_sample_id,
                        affinity,
                        relationship_note,
                        now,
                        existing_id
                    ],
                )
                .map_err(|e| format!("Failed to update character: {e}"))?;

            if is_protagonist {
                let saved_player_name = if clean_name == "나" {
                    String::new()
                } else {
                    clean_name.clone()
                };
                let saved_persona = if role_summary == "이야기의 주인공 (플레이어)" {
                    String::new()
                } else {
                    role_summary.clone()
                };
                let _ = self.conn.execute(
                    "UPDATE books SET player_gender = ?1, player_name = ?2, player_persona = ?3, updated_at = ?4 WHERE id = ?5",
                    params![gender, saved_player_name, saved_persona, now, current.book_id],
                );
            } else if sync_book_text {
                self.sync_book_characters_text(&current.book_id);
            }
            return self.get_character(&existing_id);
        }

        let id = Uuid::new_v4().to_string();
        let gender = input
            .gender
            .as_deref()
            .map(Self::normalize_gender)
            .unwrap_or_default();
        let role_summary = input.role_summary.unwrap_or_default().trim().to_string();
        let visual_design = input.visual_design.unwrap_or_default().trim().to_string();
        let seed = input
            .seed
            .filter(|&s| s > 0)
            .unwrap_or_else(Self::generate_random_seed);
        let lock_int = if input.lock_design.unwrap_or(true) { 1 } else { 0 };
        let is_protagonist = input.is_protagonist.unwrap_or(false);
        let protag_int = if is_protagonist { 1 } else { 0 };
        let voice_name = input.voice_name.unwrap_or_default().trim().to_string();
        let voice_pitch = input.voice_pitch.unwrap_or(1.0).clamp(0.6, 1.5);
        let voice_sample_id = input.voice_sample_id.unwrap_or_default().trim().to_string();
        let affinity = input.affinity.unwrap_or(0).clamp(-100, 100);
        let relationship_note = input
            .relationship_note
            .unwrap_or_default()
            .trim()
            .to_string();

        self.conn
            .execute(
                "INSERT INTO book_characters (
                    id, book_id, name, gender, role_summary, visual_design, seed, lock_design, is_protagonist, avatar_image_path, voice_name, voice_pitch, voice_sample_id, affinity, relationship_note, created_at, updated_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, NULL, ?10, ?11, ?12, ?13, ?14, ?15, ?16)",
                params![
                    id,
                    input.book_id,
                    clean_name,
                    gender,
                    role_summary,
                    visual_design,
                    seed,
                    lock_int,
                    protag_int,
                    voice_name,
                    voice_pitch,
                    voice_sample_id,
                    affinity,
                    relationship_note,
                    now,
                    now
                ],
            )
            .map_err(|e| format!("Failed to insert character: {e}"))?;

        if !is_protagonist && sync_book_text {
            self.sync_book_characters_text(&input.book_id);
        }
        self.get_character(&id)
    }

    pub fn set_character_avatar(
        &self,
        character_id: &str,
        avatar_path: &str,
        visual_design: Option<&str>,
        seed: Option<i64>,
    ) -> Result<CharacterProfile, String> {
        let current = self.get_character(character_id)?;
        let old_path = current.avatar_image_path.clone();
        let next_design = visual_design
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or(current.visual_design);
        let next_seed = seed.filter(|&s| s > 0).unwrap_or(current.seed);
        let now = Utc::now().to_rfc3339();

        self.conn
            .execute(
                "UPDATE book_characters
                 SET avatar_image_path = ?1, visual_design = ?2, seed = ?3, updated_at = ?4
                 WHERE id = ?5",
                params![avatar_path, next_design, next_seed, now, character_id],
            )
            .map_err(|e| format!("Failed to update character avatar: {e}"))?;

        if let Some(old) = old_path {
            if old != avatar_path {
                let p = Path::new(&old);
                if p.exists() {
                    let _ = fs::remove_file(p);
                }
            }
        }

        self.get_character(character_id)
    }

    pub fn delete_character(&self, character_id: &str) -> Result<(), String> {
        self.delete_character_internal(character_id, true)
    }

    pub fn adjust_character_affinity(
        &self,
        character_id: &str,
        delta: i64,
        relationship_note: Option<&str>,
    ) -> Result<CharacterProfile, String> {
        let current = self.get_character(character_id)?;
        let next_affinity = (current.affinity + delta).clamp(-100, 100);
        let next_note = relationship_note
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or(current.relationship_note);
        let now = Utc::now().to_rfc3339();
        self.conn
            .execute(
                "UPDATE book_characters SET affinity = ?1, relationship_note = ?2, updated_at = ?3 WHERE id = ?4",
                params![next_affinity, next_note, now, character_id],
            )
            .map_err(|e| format!("호감도 업데이트에 실패했어요: {e}"))?;
        self.get_character(character_id)
    }

    pub fn list_lorebook_entries(&self, book_id: &str) -> Result<Vec<LorebookEntry>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT id, book_id, title, keywords, content, always_active, enabled, priority, created_at, updated_at
                 FROM lorebook_entries
                 WHERE book_id = ?1
                 ORDER BY always_active DESC, priority DESC, created_at ASC",
            )
            .map_err(|e| format!("Failed to prepare list_lorebook_entries: {e}"))?;

        let rows = stmt
            .query_map([book_id], |row| {
                let always_int: i64 = row.get(5)?;
                let enabled_int: i64 = row.get(6)?;
                Ok(LorebookEntry {
                    id: row.get(0)?,
                    book_id: row.get(1)?,
                    title: row.get(2)?,
                    keywords: row.get(3)?,
                    content: row.get(4)?,
                    always_active: always_int != 0,
                    enabled: enabled_int != 0,
                    priority: row.get(7)?,
                    created_at: row.get(8)?,
                    updated_at: row.get(9)?,
                })
            })
            .map_err(|e| format!("Failed to query lorebook_entries: {e}"))?;

        let mut list = Vec::new();
        for r in rows {
            list.push(r.map_err(|e| e.to_string())?);
        }
        Ok(list)
    }

    pub fn get_lorebook_entry(&self, entry_id: &str) -> Result<LorebookEntry, String> {
        self.conn
            .query_row(
                "SELECT id, book_id, title, keywords, content, always_active, enabled, priority, created_at, updated_at
                 FROM lorebook_entries
                 WHERE id = ?1",
                [entry_id],
                |row| {
                    let always_int: i64 = row.get(5)?;
                    let enabled_int: i64 = row.get(6)?;
                    Ok(LorebookEntry {
                        id: row.get(0)?,
                        book_id: row.get(1)?,
                        title: row.get(2)?,
                        keywords: row.get(3)?,
                        content: row.get(4)?,
                        always_active: always_int != 0,
                        enabled: enabled_int != 0,
                        priority: row.get(7)?,
                        created_at: row.get(8)?,
                        updated_at: row.get(9)?,
                    })
                },
            )
            .map_err(|e| format!("로어북 항목을 찾지 못했어요: {e}"))
    }

    pub fn upsert_lorebook_entry(
        &self,
        input: UpsertLorebookEntryInput,
    ) -> Result<LorebookEntry, String> {
        let title = input.title.trim().to_string();
        if title.is_empty() {
            return Err("로어북 항목 제목을 입력해 주세요.".to_string());
        }
        let content = input.content.trim().to_string();
        if content.is_empty() {
            return Err("로어북 설정 내용을 입력해 주세요.".to_string());
        }
        let now = Utc::now().to_rfc3339();
        if let Some(existing_id) = input.id.filter(|s| !s.trim().is_empty()) {
            let current = self.get_lorebook_entry(&existing_id)?;
            let keywords = input.keywords.unwrap_or(current.keywords).trim().to_string();
            let always_int = if input.always_active.unwrap_or(current.always_active) {
                1
            } else {
                0
            };
            let enabled_int = if input.enabled.unwrap_or(current.enabled) {
                1
            } else {
                0
            };
            let priority = input.priority.unwrap_or(current.priority);
            self.conn
                .execute(
                    "UPDATE lorebook_entries
                     SET title = ?1, keywords = ?2, content = ?3, always_active = ?4, enabled = ?5, priority = ?6, updated_at = ?7
                     WHERE id = ?8",
                    params![title, keywords, content, always_int, enabled_int, priority, now, existing_id],
                )
                .map_err(|e| format!("로어북 수정에 실패했어요: {e}"))?;
            return self.get_lorebook_entry(&existing_id);
        }

        let id = Uuid::new_v4().to_string();
        let keywords = input.keywords.unwrap_or_default().trim().to_string();
        let always_int = if input.always_active.unwrap_or(false) { 1 } else { 0 };
        let enabled_int = if input.enabled.unwrap_or(true) { 1 } else { 0 };
        let priority = input.priority.unwrap_or(0);
        self.conn
            .execute(
                "INSERT INTO lorebook_entries (
                    id, book_id, title, keywords, content, always_active, enabled, priority, created_at, updated_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                params![id, input.book_id, title, keywords, content, always_int, enabled_int, priority, now, now],
            )
            .map_err(|e| format!("로어북 추가에 실패했어요: {e}"))?;
        self.get_lorebook_entry(&id)
    }

    pub fn delete_lorebook_entry(&self, entry_id: &str) -> Result<(), String> {
        self.conn
            .execute("DELETE FROM lorebook_entries WHERE id = ?1", [entry_id])
            .map_err(|e| format!("로어북 삭제에 실패했어요: {e}"))?;
        Ok(())
    }

    pub fn upsert_gdrive_uploaded_file(
        &self,
        file_path: &str,
        drive_file_id: &str,
        drive_file_name: &str,
        folder_id: &str,
        uploaded_at: &str,
    ) -> Result<(), String> {
        self.conn
            .execute(
                "INSERT INTO gdrive_uploaded_files (file_path, drive_file_id, drive_file_name, folder_id, uploaded_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(file_path) DO UPDATE SET
                   drive_file_id = excluded.drive_file_id,
                   drive_file_name = excluded.drive_file_name,
                   folder_id = excluded.folder_id,
                   uploaded_at = excluded.uploaded_at",
                params![file_path, drive_file_id, drive_file_name, folder_id, uploaded_at],
            )
            .map_err(|e| format!("Drive 업로드 기록 저장 실패: {e}"))?;
        Ok(())
    }

    pub fn upsert_gdrive_uploaded_files_batch(
        &self,
        rows: &[(String, String, String)],
        folder_id: &str,
        uploaded_at: &str,
    ) -> Result<(), String> {
        if rows.is_empty() {
            return Ok(());
        }
        self.conn
            .execute_batch("BEGIN IMMEDIATE;")
            .map_err(|e| format!("Drive 업로드 트랜잭션 시작 실패: {e}"))?;
        let res = (|| -> Result<(), String> {
            let mut stmt = self
                .conn
                .prepare_cached(
                    "INSERT INTO gdrive_uploaded_files (file_path, drive_file_id, drive_file_name, folder_id, uploaded_at)
                     VALUES (?1, ?2, ?3, ?4, ?5)
                     ON CONFLICT(file_path) DO UPDATE SET
                       drive_file_id = excluded.drive_file_id,
                       drive_file_name = excluded.drive_file_name,
                       folder_id = excluded.folder_id,
                       uploaded_at = excluded.uploaded_at",
                )
                .map_err(|e| format!("Drive 업로드 기록 준비 실패: {e}"))?;
            for (lp, did, rname) in rows {
                stmt.execute(params![lp, did, rname, folder_id, uploaded_at])
                    .map_err(|e| format!("Drive 업로드 기록 저장 실패: {e}"))?;
            }
            Ok(())
        })();
        match res {
            Ok(()) => {
                self.conn
                    .execute_batch("COMMIT;")
                    .map_err(|e| format!("Drive 업로드 트랜잭션 커밋 실패: {e}"))?;
                Ok(())
            }
            Err(err) => {
                let _ = self.conn.execute_batch("ROLLBACK;");
                Err(err)
            }
        }
    }

    pub fn delete_gdrive_uploaded_record(&self, file_path: &str) -> Result<(), String> {
        self.conn
            .execute(
                "DELETE FROM gdrive_uploaded_files WHERE file_path = ?1",
                [file_path],
            )
            .map_err(|e| format!("Drive 업로드 기록 삭제 실패: {e}"))?;
        Ok(())
    }

    pub fn list_gdrive_uploaded_paths(&self) -> Result<Vec<String>, String> {
        let mut stmt = self
            .conn
            .prepare_cached("SELECT file_path FROM gdrive_uploaded_files")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| r.get::<_, String>(0))
            .map_err(|e| e.to_string())?;
        Ok(rows.flatten().collect())
    }

    pub fn get_gdrive_uploaded_file_id(&self, file_path: &str) -> Option<(String, String)> {
        self.conn
            .query_row(
                "SELECT drive_file_id, drive_file_name FROM gdrive_uploaded_files WHERE file_path = ?1",
                [file_path],
                |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
            )
            .ok()
    }

    // -----------------------------------------------------------------------
    // Local AI Voice Samples & Voice Studio Clips
    // -----------------------------------------------------------------------

    pub fn voice_samples_dir(&self) -> Result<PathBuf, String> {
        let dir = self.data_dir.join("voice_samples");
        fs::create_dir_all(&dir).map_err(|e| format!("음성 샘플 폴더 생성 실패: {e}"))?;
        Ok(dir)
    }

    pub fn studio_voices_dir(&self) -> Result<PathBuf, String> {
        let dir = self.data_dir.join("studio_voices");
        fs::create_dir_all(&dir).map_err(|e| format!("음성 스튜디오 폴더 생성 실패: {e}"))?;
        Ok(dir)
    }

    pub fn list_voice_samples(&self) -> Result<Vec<VoiceSample>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT id, name, mode, ref_audio_path, ref_text, speaker, instruct, language, created_at
                 FROM voice_samples
                 ORDER BY created_at DESC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                Ok(VoiceSample {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    mode: r.get(2)?,
                    ref_audio_path: r.get(3)?,
                    ref_text: r.get(4)?,
                    speaker: r.get(5)?,
                    instruct: r.get(6)?,
                    language: r.get(7)?,
                    created_at: r.get(8)?,
                })
            })
            .map_err(|e| e.to_string())?;
        Ok(rows.flatten().collect())
    }

    pub fn get_voice_sample(&self, id: &str) -> Result<VoiceSample, String> {
        self.conn
            .query_row(
                "SELECT id, name, mode, ref_audio_path, ref_text, speaker, instruct, language, created_at
                 FROM voice_samples WHERE id = ?1",
                [id],
                |r| {
                    Ok(VoiceSample {
                        id: r.get(0)?,
                        name: r.get(1)?,
                        mode: r.get(2)?,
                        ref_audio_path: r.get(3)?,
                        ref_text: r.get(4)?,
                        speaker: r.get(5)?,
                        instruct: r.get(6)?,
                        language: r.get(7)?,
                        created_at: r.get(8)?,
                    })
                },
            )
            .map_err(|_| "저장된 목소리 프로필을 찾지 못했어요.".to_string())
    }

    #[allow(clippy::too_many_arguments)]
    pub fn upsert_voice_sample(
        &self,
        id: &str,
        name: &str,
        mode: &str,
        ref_audio_path: &str,
        ref_text: &str,
        speaker: &str,
        instruct: &str,
        language: &str,
    ) -> Result<VoiceSample, String> {
        let now = Utc::now().to_rfc3339();
        self.conn
            .execute(
                "INSERT INTO voice_samples (
                    id, name, mode, ref_audio_path, ref_text, speaker, instruct, language, created_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
                ON CONFLICT(id) DO UPDATE SET
                    name = excluded.name,
                    mode = excluded.mode,
                    ref_audio_path = excluded.ref_audio_path,
                    ref_text = excluded.ref_text,
                    speaker = excluded.speaker,
                    instruct = excluded.instruct,
                    language = excluded.language",
                params![
                    id,
                    name,
                    mode,
                    ref_audio_path,
                    ref_text,
                    speaker,
                    instruct,
                    language,
                    now
                ],
            )
            .map_err(|e| format!("목소리 프로필 저장 실패: {e}"))?;
        self.get_voice_sample(id)
    }

    pub fn delete_voice_sample(&self, id: &str) -> Result<(), String> {
        if let Ok(sample) = self.get_voice_sample(id) {
            if !sample.ref_audio_path.trim().is_empty() {
                let p = Path::new(&sample.ref_audio_path);
                if p.is_file() {
                    let _ = fs::remove_file(p);
                }
            }
        }
        let _ = self.conn.execute(
            "UPDATE book_characters SET voice_sample_id = '' WHERE voice_sample_id = ?1",
            [id],
        );
        self.conn
            .execute("DELETE FROM voice_samples WHERE id = ?1", [id])
            .map_err(|e| format!("목소리 프로필 삭제 실패: {e}"))?;
        Ok(())
    }

    pub fn list_studio_voices(&self) -> Result<Vec<StudioVoice>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT id, file_path, text, mode, model_variant, sample_id, sample_name, speaker, instruct, language, duration_sec, COALESCE(is_favorite, 0), created_at
                 FROM studio_voices
                 ORDER BY created_at DESC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                Ok(StudioVoice {
                    id: r.get(0)?,
                    file_path: r.get(1)?,
                    text: r.get(2)?,
                    mode: r.get(3)?,
                    model_variant: r.get(4)?,
                    sample_id: r.get(5)?,
                    sample_name: r.get(6)?,
                    speaker: r.get(7)?,
                    instruct: r.get(8)?,
                    language: r.get(9)?,
                    duration_sec: r.get(10)?,
                    is_favorite: r.get::<_, i64>(11)? != 0,
                    created_at: r.get(12)?,
                })
            })
            .map_err(|e| e.to_string())?;
        Ok(rows.flatten().collect())
    }

    #[allow(clippy::too_many_arguments)]
    pub fn insert_studio_voice(
        &self,
        id: &str,
        file_path: &str,
        text: &str,
        mode: &str,
        model_variant: &str,
        sample_id: &str,
        sample_name: &str,
        speaker: &str,
        instruct: &str,
        language: &str,
        duration_sec: f64,
    ) -> Result<StudioVoice, String> {
        let now = Utc::now().to_rfc3339();
        self.conn
            .execute(
                "INSERT INTO studio_voices (
                    id, file_path, text, mode, model_variant, sample_id, sample_name, speaker, instruct, language, duration_sec, is_favorite, created_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 0, ?12)",
                params![
                    id,
                    file_path,
                    text,
                    mode,
                    model_variant,
                    sample_id,
                    sample_name,
                    speaker,
                    instruct,
                    language,
                    duration_sec,
                    now
                ],
            )
            .map_err(|e| format!("음성 클립 저장 실패: {e}"))?;
        Ok(StudioVoice {
            id: id.to_string(),
            file_path: file_path.to_string(),
            text: text.to_string(),
            mode: mode.to_string(),
            model_variant: model_variant.to_string(),
            sample_id: sample_id.to_string(),
            sample_name: sample_name.to_string(),
            speaker: speaker.to_string(),
            instruct: instruct.to_string(),
            language: language.to_string(),
            duration_sec,
            is_favorite: false,
            created_at: now,
        })
    }

    pub fn toggle_studio_voice_favorite(&self, id: &str) -> Result<bool, String> {
        let cur: i64 = self
            .conn
            .query_row(
                "SELECT COALESCE(is_favorite, 0) FROM studio_voices WHERE id = ?1",
                [id],
                |r| r.get(0),
            )
            .map_err(|_| "음성 파일을 찾지 못했어요.".to_string())?;
        let next = if cur == 0 { 1 } else { 0 };
        self.conn
            .execute(
                "UPDATE studio_voices SET is_favorite = ?1 WHERE id = ?2",
                params![next, id],
            )
            .map_err(|e| e.to_string())?;
        Ok(next != 0)
    }

    pub fn delete_studio_voice(&self, id: &str) -> Result<(), String> {
        let fp: Option<String> = self
            .conn
            .query_row(
                "SELECT file_path FROM studio_voices WHERE id = ?1",
                [id],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        self.conn
            .execute("DELETE FROM studio_voices WHERE id = ?1", [id])
            .map_err(|e| e.to_string())?;
        if let Some(path) = fp {
            let p = Path::new(&path);
            if p.is_file() {
                let _ = fs::remove_file(p);
            }
        }
        Ok(())
    }

    pub fn delete_all_studio_voices(&self) -> Result<usize, String> {
        let mut stmt = self
            .conn
            .prepare("SELECT file_path FROM studio_voices")
            .map_err(|e| e.to_string())?;
        let paths: Vec<String> = stmt
            .query_map([], |r| r.get(0))
            .map_err(|e| e.to_string())?
            .flatten()
            .collect();
        drop(stmt);
        let count = self
            .conn
            .execute("DELETE FROM studio_voices", [])
            .map_err(|e| e.to_string())?;
        for fp in paths {
            let p = Path::new(&fp);
            if p.is_file() {
                let _ = fs::remove_file(p);
            }
        }
        Ok(count)
    }

    fn delete_character_internal(
        &self,
        character_id: &str,
        sync_book_text: bool,
    ) -> Result<(), String> {
        let info: Option<(String, Option<String>, i64)> = self
            .conn
            .query_row(
                "SELECT book_id, avatar_image_path, is_protagonist FROM book_characters WHERE id = ?1",
                [character_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()
            .map_err(|e| format!("Failed to find character: {e}"))?;

        if let Some((_, _, is_protag)) = &info {
            if *is_protag != 0 {
                return Err("주인공(나) 프로필은 삭제할 수 없어요.".to_string());
            }
        }

        self.conn
            .execute("DELETE FROM book_characters WHERE id = ?1", [character_id])
            .map_err(|e| format!("Failed to delete character: {e}"))?;

        if let Some((book_id, old_path, _)) = info {
            if let Some(fp) = old_path {
                self.remove_image_and_thumb(&fp);
            }
            if sync_book_text {
                self.sync_book_characters_text(&book_id);
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_json_lifecycle_and_backup_masks_keys() {
        let dir = std::env::temp_dir().join(format!("storychat-test-{}", Uuid::new_v4()));
        let db = Database::init(dir.clone()).expect("init db");

        // Fresh install should create settings.json with setup_completed = false
        let initial = db.get_settings().expect("get initial settings");
        assert!(!initial.setup_completed);
        assert!(db.settings_json_path().exists());

        // Save custom folder + secret keys + setupCompleted
        let saved = db
            .save_settings(SaveSettingsInput {
                agy_path: "agy".to_string(),
                default_model: "".to_string(),
                default_effort: "medium".to_string(),
                player_gender: Some("male".to_string()),
                player_name: None,
                player_persona: None,
                saved_personas: None,
                chat_provider: Some("embedded".to_string()),
                llm_base_url: None,
                llm_api_key: Some("secret-llm-key".to_string()),
                llm_model: None,
                llm_temperature: None,
                embedded_chat_model: Some("gemma-3-12b-it-abliterated.q4_k_m.gguf".to_string()),
                embedded_llm_gpu: Some(true),
                gemini_support_enabled: Some(true),
                llm_models_dir: Some("D:\\StoryChatModels".to_string()),
                image_prompt_provider: None,
                image_prompt_base_url: None,
                image_prompt_api_key: Some("secret-img-key".to_string()),
                image_prompt_model: None,
                image_provider: None,
                comfyui_url: None,
                comfyui_checkpoint: None,
                comfyui_lora: None,
                comfyui_lora_strength: None,
                comfyui_width: None,
                comfyui_height: None,
                comfyui_steps: None,
                comfyui_cfg: None,
                comfyui_negative_prompt: None,
                setup_completed: Some(true),
                blur_media: Some(true),
                use_image_background: Some(true),
                performance_preset: Some("balanced".to_string()),
                face_lock_enabled: None,
                face_lock_strength: None,
                minimize_to_tray: None,
                gdrive_sync_enabled: None,
                gdrive_sync_mode: None,
                gdrive_sync_folder: None,
                gdrive_sync_interval_mins: None,
                gdrive_oauth_client_id: None,
                gdrive_oauth_client_secret: None,
                gdrive_oauth_refresh_token: None,
                gdrive_account_email: None,
                gdrive_last_synced_at: None,
                gdrive_remote_folder_id: None,
                gdrive_remote_folder_name: None,
                voice_engine_url: None,
                voice_model_size: None,
            })
            .expect("save settings");

        assert!(saved.setup_completed);
        assert!(saved.blur_media);
        assert!(saved.use_image_background);
        assert_eq!(saved.llm_models_dir, "D:\\StoryChatModels");

        // Backup must strip API keys
        let backup_path = db.export_settings_backup().expect("export backup");
        let backup_raw = fs::read_to_string(&backup_path).expect("read backup");
        assert!(!backup_raw.contains("secret-llm-key"));
        assert!(!backup_raw.contains("secret-img-key"));

        // Re-importing backup preserves existing API keys
        let imported = db.import_settings_json(&backup_raw).expect("import backup");
        assert_eq!(imported.llm_api_key, "secret-llm-key");
        assert_eq!(imported.image_prompt_api_key, "secret-img-key");
        assert_eq!(imported.llm_models_dir, "D:\\StoryChatModels");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn batch_and_all_image_deletes_remove_records_and_files() {
        let dir = std::env::temp_dir().join(format!("storychat_img_del_{}", Uuid::new_v4()));
        let db = Database::init(dir.clone()).expect("init db");

        let book = db
            .create_book(CreateBookInput {
                title: "테스트 책".to_string(),
                subtitle: None,
                genre: "판타지".to_string(),
                concept: "테스트".to_string(),
                characters: None,
                art_style: "".to_string(),
                narrator_tone: None,
                auto_image: Some(true),
                is_adult: Some(false),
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
            })
            .expect("create book");

        let img_dir = db.book_images_dir(&book.id).expect("img dir");
        let p1 = img_dir.join("a.png");
        let p2 = img_dir.join("b.png");
        let p3 = img_dir.join("c.png");
        fs::write(&p1, b"1").unwrap();
        fs::write(&p2, b"2").unwrap();
        fs::write(&p3, b"3").unwrap();

        db.insert_image("img1", &book.id, None, &p1.to_string_lossy(), "c1", "s1", "p1", "", 1)
            .unwrap();
        db.insert_image("img2", &book.id, None, &p2.to_string_lossy(), "c2", "s2", "p2", "", 2)
            .unwrap();
        db.insert_image("img3", &book.id, None, &p3.to_string_lossy(), "c3", "s3", "p3", "", 3)
            .unwrap();

        // Selected delete
        let deleted = db
            .delete_images(&["img1".to_string(), "img2".to_string()])
            .expect("delete selected");
        assert_eq!(deleted, 2);
        assert!(!p1.exists());
        assert!(!p2.exists());
        assert!(p3.exists());
        assert_eq!(db.list_images(&book.id).unwrap().len(), 1);

        // Delete all remaining book images
        let deleted_all = db.delete_all_book_images(&book.id).expect("delete all");
        assert_eq!(deleted_all, 1);
        assert!(!p3.exists());
        assert!(db.list_images(&book.id).unwrap().is_empty());

        // Studio images selected + all delete
        let studio_dir = db.studio_images_dir().unwrap();
        let s1 = studio_dir.join("s1.png");
        let s2 = studio_dir.join("s2.png");
        fs::write(&s1, b"1").unwrap();
        fs::write(&s2, b"2").unwrap();
        db.insert_studio_image("st1", &s1.to_string_lossy(), "p1", "", "comfyui", "", 768, 1024)
            .unwrap();
        db.insert_studio_image("st2", &s2.to_string_lossy(), "p2", "", "comfyui", "", 768, 1024)
            .unwrap();

        assert_eq!(db.delete_studio_images(&["st1".to_string()]).unwrap(), 1);
        assert!(!s1.exists());
        assert!(s2.exists());
        assert_eq!(db.delete_all_studio_images().unwrap(), 1);
        assert!(!s2.exists());
        assert!(db.list_studio_images().unwrap().is_empty());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn message_edit_rewind_and_image_favorites_work() {
        let dir = std::env::temp_dir().join(format!("storychat_edit_rewind_{}", Uuid::new_v4()));
        let db = Database::init(dir.clone()).expect("init db");

        let book = db
            .create_book(CreateBookInput {
                title: "분기 테스트".to_string(),
                subtitle: None,
                genre: "판타지".to_string(),
                concept: "테스트".to_string(),
                characters: None,
                art_style: "".to_string(),
                narrator_tone: None,
                auto_image: Some(true),
                is_adult: Some(true),
                adult_intensity: Some("explicit".to_string()),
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
            })
            .expect("create book");

        let m1 = db
            .insert_message(&book.id, "assistant", "첫 장면", None, None, None, &[], 1, None)
            .unwrap();
        let m2 = db
            .insert_message(&book.id, "user", "안녕", None, None, None, &[], 2, None)
            .unwrap();
        let _m3 = db
            .insert_message(&book.id, "assistant", "둘째 장면", None, None, None, &[], 3, None)
            .unwrap();

        let edited = db.update_message_content(&m2.id, "반가워요").unwrap();
        assert_eq!(edited.content, "반가워요");

        let rewound = db.rewind_chat_to_message(&book.id, &m1.id).unwrap();
        assert_eq!(rewound.len(), 1);
        assert_eq!(rewound[0].id, m1.id);

        let img_dir = db.book_images_dir(&book.id).unwrap();
        let p = img_dir.join("fav.png");
        fs::write(&p, b"png").unwrap();
        db.insert_image("fav1", &book.id, None, &p.to_string_lossy(), "c", "s", "p", "", 1)
            .unwrap();
        assert!(db.toggle_image_favorite("fav1").unwrap());
        assert!(db.get_image("fav1").unwrap().is_favorite);
        assert!(!db.toggle_image_favorite("fav1").unwrap());
        assert!(!db.get_image("fav1").unwrap().is_favorite);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn storage_hygiene_cleans_junk_and_keeps_live_data() {
        let dir = std::env::temp_dir().join(format!("storychat_hygiene_{}", Uuid::new_v4()));
        let db = Database::init(dir.clone()).unwrap();

        // Live studio image + its valid thumbnail
        let studio_file = db.studio_images_dir().unwrap().join("live.png");
        fs::write(&studio_file, b"live-img").unwrap();
        let studio_path = studio_file.to_string_lossy().to_string();
        db.insert_studio_image("s1", &studio_path, "p", "", "comfyui", "m", 768, 1024)
            .unwrap();
        let thumbs_dir = dir.join("thumbs");
        fs::create_dir_all(&thumbs_dir).unwrap();
        let live_thumb = thumbs_dir.join(Database::compute_thumb_filename(&studio_path).unwrap());
        let orphan_thumb = thumbs_dir.join("deadbeef00000000.jpg");
        let tmp_thumb = thumbs_dir.join("deadbeef00000001.tmp.jpg");
        fs::write(&live_thumb, b"t").unwrap();
        fs::write(&orphan_thumb, b"o").unwrap();
        fs::write(&tmp_thumb, b"tmp").unwrap();

        // Old update installer
        let updates_dir = dir.join("updates");
        fs::create_dir_all(&updates_dir).unwrap();
        let old_exe = updates_dir.join("StoryChat_0.7.0_x64-setup.exe");
        fs::write(&old_exe, b"exe").unwrap();

        // Backups: 1 gdrive_stage + 3 pre_restore + 1 user backup
        let backups_dir = dir.join("backups");
        fs::create_dir_all(&backups_dir).unwrap();
        let stage_zip = backups_dir.join("gdrive_stage_123.zip");
        let user_zip = backups_dir.join("StoryChat_Backup_2026.zip");
        fs::write(&stage_zip, b"s").unwrap();
        fs::write(&user_zip, b"u").unwrap();
        for name in ["pre_restore_1.zip", "pre_restore_2.zip", "pre_restore_3.zip"] {
            fs::write(backups_dir.join(name), b"p").unwrap();
            std::thread::sleep(std::time::Duration::from_millis(15));
        }

        // Orphan book dir
        let orphan_book = dir.join("books").join("deleted-book-id");
        fs::create_dir_all(&orphan_book).unwrap();

        let cleaned = db.run_storage_hygiene();
        assert!(cleaned >= 5);
        assert!(!old_exe.exists());
        assert!(!orphan_thumb.exists());
        assert!(!tmp_thumb.exists());
        assert!(live_thumb.exists());
        assert!(!stage_zip.exists());
        assert!(user_zip.exists());
        assert!(!orphan_book.exists());

        let remaining_pre = fs::read_dir(&backups_dir)
            .unwrap()
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().starts_with("pre_restore_"))
            .count();
        assert_eq!(remaining_pre, 2);

        let _ = fs::remove_dir_all(&dir);
    }
}
