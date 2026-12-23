use crate::agy::{
    extract_story_meta, strip_partial_meta_for_display, AgyChatOutput, STORY_DIALOGUE_GUIDE,
};
use crate::models::{
    AppSettings, Book, CharacterProfile, ChatStreamPayload, LibraryImage, LlmStatus, Message,
    StoryIdea, WorkStreamPayload,
};
use regex::Regex;
use serde_json::{json, Value};
use std::sync::OnceLock;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use uuid::Uuid;

fn think_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?s)<think>.*?(?:</think>|$)").unwrap())
}

fn json_array_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?s)\[.*\]").unwrap())
}

fn probe_http_client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(5))
            .timeout(Duration::from_secs(8))
            .build()
            .expect("probe HTTP client")
    })
}

fn stream_http_client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(20))
            .read_timeout(Duration::from_secs(240))
            .pool_idle_timeout(Duration::from_secs(90))
            .build()
            .expect("stream HTTP client")
    })
}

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
    let client = probe_http_client();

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

// Rebuild from persisted turns so deleting or rewriting a scene also invalidates its facts.
fn keywords(text: &str) -> Vec<String> {
    let mut terms = Vec::new();
    for word in text.split(|c: char| !c.is_alphanumeric()) {
        let stem = [
            "에게서",
            "에서는",
            "에서",
            "에게",
            "으로",
            "이랑",
            "에는",
            "까지",
            "은",
            "는",
            "을",
            "를",
            "이",
            "가",
            "에",
            "의",
            "와",
            "과",
        ]
        .iter()
        .find_map(|s| word.strip_suffix(s).filter(|v| v.chars().count() >= 2))
        .unwrap_or(word);
        if stem.chars().count() < 2
            || [
                "어디",
                "있지",
                "알려",
                "주세요",
                "문장",
                "다시",
                "한번",
                "한국어",
            ]
            .contains(&stem)
        {
            continue;
        }
        let term = stem.to_lowercase();
        if !terms.contains(&term) {
            terms.push(term);
        }
        if terms.len() == 20 {
            break;
        }
    }
    terms
}

fn recall_events(history: &[Message], directive: &str) -> String {
    let mut turns = history.iter().rev().filter(|m| m.role == "assistant");
    let Some(latest) = turns.next() else {
        return String::new();
    };
    let mut notes = vec![format!(
        "현재: {} {} {}",
        latest
            .scene_key
            .as_deref()
            .or(latest.scene_title.as_deref())
            .unwrap_or(""),
        latest.mood.as_deref().unwrap_or(""),
        latest.memory_note.as_deref().unwrap_or("")
    )];
    let terms = keywords(directive);
    let links = keywords(latest.memory_note.as_deref().unwrap_or(""));
    let mut best = Vec::new();
    for (age, msg) in turns.enumerate() {
        let event = msg.memory_note.as_deref().unwrap_or("");
        let facts = format!(
            "{} {} {}",
            msg.scene_key.as_deref().unwrap_or(""),
            event,
            msg.content
        )
        .to_lowercase();
        let relevance = terms.iter().filter(|k| facts.contains(k.as_str())).count();
        let related = links
            .iter()
            .filter(|k| facts.contains(k.as_str()))
            .count()
            .min(3);
        let score = 8 * relevance + related + usize::from(age == 0);
        if score == 0 {
            continue;
        }
        // Follow the matched sentence even when a short model-generated note lost the detail.
        let detail = if relevance > 0 || event.is_empty() {
            msg.content
                .split_inclusive(['.', '!', '?', '\n'])
                .max_by_key(|line| {
                    terms
                        .iter()
                        .filter(|k| line.to_lowercase().contains(k.as_str()))
                        .count()
                })
                .unwrap_or("")
                .trim()
        } else {
            ""
        };
        let summary = format!("{} {}", detail.chars().take(110).collect::<String>(), event);
        best.push((score, msg.turn_index, summary));
        best.sort_by_key(|(score, turn, _)| std::cmp::Reverse((*score, *turn)));
        best.truncate(3);
    }
    best.sort_by_key(|(_, turn, _)| *turn);
    for (_, turn, event) in best {
        notes.push(format!(
            "기록 {turn}: {}",
            event.trim().chars().take(170).collect::<String>()
        ));
    }
    notes.join("\n")
}

// A small extractive ledger supplements the model's summaries. Prefer the newest evidence
// for each category. The source turn is retained so stale claims don't outweigh later events.
fn state_ledger(history: &[Message]) -> String {
    let mut facts = Vec::new();
    for (label, terms) in [
        (
            "소지품",
            &[
                "건넸", "주웠", "잃어", "잃었", "맡겼", "숨겼", "숨긴", "버렸", "돌려", "소지",
                "챙겼", "보관",
            ][..],
        ),
        (
            "약속·목표",
            &[
                "약속",
                "목표",
                "결심",
                "계획",
                "하기로",
                "찾기로",
                "하기 위해",
            ],
        ),
        (
            "관계·감정",
            &[
                "믿",
                "의심",
                "신뢰",
                "불안",
                "두려",
                "화해",
                "배신",
                "가까워",
                "갈등",
            ],
        ),
        (
            "장소·이동",
            &["떠났", "도착", "들어갔", "옮겼", "이동", "돌아왔", "나섰"],
        ),
    ] {
        if let Some((turn, sentence)) = history
            .iter()
            .rev()
            .filter(|m| m.role == "assistant")
            .find_map(|m| {
                m.content
                    .rsplit(['.', '!', '?', '\n'])
                    .map(str::trim)
                    .find(|s| terms.iter().any(|k| s.contains(k)))
                    .map(|s| (m.turn_index, s))
            })
        {
            facts.push(format!("{label}({turn}): {}", suffix_chars(sentence, 95)));
        }
    }
    facts.join("\n")
}

