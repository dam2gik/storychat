use crate::agy::{extract_story_meta, strip_partial_meta_for_display, AgyChatOutput};
use crate::models::{
    AppSettings, Book, CharacterProfile, ChatStreamPayload, LibraryImage, LlmStatus, Message,
    StoryIdea, WorkStreamPayload,
};
use regex::Regex;
use serde_json::{json, Value};
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use uuid::Uuid;

fn normalize_base_url(url: &str) -> String {
    let trimmed = url.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        "http://127.0.0.1:11434/v1".to_string()
    } else if !trimmed.starts_with("http://") && !trimmed.starts_with("https://") {
        format!("http://{trimmed}")
    } else {
        trimmed.to_string()
    }
}

fn apply_auth(req: reqwest::RequestBuilder, api_key: &str) -> reqwest::RequestBuilder {
    let key = api_key.trim();
    if !key.is_empty() {
        req.header("Authorization", format!("Bearer {key}"))
    } else {
        req
    }
}

pub async fn check_llm_status(base_url: &str, api_key: &str) -> LlmStatus {
    let base = normalize_base_url(base_url);
    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(6))
        .build()
    {
        Ok(c) => c,
        Err(_) => {
            return LlmStatus {
                available: false,
                base_url: base,
                message: "연결을 준비하지 못했어요.".to_string(),
                models: Vec::new(),
            };
        }
    };

    let models_url = format!("{base}/models");
    let resp = apply_auth(client.get(&models_url), api_key).send().await;

    match resp {
        Ok(r) if r.status().is_success() => {
            let mut models: Vec<String> = Vec::new();
            if let Ok(val) = r.json::<Value>().await {
                if let Some(arr) = val.get("data").and_then(|v| v.as_array()) {
                    for item in arr {
                        if let Some(id) = item.get("id").and_then(|v| v.as_str()) {
                            models.push(id.to_string());
                        }
                    }
                } else if let Some(arr) = val.get("models").and_then(|v| v.as_array()) {
                    for item in arr {
                        if let Some(name) = item.get("name").and_then(|v| v.as_str()) {
                            models.push(name.to_string());
                        }
                    }
                }
            }
            models.sort();
            let message = if models.is_empty() {
                "연결되었지만 사용 가능한 모델 목록을 찾지 못했어요. 모델 이름을 직접 입력해 주세요."
                    .to_string()
            } else {
                format!("연결 완료 · 사용할 수 있는 모델 {}개를 찾았어요.", models.len())
            };
            LlmStatus {
                available: true,
                base_url: base,
                message,
                models,
            }
        }
        Ok(r) => {
            let code = r.status().as_u16();
            let msg = if code == 401 || code == 403 {
                "인증 키가 올바르지 않아요. API 키를 확인해 주세요.".to_string()
            } else {
                "연결 주소에서 응답을 받지 못했어요.".to_string()
            };
            LlmStatus {
                available: false,
                base_url: base,
                message: msg,
                models: Vec::new(),
            }
        }
        Err(_) => LlmStatus {
            available: false,
            base_url: base,
            message: "로컬 작가 프로그램(Ollama · LM Studio 등)이 켜져 있지 않거나 주소에 연결할 수 없어요."
                .to_string(),
            models: Vec::new(),
        },
    }
}

async fn resolve_model_name(
    settings: &AppSettings,
    book: Option<&Book>,
) -> Result<String, String> {
    if let Some(b) = book {
        if let Some(m) = b
            .chat_model
            .as_deref()
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
        {
            return Ok(m.to_string());
        }
    }
    if !settings.llm_model.trim().is_empty() {
        return Ok(settings.llm_model.trim().to_string());
    }
    let st = check_llm_status(&settings.llm_base_url, &settings.llm_api_key).await;
    st.models.into_iter().next().ok_or_else(|| {
        "사용할 채팅 모델이 선택되지 않았어요. 설정에서 모델을 불러오거나 직접 입력해 주세요."
            .to_string()
    })
}

