use crate::models::{
    AppSettings, Book, CreateBookInput, LibraryImage, Message, SaveSettingsInput, UpdateBookInput,
    Work,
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
            PRAGMA foreign_keys = ON;

            CREATE TABLE IF NOT EXISTS books (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                subtitle TEXT NOT NULL DEFAULT '',
                genre TEXT NOT NULL DEFAULT '판타지',
                concept TEXT NOT NULL DEFAULT '',
                characters TEXT NOT NULL DEFAULT '',
                art_style TEXT NOT NULL DEFAULT '수채화 일러스트, 따뜻한 조명, 감성적인 화풍',
                narrator_tone TEXT NOT NULL DEFAULT '몰입감 있고 서정적인 인터랙티브 스토리텔링',
                auto_image INTEGER NOT NULL DEFAULT 1,
                is_adult INTEGER NOT NULL DEFAULT 0,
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
            ",
        )
        .map_err(|e| format!("Failed to initialize SQLite schema: {e}"))?;

        // Lightweight migration for existing databases created before is_adult was added
        let _ = conn.execute(
            "ALTER TABLE books ADD COLUMN is_adult INTEGER NOT NULL DEFAULT 0",
            [],
        );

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

    pub fn get_settings(&self) -> Result<AppSettings, String> {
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

        Ok(AppSettings {
            agy_path: get_val("agy_path", "agy"),
            default_model: get_val("default_model", ""),
            default_effort: get_val("default_effort", "medium"),
            data_dir: self.data_dir.to_string_lossy().to_string(),
            image_provider: get_val("image_provider", "agy"),
            comfyui_url: get_val("comfyui_url", "http://127.0.0.1:8188"),
            comfyui_checkpoint: get_val("comfyui_checkpoint", ""),
            comfyui_width: get_val("comfyui_width", "768").parse().unwrap_or(768),
            comfyui_height: get_val("comfyui_height", "1024").parse().unwrap_or(1024),
            comfyui_steps: get_val("comfyui_steps", "24").parse().unwrap_or(24),
            comfyui_cfg: get_val("comfyui_cfg", "6.5").parse().unwrap_or(6.5),
            comfyui_negative_prompt: get_val(
                "comfyui_negative_prompt",
                "lowres, bad anatomy, bad hands, text, watermark, signature, blurry, worst quality, low quality",
            ),
        })
    }

    pub fn save_settings(&self, input: SaveSettingsInput) -> Result<AppSettings, String> {
        let current = self.get_settings()?;
        let pairs: Vec<(&str, String)> = vec![
            ("agy_path", input.agy_path.trim().to_string()),
            ("default_model", input.default_model.trim().to_string()),
            ("default_effort", input.default_effort.trim().to_string()),
            (
                "image_provider",
                input
                    .image_provider
                    .unwrap_or(current.image_provider)
                    .trim()
                    .to_string(),
            ),
            (
                "comfyui_url",
                input
                    .comfyui_url
                    .unwrap_or(current.comfyui_url)
                    .trim()
                    .to_string(),
            ),
            (
                "comfyui_checkpoint",
                input
                    .comfyui_checkpoint
                    .unwrap_or(current.comfyui_checkpoint)
                    .trim()
                    .to_string(),
            ),
            (
                "comfyui_width",
                input.comfyui_width.unwrap_or(current.comfyui_width).to_string(),
            ),
            (
                "comfyui_height",
                input
                    .comfyui_height
                    .unwrap_or(current.comfyui_height)
                    .to_string(),
            ),
            (
                "comfyui_steps",
                input.comfyui_steps.unwrap_or(current.comfyui_steps).to_string(),
            ),
            (
                "comfyui_cfg",
                format!("{:.1}", input.comfyui_cfg.unwrap_or(current.comfyui_cfg)),
            ),
            (
                "comfyui_negative_prompt",
                input
                    .comfyui_negative_prompt
                    .unwrap_or(current.comfyui_negative_prompt)
                    .trim()
                    .to_string(),
            ),
        ];

        for (k, v) in pairs {
            self.conn
                .execute(
                    "INSERT INTO settings (key, value) VALUES (?1, ?2)
                     ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                    params![k, v],
                )
                .map_err(|e| format!("Failed to save setting {k}: {e}"))?;
        }
        self.get_settings()
    }

    pub fn list_books(&self) -> Result<Vec<Book>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "
                SELECT
                    b.id, b.title, b.subtitle, b.genre, b.concept, b.characters,
                    b.art_style, b.narrator_tone, b.auto_image, b.is_adult, b.agy_conversation_id,
                    b.agy_model, b.cover_image_id,
                    (SELECT file_path FROM images WHERE id = b.cover_image_id) AS cover_image_path,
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
                    agy_conversation_id: row.get(10)?,
                    agy_model: row.get(11)?,
                    cover_image_id: row.get(12)?,
                    cover_image_path: row.get(13)?,
                    message_count: row.get(14)?,
                    image_count: row.get(15)?,
                    work_count: row.get(16)?,
                    created_at: row.get(17)?,
                    updated_at: row.get(18)?,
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
                    b.art_style, b.narrator_tone, b.auto_image, b.is_adult, b.agy_conversation_id,
                    b.agy_model, b.cover_image_id,
                    (SELECT file_path FROM images WHERE id = b.cover_image_id) AS cover_image_path,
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
                        agy_conversation_id: row.get(10)?,
                        agy_model: row.get(11)?,
                        cover_image_id: row.get(12)?,
                        cover_image_path: row.get(13)?,
                        message_count: row.get(14)?,
                        image_count: row.get(15)?,
                        work_count: row.get(16)?,
                        created_at: row.get(17)?,
                        updated_at: row.get(18)?,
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

        self.conn
            .execute(
                "INSERT INTO books (
                    id, title, subtitle, genre, concept, characters,
                    art_style, narrator_tone, auto_image, is_adult, agy_model, created_at, updated_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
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
                    input.agy_model.filter(|m| !m.trim().is_empty()),
                    now,
                    now
                ],
            )
            .map_err(|e| format!("Failed to create book: {e}"))?;

        let _ = self.book_images_dir(&id)?;
        let _ = self.book_exports_dir(&id)?;

        self.get_book(&id)
    }

    pub fn update_book(&self, input: UpdateBookInput) -> Result<Book, String> {
        let current = self.get_book(&input.id)?;
        let now = Utc::now().to_rfc3339();

        let title = input.title.unwrap_or(current.title);
        let subtitle = input.subtitle.unwrap_or(current.subtitle);
        let genre = input.genre.unwrap_or(current.genre);
        let concept = input.concept.unwrap_or(current.concept);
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
                    art_style = ?6, narrator_tone = ?7, auto_image = ?8, is_adult = ?9, agy_model = ?10,
                    cover_image_id = ?11, updated_at = ?12
                 WHERE id = ?13",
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
                    agy_model,
                    cover_image_id,
                    now,
                    input.id
                ],
            )
            .map_err(|e| format!("Failed to update book: {e}"))?;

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
        self.conn
            .execute("DELETE FROM books WHERE id = ?1", [book_id])
            .map_err(|e| format!("Failed to delete book: {e}"))?;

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
                "SELECT id, book_id, role, content, scene_title, mood, image_prompt, choices_json, turn_index, created_at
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
    ) -> Result<Message, String> {
        let id = Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();
        let choices_json = serde_json::to_string(choices).unwrap_or_else(|_| "[]".to_string());

        self.conn
            .execute(
                "INSERT INTO messages (
                    id, book_id, role, content, scene_title, mood, image_prompt, choices_json, turn_index, created_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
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
                    now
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
            choices: choices.to_vec(),
            turn_index,
            created_at: now,
        })
    }

    pub fn reset_book_chat(&self, book_id: &str) -> Result<(), String> {
        self.conn
            .execute("DELETE FROM messages WHERE book_id = ?1", [book_id])
            .map_err(|e| format!("Failed to clear messages: {e}"))?;
        self.set_book_conversation_id(book_id, None)?;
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
                "SELECT id, book_id, role, content, scene_title, mood, image_prompt, choices_json, turn_index, created_at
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
                    })
                },
            )
            .map_err(|e| format!("Failed to fetch updated message: {e}"))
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
                "SELECT id, book_id, message_id, file_path, caption, scene_title, prompt, art_style, turn_index, created_at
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
                    created_at: row.get(9)?,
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
                    id, book_id, message_id, file_path, caption, scene_title, prompt, art_style, turn_index, created_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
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
            created_at: now,
        })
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

            let p = Path::new(&file_path);
            if p.exists() {
                let _ = fs::remove_file(p);
            }
        }
        Ok(())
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
}
