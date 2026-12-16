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
    let player_gender_guide = match book.player_gender.trim() {
        "male" => "남성 (플레이어는 반드시 남성 주인공입니다. 로맨스·유혹 구도는 매력적인 여성 캐릭터들 중심으로 전개하고, 주인공을 여성으로 가정하거나 남성을 유혹하는 구도로 쓰지 마세요.)",
        "female" => "여성 (플레이어는 반드시 여성 주인공입니다. 여성 주인공 시점에 맞춰 자연스럽게 전개하세요.)",
        "other" => "기타/중성",
        _ => "지정 없음",
    };

    let memory_section = if book.story_memory.trim().is_empty() {
        String::new()
    } else {
        format!(
            "\n\n[누적 줄거리 & 인물 관계 기억 노트 — 앞선 사건·약속·감정 변화를 반드시 일관되게 기억하고 이어서 전개하세요]\n{}",
            book.story_memory.trim()
        )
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
- 주인공(플레이어) 성별: {player_gender_guide}
- 일러스트 화풍: {art_style}
- 서술 톤 & 문체: {narrator_tone}
- 연령 등급 지침: {rating_guide}{memory_section}

[플레이어('나') 중심 시점 규칙 — 절대 준수]
1. 이 이야기의 유일한 주인공은 채팅을 입력하는 플레이어 본인('나'/'당신')입니다.
2. [주요 등장인물] 목록의 인물들은 모두 플레이어('나')와 직접 대화하고 상호작용하는 상대역/조연입니다.
3. 등장인물들끼리만 대화하며 플레이어를 소외시키지 마세요. 매 장면마다 등장인물은 플레이어를 바라보고 플레이어의 직전 행동·대사에 직접 반응해야 합니다.
4. 플레이어를 대신할 별도의 제3자 주인공 캐릭터를 만들거나 턴마다 설정에 없는 인물로 교체하지 마세요.
5. 플레이어의 대사(`나: "..."`)를 AI가 임의로 지어내어 대신 말하지 마세요.

[작성 형식 규칙]
1. 이야기 본문은 100% 자연스러운 한국어로만 몰입감 있고 생생하게 서술하세요. 영어 단어나 한자, `<think>` 같은 추론 태그를 절대 섞지 마세요.
2. 서술(배경 묘사, 행동, 분위기)은 일반 문단으로 작성하고, 캐릭터가 소리 내어 말하는 대사는 반드시 단독 줄에 `캐릭터이름: "대사 내용"` 형식으로 작성하세요.
3. 응답의 맨 마지막 줄에는 반드시 아래 형식의 숨김 메타데이터 블록 1개를 줄바꿈 없이 한 줄 JSON으로 덧붙이세요:
<!--STORYCHAT_META {{"scene_title":"현재 장면의 짧은 한국어 제목","mood":"장면 분위기 1~2단어","should_generate_image":true,"image_prompt":"Detailed English visual illustration prompt depicting this exact scene, characters, lighting, composition, matching the book art style, no text or watermarks","choices":["다음 행동 1","다음 행동 2","다음 행동 3"]}} -->
- should_generate_image는 매 장면마다 이미지가 누락되지 않도록 항상 true로 설정하세요.
- image_prompt는 현재 장면의 인물 표정·행동·구도·배경·자연스러운 조명만 묘사하는 영어 프롬프트로 작성하세요. 화풍은 책 설정의 고정 화풍이 일괄 적용되므로 턴마다 다른 화풍을 새로 지어내지 마세요.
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
        player_gender_guide = player_gender_guide,
        rating_guide = rating_guide,
        memory_section = memory_section
    )
}

/// Ensure strict `[system?, user, assistant, user, ...]` role alternation so Gemma 2/3,
/// Mistral, Qwen, and OpenAI-compatible servers never fail on consecutive or leading-assistant roles.
fn normalize_chat_messages(raw: Vec<Value>) -> Vec<Value> {
    let mut system_parts: Vec<String> = Vec::new();
    let mut turns: Vec<(String, String)> = Vec::new();

    for item in raw {
        let role = item
            .get("role")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        let content = item
            .get("content")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        if content.is_empty() {
            continue;
        }
        if role == "system" {
            system_parts.push(content);
        } else if role == "user" || role == "assistant" {
            if let Some(last) = turns.last_mut() {
                if last.0 == role {
                    last.1.push_str("\n\n");
                    last.1.push_str(&content);
                    continue;
                }
            }
            turns.push((role, content));
        }
    }

    // Strict templates (Gemma 2/3, Mistral) require the first non-system turn to be `user`
    if turns.first().map(|(r, _)| r.as_str()) == Some("assistant") {
        turns.insert(0, ("user".to_string(), "(이야기를 시작해 주세요.)".to_string()));
    }

    let mut out: Vec<Value> = Vec::new();
    if !system_parts.is_empty() {
        out.push(json!({
            "role": "system",
            "content": system_parts.join("\n\n")
        }));
    }
    for (role, content) in turns {
        out.push(json!({
            "role": role,
            "content": content
        }));
    }
    out
}