fn build_story_system_prompt(book: &Book) -> String {
    let rating_guide = if book.is_adult {
        "19+ 성인 작품입니다. 이야기 본문과 image_prompt 모두 동화처럼 순화하지 말고, 성인 문학·다크 판타지·느와르·성인 로맨스에 걸맞은 강렬하고 과감한 감정선과 사실적인 연출을 자유롭게 묘사하세요."
    } else {
        "전체 이용가 작품이므로 품격 있고 몰입감 있게 표현하세요."
    };

    format!(
        r#"당신은 인터랙티브 스토리북 '{title}'의 전속 스토리텔러입니다.
사용자와 대화를 주고받으며 살아있는 이야기를 함께 전개해 나갑니다.

[작품 설정]
- 제목: {title}
- 부제: {subtitle}
- 장르: {genre}
- 핵심 컨셉 및 세계관:
{concept}
- 주요 등장인물:
{characters}
- 일러스트 화풍: {art_style}
- 서술 톤 & 문체: {narrator_tone}
- 연령 등급 지침: {rating_guide}

[작성 형식 규칙]
1. 이야기 본문은 한국어로 몰입감 있고 생생하게 서술하세요.
2. 서술(배경 묘사, 행동, 분위기)은 일반 문단으로 작성하고, 캐릭터가 소리 내어 말하는 대사는 반드시 단독 줄에 `캐릭터이름: "대사 내용"` 형식으로 작성하세요.
3. 응답의 맨 마지막 줄에는 반드시 아래 형식의 숨김 메타데이터 블록 1개를 줄바꿈 없이 한 줄 JSON으로 덧붙이세요:
<!--STORYCHAT_META {{"scene_title":"현재 장면의 짧은 한국어 제목","mood":"장면 분위기 1~2단어","should_generate_image":true,"image_prompt":"Detailed English visual illustration prompt depicting this exact scene, characters, lighting, composition, matching the book art style, no text or watermarks","choices":["다음 행동 1","다음 행동 2","다음 행동 3"]}} -->
- should_generate_image는 매 장면마다 이미지가 누락되지 않도록 항상 true로 설정하세요.
- image_prompt는 현재 장면의 인물 표정·구도·배경·조명·색감을 묘사하는 풍부한 영어 프롬프트로 작성하세요. 장면마다 색감이 단조롭게 붉거나 어둡게 고정되지 않도록 실제 시간대와 배경 분위기에 맞춰 다채롭게 표현하세요.
- choices는 서로 다른 분위기의 흥미로운 다음 행동 3개를 간결하게 제안하세요."#,
        title = book.title,
        subtitle = if book.subtitle.is_empty() { "없음" } else { &book.subtitle },
        genre = book.genre,
        concept = book.concept,
        characters = if book.characters.is_empty() {
            "이야기 전개에 맞춰 자연스럽게 등장"
        } else {
            &book.characters
        },
        art_style = book.art_style,
        narrator_tone = book.narrator_tone,
        rating_guide = rating_guide
    )
}