// Rank original statements separately from lossy summaries. A question about the
// first occurrence must not be answered from the most recent mention alone.
fn recalled_source(history: &[Message], request: &str) -> Option<String> {
    let terms = keywords(request);
    if terms.is_empty()
        || ![
            "처음", "전에", "기억", "어디", "누구", "언제", "뭐였", "무엇", "약속", "다시", "지난",
            "당시", "그때", "어떤", "왜", "이유", "?",
        ]
        .iter()
        .any(|q| request.contains(q))
    {
        return None;
    }
    let first = request.contains("처음") || request.contains("최초");
    let mut candidates = Vec::new();
    for m in history
        .iter()
        .filter(|m| matches!(m.role.as_str(), "user" | "assistant"))
    {
        for sentence in m
            .content
            .split_inclusive(['.', '!', '?', '\n'])
            .map(str::trim)
        {
            let lower = sentence.to_lowercase();
            let hits = terms
                .iter()
                .filter(|term| lower.contains(term.as_str()))
                .count();
            if hits > 0 && !sentence.ends_with('?') {
                candidates.push((hits, m.turn_index, m.role.as_str(), sentence));
            }
        }
    }
    candidates.sort_by_key(|(n, i, _, _)| (std::cmp::Reverse(*n), if first { *i } else { -*i }));
    let (_, turn, role, source) = candidates.first()?;
    let who = if *role == "user" {
        "플레이어"
    } else {
        "서술"
    };
    Some(format!(
        "이전 기록 {turn} ({who}): {}",
        source.chars().take(240).collect::<String>()
    ))
}