/// Conservative token estimator for Korean/English mixed prompts.
/// Korean syllables average ~0.85–1.1 tokens across Gemma/Qwen tokenizers; ASCII averages ~0.3.
fn estimate_tokens(text: &str) -> usize {
    let mut non_ascii = 0usize;
    let mut ascii = 0usize;
    for ch in text.chars() {
        if ch.is_ascii() {
            ascii += 1;
        } else {
            non_ascii += 1;
        }
    }
    non_ascii + (ascii + 2) / 3 + 10
}

fn trim_messages_to_budget(raw: Vec<Value>, max_prompt_tokens: usize) -> Vec<Value> {
    let normalized = normalize_chat_messages(raw);
    if normalized.is_empty() {
        return normalized;
    }

    let mut system_msg: Option<Value> = None;
    let mut turns: Vec<Value> = Vec::new();
    for m in normalized {
        if m.get("role").and_then(|v| v.as_str()) == Some("system") && system_msg.is_none() {
            system_msg = Some(m);
        } else {
            turns.push(m);
        }
    }

    // Reserve budget for system prompt (cap system text if extraordinarily huge)
    let mut used = 0usize;
    if let Some(ref mut sys) = system_msg {
        if let Some(text) = sys.get("content").and_then(|v| v.as_str()) {
            let sys_budget = (max_prompt_tokens * 55) / 100;
            let est = estimate_tokens(text);
            if est > sys_budget {
                let keep_chars = text.chars().count().saturating_mul(sys_budget) / est.max(1);
                let truncated: String = text.chars().take(keep_chars.max(400)).collect();
                *sys = json!({ "role": "system", "content": truncated });
                used += estimate_tokens(&truncated);
            } else {
                used += est;
            }
        }
    }

    // Always keep the latest turn (the user's current prompt/directive)
    let Some(last_turn) = turns.pop() else {
        return system_msg.into_iter().collect();
    };
    let last_cost = last_turn
        .get("content")
        .and_then(|v| v.as_str())
        .map(estimate_tokens)
        .unwrap_or(16);
    used += last_cost;

    // Walk backwards through history and include as many recent turns as fit the budget
    let mut kept_rev: Vec<Value> = Vec::new();
    for msg in turns.into_iter().rev() {
        let cost = msg
            .get("content")
            .and_then(|v| v.as_str())
            .map(estimate_tokens)
            .unwrap_or(16);
        if used + cost > max_prompt_tokens {
            break;
        }
        used += cost;
        kept_rev.push(msg);
    }
    kept_rev.reverse();

    let mut rebuilt: Vec<Value> = Vec::new();
    if let Some(sys) = system_msg {
        rebuilt.push(sys);
    }
    rebuilt.extend(kept_rev);
    rebuilt.push(last_turn);
    normalize_chat_messages(rebuilt)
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

    // Proactive token-budget cap (leaves ~2,700 tokens for output inside 8,192 ctx)
    let mut current_budget = 5400usize;
    let mut resp_opt: Option<reqwest::Response> = None;
    let mut last_err = String::new();

    for attempt in 0..3 {
        let trimmed_messages = trim_messages_to_budget(messages.clone(), current_budget);
        let body = json!({
            "model": model,
            "messages": trimmed_messages,
            "temperature": temperature.clamp(0.0, 2.0),
            "stream": true
        });

        let resp = apply_auth(client.post(&url).json(&body), &settings.llm_api_key)
            .send()
            .await
            .map_err(|_| {
                "연결된 채팅 모델에 닿지 못했어요. 로컬 프로그램이 켜져 있는지 설정에서 확인해 주세요."
                    .to_string()
            })?;

        if resp.status().is_success() {
            resp_opt = Some(resp);
            break;
        }

        let code = resp.status().as_u16();
        let err_body = resp.text().await.unwrap_or_default();
        let lower_err = err_body.to_lowercase();
        let is_ctx_overflow = code == 400
            && (lower_err.contains("exceed_context_size")
                || lower_err.contains("context size")
                || lower_err.contains("context length"));

        if is_ctx_overflow && attempt < 2 {
            // Automatically shrink history budget and retry seamlessly!
            current_budget = if attempt == 0 { 2600 } else { 1400 };
            continue;
        }

        last_err = format!(
            "채팅 모델 응답에 문제가 생겼어요 (코드 {code}). 설정에서 모델 이름과 연결을 확인해 주세요. {}",
            err_body.chars().take(180).collect::<String>()
        );
        break;
    }

    let mut resp = match resp_opt {
        Some(r) => r,
        None => return Err(last_err),
    };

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

fn strip_thinking_tags(text: &str) -> String {
    let re = Regex::new(r"(?s)<think>.*?(?:</think>|$)").unwrap();
    re.replace_all(text, "").trim_start().to_string()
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

    // Keep recent 14 chat turns in the live window (older turns are preserved in Gemini's story_memory!)
    let start = history.len().saturating_sub(14);
    for msg in &history[start..] {
        if msg.role == "user" || msg.role == "assistant" {
            api_messages.push(json!({
                "role": msg.role,
                "content": msg.content
            }));
        }
    }

    // For Qwen3 reasoning models, append /no_think softly if needed so replies stay immediate & narrative-only
    let final_directive = if model.to_lowercase().contains("qwen3") {
        format!("{user_directive}\n/no_think")
    } else {
        user_directive.to_string()
    };

    api_messages.push(json!({
        "role": "user",
        "content": final_directive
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
            let no_think = strip_thinking_tags(full);
            let display_text = strip_partial_meta_for_display(&no_think);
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

    let cleaned_raw = strip_thinking_tags(&raw_text);
    let (narrative, meta) = extract_story_meta(&cleaned_raw);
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

    let characters_block = if book.characters.trim().is_empty() {
        "없음".to_string()
    } else {
        book.characters.trim().to_string()
    };

    let prompt = format!(
        r#"인터랙티브 스토리 '{title}' ({genre})의 다음 전개 선택지 3개를 새로 추천해 주세요.
{rating_hint}
이전 추천 선택지({prev_list})와는 겹치지 않는 새로운 방향 3개로 작성하세요.

[최신 등장인물 설정]
{characters}

[최근 이야기 흐름]
{context}

규칙:
- 반드시 100% 자연스러운 한국어로만 작성하세요. 영어 단어나 한자를 섞지 마세요.
- 반드시 순수 JSON 문자열 배열만 한 줄로 출력하세요. 다른 설명이나 마크다운 코드블록 금지.
예시: ["선택지 1", "선택지 2", "선택지 3"]"#,
        title = book.title,
        genre = book.genre,
        rating_hint = rating_hint,
        prev_list = prev_list,
        characters = characters_block,
        context = context
    );

    let raw = run_oneshot_completion(settings, Some(book), &prompt, 0.72).await?;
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
    player_gender: &str,
) -> Result<Vec<StoryIdea>, String> {
    let seed = Uuid::new_v4().to_string();
    let lower_theme = theme.to_lowercase();
    let is_speculative_or_dark = [
        "판타지",
        "sf",
        "사이버",
        "무협",
        "사극",
        "궁정",
        "오컬트",
        "호러",
        "퇴마",
        "느와르",
        "범죄",
        "스릴러",
        "피폐",
        "다크",
        "미스터리",
        "추리",
    ]
    .iter()
    .any(|kw| lower_theme.contains(kw));

    let tone_hint = if !is_speculative_or_dark {
        if is_adult {
            "현실 기반 현대 19+ 로맨스입니다! 마법·초능력·시간여행·이세계·괴물·범죄 같은 비현실적/무거운 설정을 절대 넣지 말고, 카페·직장·캠퍼스·이웃집·여행지 등 현실에서 일어날 법한 설레고 관능적인 일상 로맨스로 부담 없이 구성하세요."
        } else {
            "현실 기반 일상·현대 스토리입니다! 마법·초능력·이세계·괴물 같은 판타지나 과장된 설정을 절대 넣지 말고, 일상 속에서 일어날 법한 담백하고 따뜻한 관계와 에피소드로 구성하세요."
        }
    } else if is_adult {
        "19+ 성인 장르 작품입니다. 성숙하고 매혹적인 텐션으로 작성하되, 3편 중 1편은 비교적 가볍고 유쾌하거나 설레는 분위기로 균형 있게 구성하세요."
    } else {
        "선택한 장르의 매력을 살리되, 3편 중 최소 1편은 가볍고 친근하게 시작할 수 있는 담백한 분위기로 구성하세요."
    };
    let gender_hint = match player_gender.trim() {
        "male" => "\n[필수 주인공 성별 규칙] 플레이어(주인공)는 반드시 남성입니다! 로맨스·유혹·긴장감 있는 주요 상대 등장인물은 매력적인 여성 캐릭터들 중심으로 구성하세요. 주인공을 여성으로 가정하거나 남성을 유혹하는 구도로 쓰지 마세요.",
        "female" => "\n[필수 주인공 성별 규칙] 플레이어(주인공)는 반드시 여성입니다! 여성 주인공 시점에 맞춰 주요 상대 등장인물과 관계 구도를 구성하세요.",
        _ => "",
    };

    let prompt = format!(
        r#"사용자가 선택한 카테고리 「{theme}」 안에서, 서로 분위기와 상황이 다른 매력적인 인터랙티브 스토리 3편을 랜덤으로 구상해 주세요. (시드: {seed})
{tone_hint}{gender_hint}

규칙:
- **주인공('나') 시점 규칙**: 주인공은 항상 플레이어 본인('당신'/'나')입니다! "concept"은 반드시 "당신은 ~" 시점으로 쓰고, "characters"에는 플레이어 본인을 제외하고 플레이어와 직접 교감할 상대/조연 등장인물 2~3명만 적으세요.
- 반드시 순수 JSON 배열만 출력하세요. 마크다운 코드블록(```)이나 추가 설명 금지.
- "artStyle"을 제외한 모든 값(title, subtitle, genre, concept, characters, narratorTone)은 절대 영어 단어나 한자를 섞지 말고 100% 자연스러운 한국어로만 작성하세요.
- 각 객체는 정확히 아래 7개 키를 포함해야 합니다:
  - "title": 매력적이고 자연스러운 한국어 책 제목
  - "subtitle": 부담 없이 흥미를 끄는 한 줄 소개 (반드시 한국어)
  - "genre": 세부 장르명 (한국어)
  - "concept": 배경, 플레이어('당신')의 상황, 이야기가 시작되는 자연스러운 계기 3~4문장 (반드시 자연스러운 한국어)
  - "characters": 플레이어('당신')와 마주할 주요 등장인물 2~3명 ("- 이름 (여성): 역할과 매력" 또는 "- 이름 (남성): 역할과 매력" 형식으로 성별 포함, 줄바꿈은 \n)
  - "artStyle": 상세한 영어 일러스트 화풍 프롬프트 (일상/현대물은 맑은 자연광·따뜻한 실내 조명 등 현실적이고 산뜻한 톤으로 작성)
  - "narratorTone": 어울리는 문체 설명 (한국어)"#,
        theme = theme.trim(),
        seed = seed,
        tone_hint = tone_hint,
        gender_hint = gender_hint
    );

    let raw = run_oneshot_completion(settings, None, &prompt, 0.72).await?;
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
        "female" => "Female (e.g. young woman)",
        "male" => "Male (e.g. young man)",
        "other" => "Androgynous / non-binary person",
        _ => "Infer appropriately from the character name and role",
    };
    let prompt = format!(
        r#"Create ONE compact, permanent English PHYSICAL APPEARANCE tag sheet for a character so they look like the same person across every scene in this book.

Book genre: {genre}
World & setting: {concept}
Character name: {char_name}
Character gender: {gender_directive}
Character role & personality: {char_role}

STRICT RULES:
- Output ONLY ONE single line of comma-separated English physical appearance tags (18 to 32 words max).
- Include ONLY physical appearance & clothing: age/gender (e.g. "young woman" or "young man"), exact hair color/length/hairstyle, exact eye color, subtle facial feature, build, and 1 simple signature outfit.
- STRICTLY FORBIDDEN — NEVER include any of the following (art style & lighting are locked at the book/scene level, NOT per character!):
  * NO art style or medium words (NO anime, photorealistic, watercolor, oil painting, 3D, sketch, illustration, webtoon, cinematic, noir)
  * NO lighting, mood, or color-filter words (NO sunlight, neon, dark mood, dramatic lighting, glowing, shadows, dreamy, pastel)
  * NO framing, count, or background words (NO solo, 1girl, 1boy, portrait, close-up, looking at viewer, background)
- No markdown, no quotes, no explanation — ONLY the comma-separated physical traits."#,
        genre = book.genre,
        concept = book.concept,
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

pub async fn generate_scene_image_prompt(
    settings: &AppSettings,
    book: &Book,
    characters: &[crate::models::CharacterProfile],
    scene_title: &str,
    scene_narrative: &str,
    base_url_override: Option<&str>,
    model_override: Option<&str>,
) -> Result<String, String> {
    let base = normalize_base_url(base_url_override.unwrap_or(&settings.image_prompt_base_url));
    let api_key = if base_url_override.is_some() {
        ""
    } else {
        settings.image_prompt_api_key.trim()
    };

    let model = if let Some(m) = model_override.filter(|s| !s.trim().is_empty()) {
        m.trim().to_string()
    } else if !settings.image_prompt_model.trim().is_empty() {
        settings.image_prompt_model.trim().to_string()
    } else {
        let st = check_llm_status(&base, api_key).await;
        st.models
            .into_iter()
            .find(|m| !m.to_lowercase().contains("embed"))
            .ok_or_else(|| "이미지 프롬프트용 모델을 찾지 못했어요.".to_string())?
    };

    let mut char_notes = String::new();
    let lower_scene = format!("{}\n{}", scene_title, scene_narrative).to_lowercase();
    for c in characters {
        let cname = c.name.trim();
        if cname.is_empty() {
            continue;
        }
        let mentioned = lower_scene.contains(&cname.to_lowercase())
            || cname
                .split_whitespace()
                .any(|tok| tok.chars().count() >= 2 && lower_scene.contains(&tok.to_lowercase()));
        if mentioned || characters.len() <= 3 {
            let gender = match c.gender.as_str() {
                "female" => "female",
                "male" => "male",
                "other" => "androgynous",
                _ => "",
            };
            char_notes.push_str(&format!("- {}", cname));
            if !gender.is_empty() {
                char_notes.push_str(&format!(" ({gender})"));
            }
            if !c.visual_design.trim().is_empty() {
                char_notes.push_str(&format!(": {}", c.visual_design.trim()));
            } else if !c.role_summary.trim().is_empty() {
                char_notes.push_str(&format!(": {}", c.role_summary.trim()));
            }
            char_notes.push('\n');
        }
    }

    let system_prompt = "You are an expert visual scene prompt writer for local Stable Diffusion XL, Illustrious, and Krea 2 image generators. Convert the Korean story scene into ONE concise, vivid, comma-separated English scene description (40-75 words) depicting ONLY the visible action, poses, facial expressions, camera framing, background environment, and natural scene lighting. NEVER invent or switch art styles (do NOT add conflicting style words like watercolor, oil painting, 3D, photorealistic, or anime) because the book's fixed art style is applied automatically. Do NOT add portrait or solo tags when multiple characters are present. Output ONLY the raw English prompt on a single line with NO markdown, NO quotes, NO labels, and NO explanations.";

    let user_prompt = format!(
        "Genre: {genre}\nCharacters (physical appearance reference only):\n{chars}\nScene title: {title}\nKorean scene text:\n{narrative}\n\nWrite ONLY the single-line English scene prompt (no art style override):",
        genre = book.genre,
        chars = if char_notes.is_empty() { "(none)" } else { char_notes.trim() },
        title = scene_title,
        narrative = scene_narrative.trim(),
    );

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(45))
        .build()
        .map_err(|_| "프롬프트 모델 연결을 준비하지 못했어요.".to_string())?;

    let mut req = client.post(format!("{base}/chat/completions")).json(&json!({
        "model": model,
        "messages": [
            { "role": "system", "content": system_prompt },
            { "role": "user", "content": user_prompt }
        ],
        "temperature": 0.45,
        "stream": false
    }));
    if !api_key.is_empty() {
        req = req.bearer_auth(api_key);
    }

    let resp = req
        .send()
        .await
        .map_err(|_| "이미지 프롬프트용 로컬 모델에 연결하지 못했어요.".to_string())?;
    if !resp.status().is_success() {
        return Err("이미지 프롬프트용 로컬 모델에서 응답을 받지 못했어요.".to_string());
    }

    let val: Value = resp
        .json()
        .await
        .map_err(|_| "로컬 모델 프롬프트 응답을 해석하지 못했어요.".to_string())?;
    let raw = val
        .pointer("/choices/0/message/content")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();

    let mut cleaned = raw
        .replace("```", "")
        .lines()
        .map(|l| l.trim())
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join(", ");

    for prefix in [
        "Prompt:",
        "prompt:",
        "Image prompt:",
        "English prompt:",
        "Output:",
    ] {
        if let Some(rest) = cleaned.strip_prefix(prefix) {
            cleaned = rest.trim().to_string();
        }
    }
    cleaned = cleaned
        .trim_matches(|c: char| matches!(c, '"' | '\'' | '`'))
        .trim()
        .to_string();

    if cleaned.len() < 12 {
        return Err("로컬 모델이 유효한 이미지 프롬프트를 생성하지 못했어요.".to_string());
    }
    Ok(cleaned)
}