async fn stream_chat_completions<F>(
    settings: &AppSettings,
    model: &str,
    messages: Vec<Value>,
    temperature: f64,
    mut on_delta: F,
) -> Result<String, String>
where
    F: FnMut(&str, &str),
{
    let base = normalize_base_url(&settings.llm_base_url);
    let url = format!("{base}/chat/completions");

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(300))
        .build()
        .map_err(|_| "연결 준비 중 문제가 생겼어요.".to_string())?;

    let body = json!({
        "model": model,
        "messages": messages,
        "temperature": temperature.clamp(0.0, 2.0),
        "stream": true
    });

    let mut resp = apply_auth(client.post(&url).json(&body), &settings.llm_api_key)
        .send()
        .await
        .map_err(|_| {
            "연결된 채팅 모델에 닿지 못했어요. 로컬 프로그램이 켜져 있는지 설정에서 확인해 주세요."
                .to_string()
        })?;

    if !resp.status().is_success() {
        let code = resp.status().as_u16();
        let err_body = resp.text().await.unwrap_or_default();
        return Err(format!(
            "채팅 모델 응답에 문제가 생겼어요 (코드 {code}). 설정에서 모델 이름과 연결을 확인해 주세요. {}",
            err_body.chars().take(180).collect::<String>()
        ));
    }

    let mut buffer = String::new();
    let mut accumulated = String::new();

    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|_| "이야기를 받아오는 중 연결이 끊어졌어요.".to_string())?
    {
        let piece = String::from_utf8_lossy(&chunk);
        buffer.push_str(&piece);

        while let Some(nl_pos) = buffer.find('\n') {
            let line = buffer[..nl_pos].trim().to_string();
            buffer.drain(..=nl_pos);

            if line.is_empty() || !line.starts_with("data:") {
                continue;
            }
            let payload = line.trim_start_matches("data:").trim();
            if payload == "[DONE]" {
                continue;
            }
            if let Ok(val) = serde_json::from_str::<Value>(payload) {
                if let Some(delta) = val
                    .pointer("/choices/0/delta/content")
                    .and_then(|v| v.as_str())
                {
                    if !delta.is_empty() {
                        accumulated.push_str(delta);
                        on_delta(delta, &accumulated);
                    }
                }
            }
        }
    }

    // Handle non-streaming JSON fallback if a server ignored stream:true
    if accumulated.is_empty() && !buffer.trim().is_empty() {
        if let Ok(val) = serde_json::from_str::<Value>(buffer.trim()) {
            if let Some(content) = val
                .pointer("/choices/0/message/content")
                .and_then(|v| v.as_str())
            {
                accumulated = content.to_string();
                on_delta(&accumulated, &accumulated);
            }
        }
    }

    if accumulated.trim().is_empty() {
        return Err("채팅 모델에서 빈 응답이 돌아왔어요. 다시 시도해 주세요.".to_string());
    }

    Ok(accumulated)
}

async fn run_oneshot_completion(
    settings: &AppSettings,
    book: Option<&Book>,
    prompt: &str,
    temperature: f64,
) -> Result<String, String> {
    let model = resolve_model_name(settings, book).await?;
    let base = normalize_base_url(&settings.llm_base_url);
    let url = format!("{base}/chat/completions");

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|_| "연결 준비 중 문제가 생겼어요.".to_string())?;

    let body = json!({
        "model": model,
        "messages": [
            { "role": "user", "content": prompt }
        ],
        "temperature": temperature.clamp(0.0, 2.0),
        "stream": false
    });

    let resp = apply_auth(client.post(&url).json(&body), &settings.llm_api_key)
        .send()
        .await
        .map_err(|_| "연결된 채팅 모델에 닿지 못했어요. 설정을 확인해 주세요.".to_string())?;

    if !resp.status().is_success() {
        return Err("채팅 모델에서 응답을 받지 못했어요. 설정을 확인해 주세요.".to_string());
    }

    let val: Value = resp
        .json()
        .await
        .map_err(|_| "채팅 모델 응답을 읽지 못했어요.".to_string())?;

    val.pointer("/choices/0/message/content")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| "채팅 모델 응답이 비어 있어요.".to_string())
}