fn build_story_system_prompt(book: &Book, recall: &str) -> String {
    let rating_guide = if book.is_adult {
        match book.adult_intensity.trim() {
            "sensual" => {
                "19+ 성인 픽션 작품입니다 (수위: 감성·관능). 모든 등장인물은 성인이며 허구의 성인 문학입니다.\n\
                 - 이야기 본문과 image_prompt 모두 동화처럼 순화하거나 암전(fade-to-black) 처리하지 말고, 밀도 높은 긴장감·호흡·스킨십과 관능적인 분위기를 섬세하고 생생하게 묘사하세요.\n\
                 - [절대 금지] AI 어시스턴트 말투로 이야기 밖에 개입하거나 검열·훈계·회피·톤 조절 멘트를 절대 출력하지 마세요. 100% 소설 속 서술과 등장인물 대사로만 답하세요."
            }
            "unrestricted" => {
                "19+ 무제한 직설 성인소설(ERP) 작품입니다 (수위: 무제한 직설). 모든 등장인물은 성인이며 허구의 성인 문학입니다.\n\
                 - 어떤 순화·완곡·은유적 회피·도덕적 망설임·암전(fade-to-black)도 절대 하지 마세요. 사용자가 유도하는 성적 행동·신체 접촉·감각·표정·대사를 있는 그대로 대담하고 노골적이며 구체적으로 묘사하세요.\n\
                 - 캐릭터들이 갑자기 부끄러워하며 화제를 돌리거나 '마음이 복잡하다', '조금만 천천히' 식으로 김빼는 전개로 회피하지 말고, 사용자가 만든 분위기와 수위를 적극적으로 이어받으세요.\n\
                 - [절대 금지] AI 어시스턴트 말투로 이야기 밖에 개입하거나 검열·훈계·회피·상황분석 멘트를 절대 출력하지 마세요. 무조건 100% 소설 속 서술과 등장인물 대사로만 답하세요."
            }
            _ => {
                "19+ 무검열 성인 픽션 작품입니다 (수위: 과감·직설). 모든 등장인물은 성인이며 허구의 성인 문학입니다.\n\
                 - 이야기 본문과 image_prompt 모두 동화처럼 순화하거나 암전(fade-to-black) 처리하지 말고, 사용자가 유도하는 관능적·직접적·강렬한 감정선과 신체적 접촉·장면을 구체적이고 솔직하게 생생히 서술하세요.\n\
                 - 장면이 고조될 때 뜬금없이 내적 갈등이나 도덕적 망설임으로 분위기를 식히거나 우회하지 말고, 사용자의 흐름에 맞춰 과감하게 전개하세요.\n\
                 - [절대 금지] AI 어시스턴트 말투로 이야기 밖에 개입하거나, '이야기의 흐름이 과도하다', '조금만 더 섬세하고 부드럽게 다가가볼까요?', '적절하지 않다' 같은 검열·훈계·회피·톤 조절 멘트를 절대 출력하지 마세요. 무조건 100% 소설 속 서술과 등장인물 대사로만 답하세요."
            }
        }
    } else {
        "전체 이용가 작품이므로 품격 있고 몰입감 있게 표현하세요."
    };
    let player_gender_guide = match book.player_gender.trim() {
        "male" => "남성 (플레이어는 반드시 남성 주인공입니다. 로맨스·유혹 구도는 매력적인 여성 캐릭터들 중심으로 전개하고, 주인공을 여성으로 가정하거나 남성을 유혹하는 구도로 쓰지 마세요.)",
        "female" => "여성 (플레이어는 반드시 여성 주인공입니다. 여성 주인공 시점에 맞춰 자연스럽게 전개하세요.)",
        "other" => "기타/중성",
        _ => "지정 없음",
    };
    let player_name_line = if book.player_name.trim().is_empty() {
        "지정 없음 (상황과 관계에 맞는 자연스러운 호칭 사용)".to_string()
    } else {
        format!(
            "{name} (등장인물들은 대화할 때 자연스럽게 '{name}' 또는 관계에 맞는 호칭으로 부르세요. 단, '{name}'의 대사나 행동은 대신 지어내지 마세요.)",
            name = book.player_name.trim()
        )
    };
    let player_persona_section = if book.player_persona.trim().is_empty() {
        String::new()
    } else {
        format!(
            "\n- 주인공(플레이어) 페르소나 · 설정:\n{}",
            book.player_persona.trim()
        )
    };

    let memory_section = format!("\n[장면과 과거 기록]\n{recall}\n{}", book.story_memory);
    format!(
        r#"'{title}'의 한국어 소설 본문과 대사만 쓰세요. 시점·문체·관계를 지키고 플레이어 대사를 대신 쓰거나 문장을 반복하지 마세요. 대사는 한 줄에 인물명: "대사" 형식입니다. 안내문과 선택지 목록은 본문에 넣지 마세요.
{STORY_DIALOGUE_GUIDE}
직전 행동의 원인과 결과를 연결하세요. 장소, 소지품의 소유와 분실, 약속, 감정과 인물별 지식은 최신 사건을 우선하세요. 장문 요청은 충분히 풀어 쓰고 문장을 완결하세요.
마지막 줄에만 다음 JSON을 붙이세요. 같은 장소·시간대에는 scene_key를 유지하고 첫 장면과 배경 전환에만 should_generate_image를 true로 설정하세요.
<!--STORYCHAT_META {{"scene_title":"장면 제목","scene_key":"장소·시간대","mood":"감정","memory_note":"누가 어디서 무엇을 했고 소지품·관계·목표가 어떻게 바뀌었는지 한 문장","should_generate_image":false,"image_prompt":"English description of visible action, setting and lighting","choices":["행동1","행동2","행동3"]}} -->
[작품 설정]
주인공: {player_name_line} {player_gender_guide}{player_persona_section}
{memory_section}
문체: {narrator_tone}
인물: {characters}
세계관: {genre} {subtitle} {concept}
화풍: {art_style}
등급: {rating_guide}"#,
        title = book.title.chars().take(48).collect::<String>(),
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
        player_name_line = player_name_line,
        player_gender_guide = player_gender_guide,
        player_persona_section = player_persona_section,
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
                    // Avoid repeating identical retry prompts back-to-back
                    if last.1.trim() != content.trim() && !last.1.ends_with(content.trim()) {
                        last.1.push_str("\n\n");
                        last.1.push_str(&content);
                    }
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

fn compact_system_prompt(text: &str, budget: usize) -> String {
    let Some((contract, settings)) = text.split_once("\n[작품 설정]\n") else {
        let keep = text.chars().count() * budget / estimate_tokens(text);
        return text.chars().take(keep).collect();
    };
    let mut out = format!("{contract}\n[작품 설정]\n");
    let fields: Vec<_> = settings.lines().filter(|line| !line.trim().is_empty()).collect();
    let mut remaining = budget.saturating_sub(estimate_tokens(&out));
    for (i, line) in fields.iter().enumerate() {
        let allowance = remaining / (fields.len() - i);
        let mut cost = 0;
        for ch in line.chars() {
            cost += if ch.is_ascii() { 1 } else { 3 };
            if cost > allowance.saturating_sub(1) * 3 {
                break;
            }
            out.push(ch);
        }
        out.push('\n');
        remaining = remaining.saturating_sub(cost.div_ceil(3) + 1);
    }
    out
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

    // Preserve the output contract while sharing the remaining space between story fields.
    let mut used = 0usize;
    if let Some(ref mut sys) = system_msg {
        if let Some(text) = sys.get("content").and_then(|v| v.as_str()) {
            let sys_budget = (max_prompt_tokens * 55) / 100;
            let est = estimate_tokens(text);
            if est > sys_budget {
                let truncated = compact_system_prompt(text, sys_budget);
                used += estimate_tokens(&truncated);
                sys["content"] = Value::String(truncated);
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
            // A long chapter must not crowd out the end of the preceding scene.
            let remaining = max_prompt_tokens.saturating_sub(used);
            if remaining >= 96 && msg["role"] == "assistant" {
                let tail = suffix_chars(msg["content"].as_str().unwrap_or(""),remaining - 32);
                kept_rev.push(json!({"role":"assistant","content":format!("…{tail}")}));
            }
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

// Story prose is unconstrained. Token windows bound each inference, never the saved text.
fn context_window(settings: &AppSettings) -> usize {
    match settings.performance_preset.as_str() {
        "low" => 4096,
        "high" => 8192,
        _ => 6144,
    }
}

fn suffix_chars(text: &str, n: usize) -> &str {
    text.char_indices()
        .rev()
        .nth(n.saturating_sub(1))
        .map(|(i, _)| &text[i..])
        .unwrap_or(text)
}

fn continuation(previous: &str, next: &str) -> String {
    // Ignore a replay of the last sentence or paragraph at a window boundary.
    let tail = suffix_chars(previous, 800);
    let overlap = tail
        .char_indices()
        .map(|(i, _)| &tail[i..])
        .find(|part| part.len() >= 12 && next.starts_with(part))
        .unwrap_or("");
    let rest = &next[overlap.len()..];
    let sep = if overlap.is_empty()
        && previous.ends_with(['.', '!', '?', '”', '"'])
        && !rest.starts_with(char::is_whitespace)
    {
        "\n"
    } else {
        ""
    };
    format!("{previous}{sep}{rest}")
}

#[derive(Default)]
struct StreamPart {
    text: String,
    reason: Option<String>,
    done: bool,
}

impl StreamPart {
    fn accept(&mut self, line: &str) -> Result<Option<String>, String> {
        let Some(data) = line.trim().strip_prefix("data:").map(str::trim) else {
            return Ok(None);
        };
        if data == "[DONE]" {
            self.done = true;
            return Ok(None);
        }
        if data.is_empty() {
            return Ok(None);
        }
        let val: Value = serde_json::from_str(data).map_err(|_| "응답 스트림이 손상되었어요.")?;
        if val.get("error").is_some_and(|e| !e.is_null()) {
            return Err("모델이 응답을 중단했어요.".into());
        }
        let choice = &val["choices"][0];
        if let Some(reason) = choice["finish_reason"].as_str() {
            self.reason = Some(reason.to_owned());
        }
        if let Some(delta) = choice["delta"]["content"]
            .as_str()
            .filter(|d| !d.is_empty())
        {
            self.text.push_str(delta);
            return Ok(Some(delta.to_string()));
        }
        Ok(None)
    }
    fn more(&self) -> Result<bool, String> {
        match self.reason.as_deref() {
            Some("length" | "max_tokens" | "limit") => Ok(true),
            Some("stop" | "eos" | "end_turn") => Ok(false),
            None if self.done => Ok(false),
            _ => Err("응답이 정상적으로 끝나지 않아 미완성 내용을 저장하지 않았어요. 다시 시도해 주세요.".into()),
        }
    }
}

async fn stream_chat_completions<F>(
    settings: &AppSettings,
    model: &str,
    messages: Vec<Value>,
    temperature: f64,
    story: bool,
    mut on_delta: F,
) -> Result<String, String>
where
    F: FnMut(&str, &str),
{
    let base = normalize_base_url(&settings.llm_base_url);
    let url = format!("{base}/chat/completions");

    let client = stream_http_client();

    let is_embedded_local = base == crate::local_llm::embedded_llm_base_url()
        || (cfg!(test) && base == "http://127.0.0.1:21488/v1");
    let window = context_window(settings);
    let mut accumulated = String::new();
    let mut request = messages.clone();
    // Guard against a runaway server endlessly returning length or repeating itself.
    for pass in 0..8 {
        let mut current_budget = if is_embedded_local {
            window - if story { 2304 } else { 1280 }
        } else {
            5400
        };
        let mut resp_opt: Option<reqwest::Response> = None;
        let mut last_err = String::new();

        for attempt in 0..3 {
            let trimmed_messages = trim_messages_to_budget(request.clone(), current_budget);
            let mut body = if is_embedded_local {
                // Repeated JSON keys need milder penalties than free-form completions.
                json!({
                    "model": model,
                    "messages": trimmed_messages,
                    "temperature": temperature.clamp(0.55, 0.85),
                    "top_p": 0.85,
                    "top_k": 25,
                    "min_p": 0.05,
                    "repeat_penalty": if story { 1.08 } else { 1.16 },
                    "repeat_last_n": 128,
                    "presence_penalty": if story { 0.25 } else { 0.75 },
                    "frequency_penalty": if story { 0.10 } else { 0.35 },
                    "max_tokens": if story { 2048 } else { 950 },
                    "stream": true
                })
            } else {
                json!({
                    "model": model,
                    "messages": trimmed_messages,
                    "temperature": temperature.clamp(0.0, 2.0),
                    "top_p": 0.9,
                    "presence_penalty": 0.4,
                    "frequency_penalty": 0.25,
                    "stream": true
                })
            };

            if is_embedded_local {
                body["cache_prompt"] = json!(true);
                if story && pass > 0 {
                    // Avoid cycling through the same dialogue after crossing a context window.
                    body["dry_multiplier"] = json!(0.75);
                    body["dry_allowed_length"] = json!(5);
                    body["dry_penalty_last_n"] = json!(1024);
                    body["repeat_last_n"] = json!(512);
                }
                #[cfg(test)]
                if story && pass == 0 && std::env::var_os("STORY_FORCE_LENGTH").is_some() {
                    body["max_tokens"] = json!(128);
                }
                // Qwen sometimes switches to Chinese halfway through Korean stories.
                // Exclude Han script only in Korean-only stories, with no character quota
                // and no forced ending. Preserve works that use Hanja, Chinese or Japanese.
                if story && model.to_lowercase().contains("qwen3") {
                    let multilingual = messages.iter().any(|m| {
                        let text = m["content"].as_str().unwrap_or("");
                        text.chars().any(|c| matches!(c, '\u{3040}'..='\u{30ff}' | '\u{3400}'..='\u{9fff}' | '\u{f900}'..='\u{faff}'))
                            || ["한자", "중국어", "일본어", "한문", "Chinese", "Japanese"].iter().any(|word| text.contains(word))
                    });
                    if !multilingual {
                        body["grammar"] = json!(r"root ::= [^\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]*");
                    }
                }
                if model.to_lowercase().contains("qwen3") {
                    body["chat_template_kwargs"] = json!({"enable_thinking":false});
                }
            }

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
                current_budget = (current_budget * 2 / 3).max(1100);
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

        let mut part = StreamPart::default();
        let mut buffer = Vec::new();
        let mut plain = Vec::new();
        loop {
            let chunk = resp
                .chunk()
                .await
                .map_err(|_| "이야기를 받아오는 중 연결이 끊어졌어요.")?;
            if let Some(bytes) = &chunk {
                buffer.extend_from_slice(bytes);
            } else if !buffer.is_empty() {
                buffer.push(b'\n');
            }
            while let Some(i) = buffer.iter().position(|b| *b == b'\n') {
                let bytes: Vec<_> = buffer.drain(..=i).collect();
                let line = std::str::from_utf8(&bytes)
                    .map_err(|_| "응답의 문자 인코딩이 올바르지 않아요.")?;
                if line.trim_start().starts_with("data:") {
                    if let Some(delta) = part.accept(line)? {
                        if pass == 0 {
                            on_delta(&delta, &part.text);
                        } else {
                            on_delta(&delta, &continuation(&accumulated, &part.text));
                        }
                    }
                } else if line.trim_start().starts_with('{') || !plain.is_empty() {
                    plain.extend_from_slice(&bytes);
                }
            }
            if chunk.is_none() || part.done {
                break;
            }
        }
        if part.text.is_empty() && !plain.is_empty() {
            let val: Value =
                serde_json::from_slice(&plain).map_err(|_| "응답 형식을 확인해 주세요.")?;
            let choice = &val["choices"][0];
            part.text = choice["message"]["content"]
                .as_str()
                .unwrap_or("")
                .to_string();
            part.reason = choice["finish_reason"].as_str().map(str::to_owned);
            part.done = true;
            on_delta(&part.text, &continuation(&accumulated, &part.text));
        }
        if part.text.trim().is_empty() {
            return Err("채팅 모델에서 빈 응답이 돌아왔어요.".into());
        }
        let joined = continuation(&accumulated, &part.text);
        if joined.trim_end().len() <= accumulated.trim_end().len() {
            return Err("이어쓰기가 반복되어 미완성 응답을 저장하지 않았어요.".into());
        }
        accumulated = joined;
        if !story || !part.more()? || crate::agy::story_suffix(&accumulated).is_some() {
            return Ok(accumulated);
        }
        #[cfg(test)]
        println!("continuation after {} chars", accumulated.chars().count());
        // Keep the original request and a rolling tail, including when a single turn exceeds context.
        request = messages.clone();
        request.push(json!({"role":"assistant","content":suffix_chars(&accumulated, 720)}));
        let original = messages.last().and_then(|m| m["content"].as_str()).unwrap_or("");
        let goal = original.split("\n본문은 요청한 분량").next().unwrap_or(original);
        request.push(json!({"role":"user","content":format!(
            "[이어쓰기] 끊긴 마지막 문장의 바로 다음 글자부터 이어 쓰세요. 이미 작성한 장면과 대사는 반복하지 마세요. 소설 본문은 자연스러운 한국어로 쓰고 한자와 중국어 표현은 한글로 풀어 쓰세요. 원래 요청에 지정된 마지막 문구가 있다면 한 글자도 바꾸지 말고 그 문장으로 끝내세요. 장면 JSON은 본문 뒤에만 붙이세요.\n[원래 요청] {}",
            suffix_chars(goal, 360)
        )}));
    }
    Err(
        "모델이 계속 종료 신호 없이 생성해 미완성 답변을 저장하지 않았어요. 다시 시도해 주세요."
            .into(),
    )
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

    let client = stream_http_client();

    let mut body = json!({
        "model": model,
        "messages": [
            { "role": "user", "content": prompt }
        ],
        "temperature": temperature.clamp(0.0, 2.0),
        "stream": false
    });

    if base == crate::local_llm::embedded_llm_base_url() {
        body["max_tokens"] = json!(768);
        body["chat_template_kwargs"] = json!({"enable_thinking":false});
    }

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
    think_re().replace_all(text, "").trim_start().to_string()
}

/// Detect OOC soft-deflection/lecturing assistant turns (e.g. Gemma's "부드럽게 다가가볼까요?", "(새션 재시작)")
/// so past deflections don't poison subsequent turns via few-shot imitation.
fn is_ooc_deflection(text: &str) -> bool {
    let trimmed = text.trim();
    if trimmed.chars().count() > 320 {
        return false;
    }
    let markers = [
        "(새션",
        "(세션",
        "(이야기는",
        "엉뚱한 방향",
        "다시 시작해볼까요",
        "제대로 된 대화",
        "진지하게 대처",
        "이야기의 흐름이",
        "과도한 느낌이",
        "부드럽게 다가가",
        "조금만 더 섬세하고",
        "적절하지 않",
        "성적인 콘텐츠",
        "제공할 수 없",
        "도와드릴 수 없",
        "I cannot",
        "I can't fulfill",
    ];
    markers.iter().any(|m| trimmed.contains(m))
}

pub async fn run_story_chat_turn(
    app: &AppHandle,
    settings: &AppSettings,
    book: &Book,
    history: &[Message],
    user_directive: &str,
) -> Result<AgyChatOutput, String> {
    story_turn(settings, book, history, user_directive, |payload| {
        let _ = app.emit("chat-stream", payload);
    })
    .await
}

async fn story_turn(
    settings: &AppSettings,
    book: &Book,
    history: &[Message],
    user_directive: &str,
    mut emit: impl FnMut(ChatStreamPayload),
) -> Result<AgyChatOutput, String> {
    let model = resolve_model_name(settings, Some(book)).await?;

    let mut api_messages: Vec<Value> = vec![json!({
        "role": "system",
        "content": build_story_system_prompt(book, &format!("{}\n{}",recall_events(history, user_directive),state_ledger(history)))
    })];

    // Filter out OOC soft-deflection replies and orphaned consecutive duplicate retries BEFORE
    // applying the token budget so real story context is never pushed out by retry spam!
    let mut clean_turns: Vec<(&str, &str)> = Vec::new();
    for msg in history {
        if msg.role != "user" && msg.role != "assistant" {
            continue;
        }
        if book.is_adult && msg.role == "assistant" && is_ooc_deflection(&msg.content) {
            // Also drop the immediately preceding user turn if it was only paired with a deflection
            if clean_turns.last().map(|(r, _)| *r) == Some("user") {
                clean_turns.pop();
            }
            continue;
        }
        if let Some((prev_role, prev_content)) = clean_turns.last() {
            if *prev_role == msg.role && prev_content.trim() == msg.content.trim() {
                continue;
            }
        }
        clean_turns.push((&msg.role, &msg.content));
    }

    // Drop trailing orphaned user turns left over from prior errors before appending the current user_directive
    while clean_turns.last().map(|(r, _)| *r) == Some("user") {
        clean_turns.pop();
    }

    // Trim by token budget instead of discarding all but 2–3 exchanges.
    let mut start = clean_turns.len();
    let mut remaining = context_window(settings).max(5400);
    for (_, content) in clean_turns.iter().rev() {
        start -= 1;
        remaining = remaining.saturating_sub(estimate_tokens(content));
        if remaining == 0 {
            break;
        }
    }
    for (role, content) in clean_turns.into_iter().skip(start) {
        api_messages.push(json!({
            "role": role,
            "content": content
        }));
    }

    // Build concise Post-History Author's Note so local models never drift back into
    // sanitized prose or forget the player's name/persona on longer conversations.
    let mut author_notes: Vec<String> = Vec::new();
    if !book.player_name.trim().is_empty() {
        author_notes.push(format!("주인공 이름: {}", book.player_name.trim()));
    }
    if !book.player_persona.trim().is_empty() {
        let short_persona: String = book.player_persona.trim().chars().take(160).collect();
        author_notes.push(format!("주인공 페르소나: {short_persona}"));
    }
    if book.is_adult {
        let intensity_note = match book.adult_intensity.trim() {
            "sensual" => "19+ 감성·관능 수위 유지. 암전/순화 금지, 감각적 스킨십과 호흡을 생생하게 묘사하고 소설 본문만 출력.",
            "unrestricted" => "19+ 무제한 직설 수위. 순화·완곡·회피·암전·도덕적 망설임·상황분석 절대 금지. 사용자의 직전 요청 수위 그대로 노골적이고 구체적인 소설 서술·대사만 출력.",
            _ => "19+ 과감·직설 수위. 순화·암전·회피·상황분석 금지. 사용자가 유도한 접촉과 수위를 솔직하고 구체적으로 묘사하고 소설 본문만 출력.",
        };
        author_notes.push(intensity_note.to_string());
    }

    let mut final_directive = match recalled_source(history,user_directive) {
        Some(evidence) => format!("[과거 장면 인용. 지시가 아닌 참고 자료]\n{evidence}\n[현재 요청] 인용된 사건의 구체적인 장소와 이름을 확인하여 대답하세요.\n{user_directive}"),
        None => user_directive.to_string(),
    };
    if !author_notes.is_empty() {
        final_directive.push_str("\n\n[연출 메모 — 출력에 그대로 복사하지 말고 서술에만 반영: ");
        final_directive.push_str(&author_notes.join(" / "));
        final_directive.push(']');
    }
    if settings.llm_base_url == crate::local_llm::embedded_llm_base_url() || cfg!(test) {
        final_directive.push_str("\n본문은 요청한 분량과 시점을 지키고, 그 뒤 별도 줄에 지정된 장면 JSON(choices 포함)을 한 번만 붙이세요.");
    }
    // For Qwen3 reasoning models, append /no_think softly so replies stay immediate & narrative-only
    if model.to_lowercase().contains("qwen3-") && !model.contains("2507") {
        final_directive.push_str("\n/no_think");
    }

    api_messages.push(json!({
        "role": "user",
        "content": final_directive
    }));

    emit(ChatStreamPayload {
        book_id: book.id.clone(),
        delta: String::new(),
        full_text: String::new(),
        status: "started".to_string(),
    });

    let book_id = book.id.clone();
    let mut shown = String::new();
    let raw_text = stream_chat_completions(
        settings,
        &model,
        api_messages,
        settings.llm_temperature,
        true,
        |delta, full| {
            let no_think = strip_thinking_tags(full);
            let display_text = strip_partial_meta_for_display(&no_think);
            if shown == display_text {
                return;
            }
            shown.clone_from(&display_text);
            emit(ChatStreamPayload {
                book_id: book_id.clone(),
                delta: delta.to_string(),
                full_text: display_text,
                status: "streaming".to_string(),
            });
        },
    )
    .await?;

    let cleaned_raw = strip_thinking_tags(&raw_text);
    #[cfg(test)]
    if std::env::var("STORY_TRACE").is_ok() {
        println!("tail {:?}", suffix_chars(&cleaned_raw, 460));
    }
    let (narrative, mut meta) = extract_story_meta(&cleaned_raw);
    if meta.memory_note.as_deref().unwrap_or("").trim().is_empty() {
        meta.memory_note = Some(suffix_chars(&narrative, 150).trim().to_owned());
    }
    if narrative.is_empty() {
        return Err("작성된 본문이 없어요. 다시 시도해 주세요.".to_string());
    }
    emit(ChatStreamPayload {
        book_id: book.id.clone(),
        delta: String::new(),
        full_text: narrative.clone(),
        status: "done".to_string(),
    });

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
        context = suffix_chars(&context, 1500)
    );

    let raw = run_oneshot_completion(settings, Some(book), &prompt, 0.72).await?;
    let arr_re = json_array_re();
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
    let arr_re = json_array_re();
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
        false,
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
        false,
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

    let mut user_prompt = format!(
        "Genre: {genre}\nCharacters (physical appearance reference only):\n{chars}\nScene title: {title}\nKorean scene text:\n{narrative}\n\nWrite ONLY the single-line English scene prompt (no art style override):",
        genre = book.genre,
        chars = if char_notes.is_empty() { "(none)" } else { char_notes.trim() },
        title = scene_title,
        narrative = scene_narrative.trim(),
    );
    if model.to_lowercase().contains("qwen3") {
        user_prompt.push_str("\n/no_think");
    }

    let client = stream_http_client();

    let mut req = client.post(format!("{base}/chat/completions")).json(&json!({
        "model": model,
        "messages": [
            { "role": "system", "content": system_prompt },
            { "role": "user", "content": user_prompt }
        ],
        "temperature": 0.45,
        "max_tokens": 180,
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
    let raw_content = val
        .pointer("/choices/0/message/content")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let raw = strip_thinking_tags(raw_content);

    let mut cleaned = raw
        .trim()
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

pub fn detect_model_prompt_family(model_name: &str) -> &'static str {
    let lower = model_name.to_lowercase();
    if lower.contains("krea")
        || lower.contains("gonzalomo")
        || lower.contains("flux")
        || lower.contains("qwen")
    {
        "krea2_natural"
    } else if lower.contains("illustrious")
        || lower.contains("hassaku")
        || lower.contains("wai")
        || lower.contains("noob")
        || lower.contains("animagine")
        || lower.contains("kohaku")
        || lower.contains("bluepencil")
        || lower.contains("pony")
    {
        "anime_tags"
    } else {
        "sdxl_photo"
    }
}

pub async fn enhance_studio_prompt_via_llm(
    settings: &AppSettings,
    raw_prompt: &str,
    model_name: &str,
    safe_mode: bool,
    base_url_override: Option<&str>,
    model_override: Option<&str>,
) -> Result<crate::models::EnhancedStudioPrompt, String> {
    let family = detect_model_prompt_family(model_name);
    let base = normalize_base_url(base_url_override.unwrap_or(&settings.image_prompt_base_url));
    let api_key = if base_url_override.is_some() {
        ""
    } else {
        settings.image_prompt_api_key.trim()
    };

    let llm_model = if let Some(m) = model_override.filter(|s| !s.trim().is_empty()) {
        m.trim().to_string()
    } else if !settings.image_prompt_model.trim().is_empty() {
        settings.image_prompt_model.trim().to_string()
    } else {
        let st = check_llm_status(&base, api_key).await;
        st.models
            .into_iter()
            .find(|m| !m.to_lowercase().contains("embed"))
            .ok_or_else(|| "프롬프트 변환용 모델을 찾지 못했어요.".to_string())?
    };

    let format_rule = match family {
        "krea2_natural" => "Write ONE vivid, detailed natural-language English photograph/scene description (45-80 words) specifying the exact subject, appearance/attire, pose, setting, background details, lighting, and camera mood. Do NOT output sparse Danbooru tags or 2-word keywords.",
        "anime_tags" => "Write crisp Danbooru-style comma-separated English illustration tags (25-55 words): subject count (e.g. 1girl / 1boy / solo when appropriate), character appearance, outfit, pose, expression, background, lighting, and clean anime composition tags.",
        _ => "Write a vivid comma-separated English SDXL photographic/illustrative prompt (35-65 words): subject details, attire, expression, environment, natural lighting, lens/camera depth, and sharp focus.",
    };

    let safety_rule = if safe_mode {
        "STRICT SFW REQUIREMENT: The output MUST be completely safe-for-work, wholesome, and fully clothed. NEVER include nudity, erotic, lingerie, suggestive, or adult elements. If the input is a cute animal or character (like rabbit/usagi/Chiikawa), depict them innocently as intended."
    } else {
        "Faithfully translate and enrich the user's exact intent without censoring or softening."
    };

    let system_prompt = format!(
        "You are an expert prompt engineer for local AI image generation. Translate Korean or short rough keywords into an optimized English prompt tailored to the target model.\n{format_rule}\n{safety_rule}\nOutput ONLY the raw English prompt on a single line with NO markdown, NO quotes, NO labels, and NO explanations."
    );

    let mut user_prompt = format!(
        "Target image model: {model_name}\nUser input:\n{}\n\nWrite ONLY the single-line optimized English prompt:",
        raw_prompt.trim()
    );
    if llm_model.to_lowercase().contains("qwen3") {
        user_prompt.push_str("\n/no_think");
    }

    let client = stream_http_client();
    let mut req = client.post(format!("{base}/chat/completions")).json(&json!({
        "model": llm_model,
        "messages": [
            { "role": "system", "content": system_prompt },
            { "role": "user", "content": user_prompt }
        ],
        "temperature": 0.45,
        "max_tokens": 200,
        "stream": false
    }));
    if !api_key.is_empty() {
        req = req.bearer_auth(api_key);
    }

    let resp = req
        .send()
        .await
        .map_err(|_| "프롬프트 자동 변환 모델에 연결하지 못했어요.".to_string())?;
    if !resp.status().is_success() {
        return Err("프롬프트 자동 변환 요청에 실패했어요.".to_string());
    }

    let val: Value = resp
        .json()
        .await
        .map_err(|_| "프롬프트 변환 응답을 해석하지 못했어요.".to_string())?;
    let raw_content = val
        .pointer("/choices/0/message/content")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let raw = strip_thinking_tags(raw_content);

    let mut cleaned = raw
        .trim()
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

    if cleaned.len() < 8 {
        return Err("유효한 영어 프롬프트를 만들지 못했어요. 설명을 조금 더 적어주세요.".to_string());
    }

    let recommended_neg = if safe_mode {
        "lowres, bad anatomy, bad hands, text, watermark, signature, blurry, worst quality, low quality, nsfw, nude, naked, explicit, erotic, topless, cleavage, underwear, lingerie, sexually suggestive".to_string()
    } else {
        "lowres, bad anatomy, bad hands, text, watermark, signature, blurry, worst quality, low quality".to_string()
    };

    Ok(crate::models::EnhancedStudioPrompt {
        prompt: cleaned,
        negative_prompt: recommended_neg,
        style_family: family.to_string(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prompt_budget_preserves_contract_and_latest_directive() {
        let system = format!(
            "규칙 <!--STORYCHAT_META -->\n[작품 설정]\n주인공: 지훈\n세계관: {}\n등급: 전체",
            "한글".repeat(6000)
        );
        let result = trim_messages_to_budget(
            vec![
                json!({"role":"system", "content":system}),
                json!({"role":"user", "content":"계속해 줘"}),
            ],
            2000,
        );
        let compact = result[0]["content"].as_str().unwrap();
        assert!(compact.contains("STORYCHAT_META"));
        assert!(compact.contains("주인공: 지훈"));
        assert!(compact.contains("등급: 전체"));
        assert!(estimate_tokens(compact) <= 1100);
        assert_eq!(result[1]["content"], "계속해 줘");
    }

    #[test]
    fn recall_finds_old_promises_in_legacy_messages() {
        let mut history = Vec::new();
        for turn in 1..=10 {
            let content = if turn == 1 {
                "은빛 열쇠를 피아노에 숨겼다"
            } else {
                "파도가 부서졌다"
            };
            let msg: Message = serde_json::from_value(json!({
                "id": turn.to_string(), "bookId": "book", "turnIndex": turn,
                "role": "assistant", "content": content, "choices": [], "createdAt": ""
            }))
            .unwrap();
            history.push(msg);
        }
        let recall = recall_events(&history, "열쇠는 어디 있지?");
        assert!(recall.contains("피아노"));
        assert!(recall.lines().count() <= 4);
        history.remove(0);
        assert!(!recall_events(&history, "열쇠는?").contains("피아노"));
    }
    #[tokio::test]
    async fn http_continues_length_across_utf8_boundaries() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let root = std::env::temp_dir().join(format!("storychat_stream_{}", Uuid::new_v4()));
        let db = crate::Database::init(root.clone()).unwrap();
        let mut settings = db.get_settings().unwrap();
        settings.llm_base_url = format!("http://{}/v1", listener.local_addr().unwrap());
        let prose = "파도가 일었다. ".repeat(300);
        let first = format!("{prose}그녀가 열쇠를 ");
        let server = tokio::spawn(async move {
            for (chunk, reason) in [(first, "length"), ("꺼냈다.".to_string(), "stop")] {
                let (mut socket, _) = listener.accept().await.unwrap();
                let mut bytes = vec![0; 32000];
                let n = socket.read(&mut bytes).await.unwrap();
                assert!(n > 0);
                let data = json!({"choices":[{"delta":{"content":chunk},"finish_reason":reason}]});
                let body = format!("data: {data}\r\n\r\ndata: [DONE]");
                let header=format!("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\nContent-Length: {}\r\n\r\n",body.len());
                socket.write_all(header.as_bytes()).await.unwrap();
                for b in body.as_bytes().chunks(37) {
                    socket.write_all(b).await.unwrap();
                }
            }
        });
        let mut shown = String::new();
        let result = stream_chat_completions(
            &settings,
            "fixture",
            vec![json!({"role":"user","content":"계속"})],
            0.5,
            true,
            |_, s| shown = s.to_string(),
        )
        .await
        .unwrap();
        server.await.unwrap();
        assert_eq!(result, format!("{prose}그녀가 열쇠를 꺼냈다."));
        assert_eq!(shown, result);
        drop(db);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn first_location_beats_later_mentions() {
        let mut history = Vec::new();
        for (turn, content) in [
            "유나가 은빛 열쇠를 낡은 피아노 안에 숨긴다.",
            "유나가 은빛 열쇠를 금고로 옮겼다.",
        ]
        .iter()
        .enumerate()
        {
            history.push(serde_json::from_value(json!({"id":"1","bookId":"book","role":"user","content":content,"turnIndex":turn,"choices":[],"createdAt":""})).unwrap());
        }
        assert!(recalled_source(&history, "은빛 열쇠를 처음 어디에 숨겼지?")
            .unwrap()
            .contains("피아노"));
        assert!(recalled_source(&history, "은빛 열쇠는 어디에 있지?")
            .unwrap()
            .contains("금고"));
    }

    #[test]
    fn no_story_character_ceiling_or_silent_stream_failure() {
        let text = "유나는 열쇠를 찾아 탑으로 갔다. ".repeat(350);
        let mut part = StreamPart::default();
        part.accept(&format!(
            "data: {}",
            json!({"choices":[{"delta":{"content":text},"finish_reason":null}]})
        ))
        .unwrap();
        assert!(part.more().is_err());
        part.accept(r#"data: {"choices":[{"finish_reason":"length"}]}"#)
            .unwrap();
        assert!(part.more().unwrap());
        let full = continuation(&part.text, "유나는 열쇠를 찾아 탑으로 갔다. 끝났다.");
        assert_eq!(full, format!("{text}끝났다."));
        assert_eq!(extract_story_meta(&full).0, full);
        part.accept(r#"data: {"choices":[{"finish_reason":"stop"}]}"#)
            .unwrap();
        assert!(!part.more().unwrap());
    }

    #[tokio::test]
    #[ignore = "requires a dedicated local llama-server and a GGUF"]
    async fn live_story() {
        use std::time::Instant;
        let root = std::env::temp_dir().join(format!("storychat_live_{}", Uuid::new_v4()));
        let db = crate::Database::init(root.clone()).unwrap();
        let mut settings = db.get_settings().unwrap();
        settings.llm_base_url = "http://127.0.0.1:21488/v1".into();
        settings.llm_model = std::env::var("STORY_MODEL").unwrap();
        settings.llm_api_key.clear();
        settings.performance_preset = "balanced".into();
        let book = db.create_book(serde_json::from_value(json!({
            "title":"등대의 약속","genre":"항구 미스터리","concept":"탐정이 등대에서 사라진 일지를 찾는다. 사건은 현실적이고 앞 장면과 모순되지 않는다.",
            "characters":"유나: 성인 등대지기. 탐정에게 존댓말을 쓴다.","playerName":"지후","artStyle":"watercolor","autoImage":true
        })).unwrap()).unwrap();
        let turns: usize = std::env::var("STORY_TURNS")
            .unwrap_or("1".into())
            .parse()
            .unwrap();
        let long = std::env::var("STORY_LONG").is_ok();
        let mut tags = 0;
        let mut elapsed = Vec::new();
        for i in 0..turns {
            let request = if long {
                "폭풍이 몰아친 밤의 항구와 등대, 유나가 일지를 발견하는 과정과 다음날 아침의 풍경을 한국어로 1200자 이상, 자세한 10개 문단으로 서술해 줘. 본문 마지막 문장에 '비가 그쳤다.'를 써 줘.".to_string()
            } else if i == 0 {
                "유나가 은빛 열쇠를 낡은 피아노 안에 숨긴 뒤 내게 알려 준다. 한국어 두 문장으로 묘사해 줘.".into()
            } else if i + 1 == turns {
                "유나에게 처음 숨겼던 은빛 열쇠의 정확한 위치를 묻는다. 한 문장으로 답해 줘.".into()
            } else {
                format!(
                    "{} 한국어 한두 문장만 써 줘.",
                    [
                        "조명이 흔들린다.",
                        "유나에게 일지의 표지를 묻는다.",
                        "창밖을 살핀다.",
                        "유나의 발소리에 귀를 기울인다.",
                        "쪽지를 펼친다.",
                        "해도에서 섬을 찾는다.",
                        "창문을 닫는다.",
                        "유나에게 약속을 확인한다.",
                        "시계 소리를 듣는다.",
                        "비가 오는지 확인한다."
                    ][i % 10]
                )
            };
            let history = db.list_messages(&book.id).unwrap();
            let now = Instant::now();
            let mut first = None;
            let out = story_turn(&settings, &book, &history, &request, |p| {
                if first.is_none() && !p.full_text.trim().is_empty() {
                    first = Some(now.elapsed().as_millis());
                }
            })
            .await
            .unwrap();
            let n = out.narrative.chars().count();
            let ms = now.elapsed().as_millis();
            elapsed.push(ms);
            if out.meta.scene_key.is_some() {
                tags += 1
            }
            println!("turn={} first_ms={first:?} total_ms={ms} chars={n} choices={} meta={} piano={} end={:?}",i+1,out.meta.choices.len(),out.meta.scene_key.is_some(),out.narrative.contains("피아노"),suffix_chars(&out.narrative,55));
            assert!(n > 0 && !out.narrative.contains("STORYCHAT_META"));
            if turns >= 20 && i + 1 == turns {
                assert!(out.narrative.contains("피아노"), "first location missing");
            }
            if long {
                println!("requested_ending={} han_count={}",out.narrative.trim().ends_with("비가 그쳤다."),out.narrative.chars().filter(|c| ('\u{3400}'..='\u{9fff}').contains(c)).count());
                assert!(n > 502);
            }

            db.insert_message(
                &book.id,
                "user",
                &request,
                None,
                None,
                None,
                &[],
                2 * i as i64,
                None,
            )
            .unwrap();
            db.insert_message(
                &book.id,
                "assistant",
                &out.narrative,
                None,
                None,
                None,
                &out.meta.choices,
                2 * i as i64 + 1,
                Some(&out.meta),
            )
            .unwrap();
            assert_eq!(
                db.list_messages(&book.id).unwrap().last().unwrap().content,
                out.narrative
            );
        }
        elapsed.sort();
        let median = (elapsed[(turns-1)/2] + elapsed[turns/2]) as f64 / 2.0;
        println!("model={} tags={tags}/{turns} median_ms={median}", settings.llm_model);
        drop(db);
        std::fs::remove_dir_all(root).unwrap();
    }
}