pub async fn run_story_chat_turn(
    app: &AppHandle,
    settings: &AppSettings,
    book: &Book,
    history: &[Message],
    user_directive: &str,
) -> Result<AgyChatOutput, String> {
    let model = resolve_model_name(settings, Some(book)).await?;

    let mut api_messages: Vec<Value> = vec![json!({
        "role": "system",
        "content": build_story_system_prompt(book)
    })];

    // Keep recent 20 chat turns for cohesive memory without overflowing smaller local contexts
    let start = history.len().saturating_sub(20);
    for msg in &history[start..] {
        if msg.role == "user" || msg.role == "assistant" {
            api_messages.push(json!({
                "role": msg.role,
                "content": msg.content
            }));
        }
    }

    api_messages.push(json!({
        "role": "user",
        "content": user_directive
    }));

    let _ = app.emit(
        "chat-stream",
        ChatStreamPayload {
            book_id: book.id.clone(),
            delta: String::new(),
            full_text: String::new(),
            status: "started".to_string(),
        },
    );

    let book_id = book.id.clone();
    let app_clone = app.clone();
    let raw_text = stream_chat_completions(
        settings,
        &model,
        api_messages,
        settings.llm_temperature,
        move |delta, full| {
            let display_text = strip_partial_meta_for_display(full);
            let _ = app_clone.emit(
                "chat-stream",
                ChatStreamPayload {
                    book_id: book_id.clone(),
                    delta: delta.to_string(),
                    full_text: display_text,
                    status: "streaming".to_string(),
                },
            );
        },
    )
    .await?;

    let (narrative, meta) = extract_story_meta(&raw_text);
    let _ = app.emit(
        "chat-stream",
        ChatStreamPayload {
            book_id: book.id.clone(),
            delta: String::new(),
            full_text: narrative.clone(),
            status: "done".to_string(),
        },
    );

    Ok(AgyChatOutput {
        narrative,
        meta,
        conversation_id: book.agy_conversation_id.clone(),
    })
}

pub async fn generate_fresh_choices(
    settings: &AppSettings,
    book: &Book,
    recent_messages: &[Message],
    previous_choices: &[String],
) -> Result<Vec<String>, String> {
    let mut context = String::new();
    let start = recent_messages.len().saturating_sub(5);
    for m in &recent_messages[start..] {
        let who = if m.role == "user" { "플레이어" } else { "스토리" };
        context.push_str(&format!("[{}]\n{}\n\n", who, m.content));
    }

    let prev_list = if previous_choices.is_empty() {
        "없음".to_string()
    } else {
        previous_choices.join(" / ")
    };

    let rating_hint = if book.is_adult {
        "19+ 성인 작품 분위기에 어울리는 과감하고 긴장감 있는 선택지도 포함 가능합니다."
    } else {
        "작품 장르에 어울리는 흥미로운 선택지를 제안하세요."
    };

    let prompt = format!(
        r#"인터랙티브 스토리 '{title}' ({genre})의 다음 전개 선택지 3개를 새로 추천해 주세요.
{rating_hint}
이전 추천 선택지({prev_list})와는 겹치지 않는 새로운 방향 3개로 작성하세요.

[최근 이야기 흐름]
{context}

규칙:
- 반드시 순수 JSON 문자열 배열만 한 줄로 출력하세요. 다른 설명이나 마크다운 코드블록 금지.
예시: ["선택지 1", "선택지 2", "선택지 3"]"#,
        title = book.title,
        genre = book.genre,
        rating_hint = rating_hint,
        prev_list = prev_list,
        context = context
    );

    let raw = run_oneshot_completion(settings, Some(book), &prompt, 0.9).await?;
    let arr_re = Regex::new(r"(?s)\[.*\]").unwrap();
    let json_candidate = arr_re.find(&raw).map(|m| m.as_str()).unwrap_or(raw.trim());

    let parsed: Vec<String> = serde_json::from_str(json_candidate)
        .map_err(|_| "추천 선택지를 읽지 못했어요. 다시 시도해 주세요.".to_string())?;

    let cleaned: Vec<String> = parsed
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .take(4)
        .collect();

    if cleaned.is_empty() {
        return Err("새로운 추천 선택지를 만들지 못했어요.".to_string());
    }
    Ok(cleaned)
}

pub async fn generate_story_ideas_for_theme(
    settings: &AppSettings,
    theme: &str,
    is_adult: bool,
) -> Result<Vec<StoryIdea>, String> {
    let seed = Uuid::new_v4().to_string();
    let rating_hint = if is_adult {
        "19+ 성인 작품입니다. 강렬한 갈등, 치명적 로맨스, 어두운 욕망·배신·느와르적 긴장감 등 성숙하고 도발적인 설정으로 작성하세요."
    } else {
        "몰입감 넘치고 상상력을 자극하는 신선한 세계관과 매력적인 캐릭터 설정으로 작성하세요."
    };

    let prompt = format!(
        r#"사용자가 선택한 카테고리 「{theme}」 안에서, 서로 분위기와 설정이 완전히 다른 매력적인 인터랙티브 스토리 3편을 랜덤으로 구상해 주세요. (시드: {seed})
{rating_hint}

규칙:
- 반드시 순수 JSON 배열만 출력하세요. 마크다운 코드블록(```)이나 추가 설명 금지.
- 각 객체는 정확히 아래 7개 키를 포함해야 합니다:
  - "title": 매력적인 한국어 책 제목
  - "subtitle": 호기심을 자극하는 한 줄 소개 (한국어)
  - "genre": 세부 장르명 (한국어)
  - "concept": 세계관과 시작 사건 3~4문장 (한국어)
  - "characters": 주요 등장인물 2~3명 ("- 이름: 역할과 매력", 줄바꿈은 \n)
  - "artStyle": 상세한 영어 일러스트 화풍 프롬프트
  - "narratorTone": 어울리는 문체 설명 (한국어)"#,
        theme = theme.trim(),
        seed = seed,
        rating_hint = rating_hint
    );

    let raw = run_oneshot_completion(settings, None, &prompt, 0.95).await?;
    let arr_re = Regex::new(r"(?s)\[.*\]").unwrap();
    let json_candidate = arr_re.find(&raw).map(|m| m.as_str()).unwrap_or(raw.trim());

    let parsed: Vec<StoryIdea> = serde_json::from_str(json_candidate)
        .map_err(|_| "추천 스토리 구성을 읽는 중 문제가 생겼어요. 다시 시도해 주세요.".to_string())?;

    if parsed.is_empty() {
        return Err("추천 스토리를 만들지 못했어요.".to_string());
    }
    Ok(parsed.into_iter().take(3).collect())
}

pub async fn transform_book_via_llm(
    app: &AppHandle,
    settings: &AppSettings,
    book: &Book,
    messages: &[Message],
    images: &[LibraryImage],
    work_title: &str,
    format: &str,
    custom_instruction: &str,
) -> Result<String, String> {
    let model = resolve_model_name(settings, Some(book)).await?;

    let mut transcript = String::new();
    for msg in messages {
        let speaker = if msg.role == "user" {
            "플레이어"
        } else {
            "스토리텔러"
        };
        transcript.push_str(&format!("[{}]\n{}\n\n", speaker, msg.content));
    }

    let mut image_catalog = String::new();
    if images.is_empty() {
        image_catalog.push_str("(저장된 이미지 없음)\n");
    } else {
        for img in images.iter().rev() {
            image_catalog.push_str(&format!(
                "- ID: `{}` | 장면: {} | 설명: {}\n",
                img.id, img.scene_title, img.caption
            ));
        }
    }

    let prompt = format!(
        r#"당신은 뛰어난 편집자이자 작가입니다. 아래 채팅 플레이 기록을 바탕으로 완성된 작품(형식: {format})을 Markdown으로 집필해 주세요.

- 책 제목: {book_title}
- 새 작품 제목: {work_title}
- 장르: {genre} ({rating})
- 세계관: {concept}
- 추가 지침: {custom}

[이미지 목록]
{image_catalog}

규칙:
1. 순수 Markdown 작품 본문만 출력하세요.
2. 위 이미지 목록에 일러스트가 있다면 어울리는 위치에 `![캡션](storychat-img://<ID>)` 문법으로 삽입하세요.
3. 한국어로 완성도 높게 각색하세요.

[원본 채팅 기록]
{transcript}"#,
        format = format,
        book_title = book.title,
        work_title = work_title,
        genre = book.genre,
        rating = if book.is_adult { "19+ 성인 등급" } else { "전체 이용가" },
        concept = book.concept,
        custom = if custom_instruction.trim().is_empty() {
            "없음"
        } else {
            custom_instruction.trim()
        },
        image_catalog = image_catalog,
        transcript = transcript
    );

    let _ = app.emit(
        "work-stream",
        WorkStreamPayload {
            book_id: book.id.clone(),
            delta: String::new(),
            full_text: String::new(),
            status: "started".to_string(),
        },
    );

    let book_id = book.id.clone();
    let app_clone = app.clone();
    let final_md = stream_chat_completions(
        settings,
        &model,
        vec![json!({ "role": "user", "content": prompt })],
        settings.llm_temperature,
        move |delta, full| {
            let _ = app_clone.emit(
                "work-stream",
                WorkStreamPayload {
                    book_id: book_id.clone(),
                    delta: delta.to_string(),
                    full_text: full.to_string(),
                    status: "streaming".to_string(),
                },
            );
        },
    )
    .await?;

    let _ = app.emit(
        "work-stream",
        WorkStreamPayload {
            book_id: book.id.clone(),
            delta: String::new(),
            full_text: final_md.clone(),
            status: "done".to_string(),
        },
    );

    Ok(final_md.trim().to_string())
}

pub async fn generate_character_visual_design_via_llm(
    settings: &AppSettings,
    book: &Book,
    character: &CharacterProfile,
) -> Result<String, String> {
    let model = resolve_model_name(settings, Some(book)).await?;
    let gender_directive = match character.gender.as_str() {
        "female" => "Female (MUST start with \"1girl, woman\" and depict a clearly female character)",
        "male" => "Male (MUST start with \"1boy, man\" and depict a clearly male character)",
        "other" => "Androgynous / non-binary character (depict distinctive androgynous charm)",
        _ => "Infer appropriately from the character name and role",
    };
    let prompt = format!(
        r#"Create ONE compact, permanent English character visual identity tag sheet for consistent AI illustration generation across many scenes.

Book title: {title}
Genre: {genre}
World & concept: {concept}
Art style: {art_style}
Character name: {char_name}
Character gender: {gender_directive}
Character role & personality: {char_role}

Strict rules:
- Output ONLY ONE single line of comma-separated English visual tags (30 to 50 words max).
- Strictly follow the Character gender above (e.g., "1girl, young woman" for female or "1boy, tall man" for male).
- Specify concrete, unforgettable, LOCKED appearance traits: exact hair color/length/hairstyle, exact eye color & gaze, distinctive facial features, build, signature outfit & colors, and 1-2 signature accessories.
- Do NOT include background, location, or camera angle so these identity tags can be reused in ANY scene.
- No markdown, no quotes, no explanation — ONLY the English visual tags."#,
        title = book.title,
        genre = book.genre,
        concept = book.concept,
        art_style = book.art_style,
        char_name = character.name,
        gender_directive = gender_directive,
        char_role = if character.role_summary.trim().is_empty() {
            "주요 등장인물"
        } else {
            character.role_summary.trim()
        }
    );

    let raw = stream_chat_completions(
        settings,
        &model,
        vec![json!({ "role": "user", "content": prompt })],
        0.5,
        |_, _| {},
    )
    .await?;

    let cleaned = raw
        .lines()
        .map(|l| l.trim())
        .filter(|l| !l.is_empty() && !l.starts_with("```"))
        .collect::<Vec<_>>()
        .join(", ")
        .trim_matches(|c: char| matches!(c, '"' | '\'' | '`'))
        .trim()
        .to_string();

    if cleaned.is_empty() {
        return Err("캐릭터 외형 디자인을 정리하지 못했어요.".to_string());
    }
    Ok(cleaned)
}
