use crate::models::{
    AgyStatus, AppSettings, Book, CharacterProfile, ChatStreamPayload, ImageProgressPayload,
    LibraryImage, Message, StoryIdea, ThemeSuggestion, WorkStreamPayload,
};
use regex::Regex;
use serde::Deserialize;
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::SystemTime;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use uuid::Uuid;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

fn configure_cmd(cmd: &mut Command) {
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
}

pub async fn check_agy_status(agy_path: &str) -> AgyStatus {
    let bin = if agy_path.trim().is_empty() {
        "agy"
    } else {
        agy_path.trim()
    };

    let mut cmd = Command::new(bin);
    cmd.arg("--help")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    configure_cmd(&mut cmd);

    match cmd.output().await {
        Ok(out) => {
            let combined = format!(
                "{}{}",
                String::from_utf8_lossy(&out.stdout),
                String::from_utf8_lossy(&out.stderr)
            );
            if combined.contains("agy") || out.status.success() {
                AgyStatus {
                    available: true,
                    agy_path: bin.to_string(),
                    message: "이야기를 시작할 준비가 되었어요.".to_string(),
                }
            } else {
                AgyStatus {
                    available: false,
                    agy_path: bin.to_string(),
                    message: "이야기 작가와 연결이 잠시 끊어졌어요. 설정을 확인해 주세요.".to_string(),
                }
            }
        }
        Err(_) => AgyStatus {
            available: false,
            agy_path: bin.to_string(),
            message: "이야기 작가를 찾을 수 없어요. 설정에서 연결을 확인해 주세요.".to_string(),
        },
    }
}

#[derive(Debug, Default, Deserialize)]
pub struct StoryMeta {
    #[serde(default)]
    pub scene_title: Option<String>,
    #[serde(default)]
    pub mood: Option<String>,
    #[serde(default)]
    pub should_generate_image: bool,
    #[serde(default)]
    pub image_prompt: Option<String>,
    #[serde(default)]
    pub choices: Vec<String>,
}

pub struct AgyChatOutput {
    pub narrative: String,
    pub meta: StoryMeta,
    pub conversation_id: Option<String>,
}

fn parse_story_meta_resilient(json_str: &str) -> StoryMeta {
    if let Ok(meta) = serde_json::from_str::<StoryMeta>(json_str) {
        return meta;
    }
    let flattened = json_str.replace('\r', " ").replace('\n', " ");
    if let Ok(meta) = serde_json::from_str::<StoryMeta>(&flattened) {
        return meta;
    }

    // Regex field-level fallback so image_prompt / scene_title are never lost on malformed JSON
    let mut meta = StoryMeta {
        should_generate_image: true,
        ..StoryMeta::default()
    };
    let extract_str = |key: &str| -> Option<String> {
        let pat = format!(r#""{}"\s*:\s*"((?:[^"\\]|\\.)*)""#, key);
        Regex::new(&pat)
            .ok()
            .and_then(|r| r.captures(&flattened))
            .and_then(|c| c.get(1))
            .map(|m| {
                m.as_str()
                    .replace("\\\"", "\"")
                    .replace("\\n", " ")
                    .trim()
                    .to_string()
            })
            .filter(|s| !s.is_empty())
    };
    meta.scene_title = extract_str("scene_title");
    meta.mood = extract_str("mood");
    meta.image_prompt = extract_str("image_prompt");
    meta
}

pub fn extract_story_meta(raw: &str) -> (String, StoryMeta) {
    // Look for <!--STORYCHAT_META ... --> block
    let re = Regex::new(r"(?s)<!--\s*STORYCHAT_META\s*(\{.*?\})\s*-->").unwrap();
    if let Some(caps) = re.captures(raw) {
        let json_str = caps.get(1).map(|m| m.as_str()).unwrap_or("{}");
        let meta = parse_story_meta_resilient(json_str);
        let cleaned = re.replace_all(raw, "").trim().to_string();
        return (cleaned, meta);
    }

    // Fallback: look for fenced ```storychat-meta ... ``` block
    let fence_re = Regex::new(r"(?s)```storychat-meta\s*(\{.*?\})\s*```").unwrap();
    if let Some(caps) = fence_re.captures(raw) {
        let json_str = caps.get(1).map(|m| m.as_str()).unwrap_or("{}");
        let meta = parse_story_meta_resilient(json_str);
        let cleaned = fence_re.replace_all(raw, "").trim().to_string();
        return (cleaned, meta);
    }

    (raw.trim().to_string(), StoryMeta::default())
}

pub fn strip_partial_meta_for_display(text: &str) -> String {
    if let Some(idx) = text.find("<!--STORYCHAT_META") {
        return text[..idx].trim_end().to_string();
    }
    if let Some(idx) = text.find("<!-- STORYCHAT_META") {
        return text[..idx].trim_end().to_string();
    }
    if let Some(idx) = text.find("```storychat-meta") {
        return text[..idx].trim_end().to_string();
    }
    text.to_string()
}

fn player_gender_story_rule(gender: &str) -> &'static str {
    match gender.trim() {
        "male" => "남성 — 플레이어(주인공)는 반드시 남성 시점으로 서술하세요. 로맨스·유혹·긴장감 있는 이성 관계는 특별한 설정이 없는 한 매력적인 여성 등장인물들 중심으로 전개하세요. 주인공을 여성으로 가정하거나 남성 캐릭터를 유혹하는 여성향 구도로 쓰지 마세요.",
        "female" => "여성 — 플레이어(주인공)는 반드시 여성 시점으로 서술하세요. 로맨스·긴장감 있는 관계 구도를 여성 주인공 시점에 맞게 자연스럽게 전개하세요.",
        "other" => "기타/중성 — 플레이어(주인공) 성별을 특정 이분법으로 고정하지 말고 세계관에 맞게 자연스럽게 서술하세요.",
        _ => "지정 없음 (세계관과 대화 흐름에 맞춰 자연스럽게 서술)",
    }
}

pub fn build_chat_prompt(book: &Book, user_input: &str, is_first_turn: bool, is_opening: bool) -> String {
    let adult_image_rule = if book.is_adult {
        "- 이 책은 19+ 성인 작품입니다. 이야기 전개와 image_prompt 모두 동화처럼 순화하지 말고, 장르와 장면에 어울리는 성숙하고 생생한 연출을 자연스럽게 묘사하세요. 단, 장면에 없는 어두운 조명·붉은 색감·피/상처 등을 억지로 넣지 말고 현재 장면의 시간대·장소·색감(밝은 낮, 실내 자연광, 푸른 밤 등)을 충실히 반영하세요."
    } else {
        "- 전체 이용가 작품이므로 지나치게 잔인하거나 선정적인 묘사는 피하고 품격 있게 표현하세요."
    };

    let meta_contract = format!(
        r#"
응답의 맨 마지막 줄에는 반드시 아래 형식의 숨김 메타데이터 블록 1개를 정확히 덧붙이세요 (JSON 문법 준수, 줄바꿈 없이 한 줄 JSON):
<!--STORYCHAT_META {{"scene_title":"현재 장면의 짧은 한국어 제목","mood":"장면 분위기 1~2단어","should_generate_image":true,"image_prompt":"Detailed English visual illustration prompt depicting this exact scene, characters, lighting, composition, matching the book art style, no text or watermarks","choices":["플레이어가 선택할 수 있는 행동 1","행동 2","행동 3"]}} -->

규칙:
- 이야기 본문은 한국어로 몰입감 있고 생생하게 서술하세요. (도구 호출이나 파일 작업은 절대 하지 마세요. 오직 이야기 텍스트와 메타데이터 블록만 출력하세요.)
- **플레이어('나') 중심 시점 규칙 (절대 준수)**:
  1) 이 이야기의 유일한 주인공은 채팅을 입력하는 **플레이어 본인('나' / '당신')**입니다.
  2) `[주요 등장인물]` 목록의 인물들은 모두 **플레이어('나')와 직접 대화하고 상호작용하는 상대역/조연**입니다.
  3) **등장인물들끼리만 대화하며 플레이어를 소외시키지 마세요.** 매 장면의 중심에는 항상 플레이어('나')가 있어야 하며, 등장인물은 플레이어를 바라보고 플레이어의 직전 행동·대사에 직접 반응하며 말을 걸어야 합니다.
  4) 플레이어를 대신할 **별도의 제3자 주인공 캐릭터를 새로 만들어내거나, 턴마다 설정에 없는 뜬금없는 인물로 교체하지 마세요.** 반드시 `[현재 등장인물 목록]`의 인물들을 일관되게 유지하세요.
  5) 서술은 플레이어 시점(`당신은 ~` 등 2인칭 또는 플레이어 중심 시점)으로 쓰되, **플레이어의 대사(`나: "..."`)를 AI가 임의로 지어내어 대신 말하지 마세요.**
- **서술과 대사 분리 형식 (매우 중요)**:
  1) 배경 묘사, 분위기, 인물의 행동 같은 서술은 일반 문단으로 작성하세요.
  2) 캐릭터가 소리 내어 말하는 대사는 반드시 단독 줄에 `캐릭터이름: "대사 내용"` 형식으로 작성하세요. (예: `엘레나: "이 시계는 자정이 되면 거꾸로 돌아요."`)
  3) 한 줄 안에 서술과 대사를 섞지 말고 줄바꿈으로 깔끔하게 구분하세요.
- should_generate_image는 매 장면마다 이미지가 누락되지 않도록 항상 true로 설정하세요.
- image_prompt는 현재 장면의 인물 표정·행동·구도·배경·자연스러운 조명만 생생하게 묘사하는 영어 프롬프트로 작성하세요. **화풍(실사/애니/수채화/유화 등)은 이 책의 고정 화풍이 일괄 적용되므로 턴마다 임의로 다른 화풍을 지어내지 마세요.** (큰따옴표 내부에 따옴표를 넣지 마세요.)
{adult_image_rule}
- choices는 플레이어('나')가 바로 클릭해 이어갈 수 있는 흥미로운 다음 행동·대사 3개를 서로 다른 분위기(적극적 행동 / 대화·감정 / 의외의 선택)로 간결하게 제안하세요.
"#
    );

    if is_first_turn {
        let user_directive = if is_opening {
            "이야기의 매혹적인 첫 장면을 열어 주세요. 세계관과 분위기를 감각적으로 보여주고, 플레이어가 이야기에 뛰어들 수 있도록 상황을 제시해 주세요. (첫 장면이므로 should_generate_image는 반드시 true로 설정하세요.)".to_string()
        } else {
            format!("플레이어의 첫 행동/대사:\n{user_input}")
        };

        format!(
            r#"당신은 인터랙티브 스토리북 '{title}'의 전속 스토리텔러이자 게임 마스터입니다.
사용자와 대화를 주고받으며 살아있는 이야기를 함께 전개해 나갑니다.

[Book 설정집]
- 제목: {title}
- 부제: {subtitle}
- 장르: {genre}
- 핵심 컨셉 및 세계관:
{concept}
- 주요 등장인물:
{characters}
- 일러스트 화풍: {art_style}
- 서술 톤 & 문체: {narrator_tone}
- 주인공(플레이어) 성별: {player_gender_rule}
- 연령 등급: {rating_label}

{meta_contract}

{user_directive}"#,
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
            player_gender_rule = player_gender_story_rule(&book.player_gender),
            rating_label = if book.is_adult {
                "19+ 성인 등급 (성숙한 주제, 강렬한 갈등·느와르·로맨스 감정선 허용)"
            } else {
                "전체 이용가"
            },
            meta_contract = meta_contract,
            user_directive = user_directive
        )
    } else {
        let rating_note = if book.is_adult {
            "19+ 성인 작품 (장르와 장면에 맞는 성숙하고 생생한 연출 허용)"
        } else {
            "전체 이용가"
        };
        let characters_block = if book.characters.trim().is_empty() {
            "이야기 전개에 맞춰 자연스럽게 등장".to_string()
        } else {
            book.characters.trim().to_string()
        };
        format!(
            r#"[플레이어의 행동/대사]
{user_input}

[최신 Book 설정 및 등장인물 — 수정된 내용이 있다면 이전 대화보다 반드시 이 최신 설정을 최우선으로 반영하세요]
- 제목: {title} ({genre})
- 핵심 컨셉: {concept}
- 현재 등장인물 목록:
{characters}
- 문체: {narrator_tone}
- 화풍: {art_style}
- 주인공(플레이어) 성별: {player_gender_rule}
- 연령 등급: {rating_note}

[진행 지침]
1. 위 [최신 Book 설정 및 등장인물]을 기준으로 플레이어('나')의 직전 행동/대사에 등장인물이 직접 반응하도록 이야기를 이어가세요.
2. 등장인물들끼리만 따로 대화하거나 플레이어를 배제하지 말고, 반드시 플레이어('나')가 대화와 사건의 중심 주체가 되게 하세요.
3. 설정된 [현재 등장인물 목록]의 인물·이름·성별·역할·외형을 일관되게 유지하세요. 턴마다 임의로 인물을 교체하거나 제3의 주인공을 넣지 마세요.
4. 도구를 호출하지 말고 이야기 텍스트와 메타데이터 블록만 출력하세요.
{meta_contract}"#,
            user_input = user_input,
            title = book.title,
            genre = book.genre,
            concept = book.concept,
            characters = characters_block,
            narrator_tone = book.narrator_tone,
            art_style = book.art_style,
            player_gender_rule = player_gender_story_rule(&book.player_gender),
            rating_note = rating_note,
            meta_contract = meta_contract
        )
    }
}

pub async fn run_story_chat_turn(
    app: &AppHandle,
    settings: &AppSettings,
    book: &Book,
    prompt: &str,
) -> Result<AgyChatOutput, String> {
    let bin = if settings.agy_path.trim().is_empty() {
        "agy"
    } else {
        settings.agy_path.trim()
    };

    let mut cmd = Command::new(bin);
    cmd.arg("-p")
        .arg(prompt)
        .arg("--output-format")
        .arg("stream-json")
        .arg("--mode")
        .arg("auto")
        .arg("--disable-slash-commands")
        .arg("--print-timeout")
        .arg("180s");

    if let Some(conv_id) = &book.agy_conversation_id {
        if !conv_id.trim().is_empty() {
            cmd.arg("--conversation").arg(conv_id.trim());
        }
    }

    let model = book
        .agy_model
        .as_deref()
        .filter(|m| !m.trim().is_empty())
        .or_else(|| {
            if settings.default_model.trim().is_empty() {
                None
            } else {
                Some(settings.default_model.trim())
            }
        });
    if let Some(m) = model {
        cmd.arg("--model").arg(m);
    }

    if !settings.default_effort.trim().is_empty() {
        cmd.arg("--effort").arg(settings.default_effort.trim());
    }

    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());
    configure_cmd(&mut cmd);

    let mut child = cmd
        .spawn()
        .map_err(|_| "AI 작가를 시작할 수 없어요. 설정에서 연결 상태를 확인해 주세요.".to_string())?;

    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "Failed to capture agy stdout".to_string())?;
    let stderr = child
        .stderr
        .take()
        .ok_or_else(|| "Failed to capture agy stderr".to_string())?;

    let stderr_handle = tokio::spawn(async move {
        let mut reader = BufReader::new(stderr).lines();
        let mut buf = String::new();
        while let Ok(Some(line)) = reader.next_line().await {
            buf.push_str(&line);
            buf.push('\n');
        }
        buf
    });

    let mut reader = BufReader::new(stdout).lines();
    let mut accumulated = String::new();
    let mut conversation_id: Option<String> = book.agy_conversation_id.clone();
    let mut final_response: Option<String> = None;

    let _ = app.emit(
        "chat-stream",
        ChatStreamPayload {
            book_id: book.id.clone(),
            delta: String::new(),
            full_text: String::new(),
            status: "started".to_string(),
        },
    );

    while let Ok(Some(line)) = reader.next_line().await {
        let trimmed = line.trim();
        if trimmed.is_empty() || !trimmed.starts_with('{') {
            continue;
        }
        let Ok(val) = serde_json::from_str::<Value>(trimmed) else {
            continue;
        };

        let event_type = val.get("event").and_then(|v| v.as_str()).unwrap_or("");
        match event_type {
            "init" => {
                if let Some(cid) = val.get("conversation_id").and_then(|v| v.as_str()) {
                    conversation_id = Some(cid.to_string());
                }
            }
            "step_update" => {
                if let Some(su) = val.get("step_update") {
                    if let Some(cid) = su.get("conversation_id").and_then(|v| v.as_str()) {
                        conversation_id = Some(cid.to_string());
                    }
                    let step_type = su.get("step_type").and_then(|v| v.as_str()).unwrap_or("");
                    if step_type == "agent_response" {
                        if let Some(delta) = su.get("text_delta").and_then(|v| v.as_str()) {
                            accumulated.push_str(delta);
                            let display_text = strip_partial_meta_for_display(&accumulated);
                            let _ = app.emit(
                                "chat-stream",
                                ChatStreamPayload {
                                    book_id: book.id.clone(),
                                    delta: delta.to_string(),
                                    full_text: display_text,
                                    status: "streaming".to_string(),
                                },
                            );
                        }
                    }
                }
            }
            "result" => {
                if let Some(res) = val.get("result") {
                    if let Some(cid) = res.get("conversation_id").and_then(|v| v.as_str()) {
                        conversation_id = Some(cid.to_string());
                    }
                    if let Some(resp) = res.get("response").and_then(|v| v.as_str()) {
                        final_response = Some(resp.to_string());
                    }
                    if let Some(status) = res.get("status").and_then(|v| v.as_str()) {
                        if status != "SUCCESS" {
                            let err_msg = res
                                .get("error")
                                .and_then(|v| v.as_str())
                                .unwrap_or("응답을 생성하지 못했어요.");
                            return Err(format!("이야기를 이어가는 중 문제가 생겼어요: {err_msg}"));
                        }
                    }
                }
            }
            _ => {}
        }
    }

    let status = child
        .wait()
        .await
        .map_err(|e| format!("Failed waiting for agy CLI: {e}"))?;
    let stderr_text = stderr_handle.await.unwrap_or_default();

    let raw_text = final_response
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(accumulated);

    if !status.success() && raw_text.trim().is_empty() {
        return Err(format!(
            "이야기 응답이 잠시 중단되었어요. 다시 시도해 주세요. ({})",
            stderr_text.trim()
        ));
    }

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
        conversation_id,
    })
}

pub fn build_regenerate_prompt(book: &Book, last_user_input: Option<&str>) -> String {
    let base_prompt = match last_user_input {
        Some(u) if !u.trim().is_empty() => format!(
            "방금 직전의 당신 응답을 완전히 새롭게 다시 써 주세요. 플레이어의 직전 행동/대사(\"{}\")에 대한 다른 시선·다른 대사·더 생생한 전개로 다시 응답해 주세요.",
            u.trim()
        ),
        _ => "방금 직전의 첫 장면을 완전히 새로운 분위기와 다른 구도로 다시 열어 주세요.".to_string(),
    };
    build_chat_prompt(book, &base_prompt, false, false)
}

pub async fn generate_fresh_choices(
    settings: &AppSettings,
    book: &Book,
    recent_messages: &[Message],
    previous_choices: &[String],
) -> Result<Vec<String>, String> {
    let bin = if settings.agy_path.trim().is_empty() {
        "agy"
    } else {
        settings.agy_path.trim()
    };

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
이전 추천 선택지({prev_list})와는 완전히 겹치지 않는 새로운 방향(1: 대담한 행동, 2: 감성적·날카로운 대사, 3: 예상 밖의 관찰이나 반전 행동)으로 작성하세요.

[최신 등장인물 설정]
{characters}

[최근 이야기 흐름]
{context}

규칙:
- 도구 호출 금지.
- 반드시 순수 JSON 문자열 배열만 한 줄로 출력하세요. 다른 설명이나 마크다운 코드블록 금지.
예시: ["선택지 1", "선택지 2", "선택지 3"]"#,
        title = book.title,
        genre = book.genre,
        rating_hint = rating_hint,
        prev_list = prev_list,
        characters = characters_block,
        context = context
    );

    let mut cmd = Command::new(bin);
    cmd.arg("-p")
        .arg(&prompt)
        .arg("--output-format")
        .arg("stream-json")
        .arg("--mode")
        .arg("auto")
        .arg("--disable-slash-commands")
        .arg("--effort")
        .arg("low")
        .arg("--print-timeout")
        .arg("60s");

    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());
    configure_cmd(&mut cmd);

    let output = cmd
        .output()
        .await
        .map_err(|_| "추천 선택지를 새로 불러오지 못했어요.".to_string())?;

    let stdout_str = String::from_utf8_lossy(&output.stdout);
    let mut final_text = String::new();
    for line in stdout_str.lines() {
        let trimmed = line.trim();
        if !trimmed.starts_with('{') {
            continue;
        }
        if let Ok(val) = serde_json::from_str::<Value>(trimmed) {
            if val.get("event").and_then(|v| v.as_str()) == Some("result") {
                if let Some(resp) = val
                    .get("result")
                    .and_then(|r| r.get("response"))
                    .and_then(|v| v.as_str())
                {
                    final_text = resp.to_string();
                }
            }
        }
    }

    let arr_re = Regex::new(r"(?s)\[.*\]").unwrap();
    let json_candidate = arr_re
        .find(&final_text)
        .map(|m| m.as_str())
        .unwrap_or(final_text.trim());

    let parsed: Vec<String> = serde_json::from_str(json_candidate)
        .map_err(|_| "추천 선택지 형식을 읽지 못했어요. 다시 시도해 주세요.".to_string())?;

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

/// Gemini Story Memory Keeper: distills accumulated plot events, promises, locations,
/// and character relationship shifts into a concise Korean memory sheet for local chat models.
pub async fn summarize_story_memory(
    settings: &AppSettings,
    book: &Book,
    recent_messages: &[Message],
) -> Result<String, String> {
    let mut transcript = String::new();
    let start = recent_messages.len().saturating_sub(12);
    for m in &recent_messages[start..] {
        if m.role != "user" && m.role != "assistant" {
            continue;
        }
        let who = if m.role == "user" { "주인공(나)" } else { "이야기" };
        transcript.push_str(&format!("[{}]\n{}\n\n", who, m.content));
    }
    if transcript.trim().is_empty() {
        return Err("요약할 대화가 없어요.".to_string());
    }

    let prev_memory = if book.story_memory.trim().is_empty() {
        "(없음)".to_string()
    } else {
        book.story_memory.trim().to_string()
    };

    let prompt = format!(
        r#"당신은 인터랙티브 스토리 '{title}' ({genre})의 장기 기억 서기입니다.
[이전 누적 기억 노트]와 [최근 전개 내용]을 통합하여, 앞으로의 대화에서 절대 잊지 말아야 할 핵심 사실만 간결한 한국어 불릿 노트로 갱신해 주세요.

[이전 누적 기억 노트]
{prev_memory}

[최근 전개 내용]
{transcript}

규칙:
- 도구 호출 금지.
- 오직 순수 한국어 불릿(`- ...`) 5~8줄만 출력하세요. 제목이나 인사말, 마크다운 코드블록 금지.
- 다음 정보를 객관적이고 담백한 문장으로 요약하세요: 현재 장소·시간대, 주요 사건 흐름, 인물별 호감도/감정 상태 변화, 서로 한 약속이나 아직 해결되지 않은 복선.
- 선정적이거나 폭력적인 세부 묘사는 절대 그대로 옮기지 말고, 감정적·사건적 맥락("두 사람의 관계가 한층 가까워짐", "비밀을 공유함" 등)으로 중립적이고 간결하게 정리하세요."#,
        title = book.title,
        genre = book.genre,
        prev_memory = prev_memory,
        transcript = transcript,
    );

    let raw = run_agy_json_prompt(settings, &prompt).await?;
    let cleaned = raw
        .lines()
        .map(|l| l.trim())
        .filter(|l| !l.is_empty() && !l.starts_with("```"))
        .take(10)
        .collect::<Vec<_>>()
        .join("\n")
        .trim()
        .to_string();

    if cleaned.chars().count() < 15 {
        return Err("기억 요약 결과가 비어 있어요.".to_string());
    }
    Ok(cleaned)
}

async fn run_agy_json_prompt(settings: &AppSettings, prompt: &str) -> Result<String, String> {
    let bin = if settings.agy_path.trim().is_empty() {
        "agy"
    } else {
        settings.agy_path.trim()
    };

    let mut cmd = Command::new(bin);
    cmd.arg("-p")
        .arg(prompt)
        .arg("--output-format")
        .arg("stream-json")
        .arg("--mode")
        .arg("auto")
        .arg("--disable-slash-commands")
        .arg("--effort")
        .arg("low")
        .arg("--print-timeout")
        .arg("90s");

    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());
    configure_cmd(&mut cmd);

    let output = cmd
        .output()
        .await
        .map_err(|_| "AI 추천을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.".to_string())?;

    let stdout_str = String::from_utf8_lossy(&output.stdout);
    let mut final_text = String::new();
    for line in stdout_str.lines() {
        let trimmed = line.trim();
        if !trimmed.starts_with('{') {
            continue;
        }
        if let Ok(val) = serde_json::from_str::<Value>(trimmed) {
            if val.get("event").and_then(|v| v.as_str()) == Some("result") {
                if let Some(resp) = val
                    .get("result")
                    .and_then(|r| r.get("response"))
                    .and_then(|v| v.as_str())
                {
                    final_text = resp.to_string();
                }
            }
        }
    }

    if final_text.trim().is_empty() {
        return Err("AI 응답이 비어 있어요. 다시 시도해 주세요.".to_string());
    }
    Ok(final_text)
}

pub async fn generate_random_themes(
    settings: &AppSettings,
    is_adult: bool,
) -> Result<Vec<ThemeSuggestion>, String> {
    let seed = Uuid::new_v4().to_string();
    let mood_hint = if is_adult {
        "19+ 성인 취향의 다크 로맨스, 퇴폐 판타지, 하드보일드 범죄 느와르, 위험한 궁정 스캔들, 심리 스릴러, 집착·금기 로맨스 등 강렬하고 매혹적인 성인 테마들을 포함해 주세요."
    } else {
        "판타지, SF, 로맨스, 미스터리, 동화, 현대 드라마, 무협, 스릴러 등 서로 겹치지 않는 매력적이고 참신한 테마들을 골고루 섞어 주세요."
    };

    let prompt = format!(
        r#"인터랙티브 AI 스토리북에 쓰일 신선한 스토리 테마 6개를 랜덤으로 추천해 주세요. (랜덤 시드: {seed})
{mood_hint}

규칙:
- 도구 호출 금지.
- 반드시 순수 JSON 배열만 출력하세요. 마크다운 코드블록(```)이나 다른 설명 금지.
- 각 항목은 {{"name":"짧고 매력적인 테마명 (4~12자)","tagline":"이 테마의 매력을 한 줄로 (15~32자)"}} 형식.
- 한국어로 작성하세요."#,
        seed = seed,
        mood_hint = mood_hint
    );

    let raw = run_agy_json_prompt(settings, &prompt).await?;
    let arr_re = Regex::new(r"(?s)\[.*\]").unwrap();
    let json_candidate = arr_re
        .find(&raw)
        .map(|m| m.as_str())
        .unwrap_or(raw.trim());

    let parsed: Vec<ThemeSuggestion> = serde_json::from_str(json_candidate)
        .map_err(|_| "추천 테마를 읽는 중 오류가 발생했어요. 다시 시도해 주세요.".to_string())?;

    if parsed.is_empty() {
        return Err("추천 테마를 만들지 못했어요.".to_string());
    }
    Ok(parsed.into_iter().take(6).collect())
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
            "현실 기반 현대 19+ 로맨스입니다! 마법·초능력·시간여행·이세계·괴물·거대한 음모나 범죄 같은 비현실적/무거운 설정을 절대 넣지 마세요. 실제로 우리 주변(카페, 직장, 캠퍼스, 자취방, 이웃집, 여행지 등)에서 벌어질 법한 현실적이고 친근하면서도 아슬아슬한 설렘과 관능적인 텐션이 느껴지는 일상 로맨스로 부담 없이 매력 있게 구성하세요."
        } else {
            "현실 기반 일상·현대 스토리입니다! 마법·초능력·시간여행·이세계·괴물·거대한 음모 같은 판타지나 과장된 설정을 절대 넣지 마세요. 실제로 우리 주변(동네 카페, 직장, 대학교 캠퍼스, 바닷가 게스트하우스, 이웃집 등)에서 일어날 법한 소소하고 담백하며 공감 가는 인간관계와 따뜻한 에피소드로 편안하게 몰입할 수 있게 구성하세요."
        }
    } else if is_adult {
        "19+ 성인 장르 작품입니다. 성숙하고 매혹적인 텐션과 입체적인 캐릭터 설정으로 작성하되, 3편 모두 똑같이 무겁거나 암울하지 않게 1편은 비교적 가볍고 유쾌하거나 설레는 톤으로, 나머지는 각기 다른 매력의 분위기로 균형 있게 구성하세요."
    } else {
        "선택한 장르의 매력을 살리되, 너무 거창하거나 난해한 설정에 치우치지 않도록 3편 중 최소 1편은 가볍고 친근하게 시작할 수 있는 담백한 분위기로 구성하세요."
    };
    let gender_hint = match player_gender.trim() {
        "male" => "\n[필수 주인공 성별 규칙] 플레이어(주인공)는 반드시 **남성**입니다! 로맨스·유혹·긴장감 있는 주요 상대 등장인물은 매력적인 **여성 캐릭터들** 중심으로 구성하세요. 주인공을 여성으로 설정하거나 남성 캐릭터들을 유혹하는 여성향/BL 구도는 절대 금지합니다.",
        "female" => "\n[필수 주인공 성별 규칙] 플레이어(주인공)는 반드시 **여성**입니다! 여성 주인공 시점에 몰입할 수 있도록 주요 상대 등장인물과 관계 구도를 자연스럽게 구성하세요.",
        _ => "",
    };

    let prompt = format!(
        r#"사용자가 선택한 카테고리 「{theme}」 안에서, 서로 분위기와 상황이 다른 매력적인 인터랙티브 스토리 3편을 랜덤으로 구상해 주세요. (랜덤 시드: {seed})
{tone_hint}{gender_hint}
진부하거나 지나치게 거창한 설정을 피하고, 읽자마자 자연스럽게 첫 대화를 건네 보고 싶어지는 현실감 있고 매력적인 도입부와 관계성을 만들어 주세요.

규칙:
- 도구 호출 금지.
- **주인공('나') 시점 규칙 (매우 중요)**: 이 이야기의 주인공은 항상 플레이어 본인('당신'/'나')입니다!
  - "concept"은 반드시 제3자 이름이 아니라 플레이어 본인 시점("당신은 ~")으로 시작 상황을 서술하세요.
  - "characters"에는 플레이어 본인을 넣지 말고, **플레이어('당신')와 직접 대화하고 교감할 상대/조연 등장인물 2~3명만** 적으세요. 플레이어를 대신할 별도의 주인공 캐릭터를 넣지 마세요.
- 반드시 순수 JSON 배열만 출력하세요. 마크다운 코드블록(```)이나 추가 설명 금지.
- 각 객체는 정확히 아래 7개 키를 포함해야 합니다:
  - "title": 매력적이고 자연스러운 한국어 책 제목
  - "subtitle": 부담 없이 흥미를 끄는 한 줄 소개 (한국어)
  - "genre": 세부 장르명 (한국어, 예: {theme})
  - "concept": 배경, 플레이어('당신')의 상황, 이야기가 시작되는 자연스러운 계기를 담은 3~4문장 (한국어)
  - "characters": 플레이어('당신')와 마주할 주요 등장인물 2~3명 ("- 이름 (여성): 역할과 매력" 또는 "- 이름 (남성): 역할과 매력" 형식으로 성별 포함, 줄바꿈은 \n 사용)
  - "artStyle": 이 이야기에 가장 어울리는 상세한 영어 일러스트 화풍 프롬프트 (일상/현대물은 맑은 자연광·따뜻한 실내 조명 등 현실적이고 산뜻한 톤으로, 색감이 단조롭게 붉거나 어둡지 않게 작성)
  - "narratorTone": 이 이야기에 어울리는 문체 설명 (한국어)"#,
        theme = theme.trim(),
        seed = seed,
        tone_hint = tone_hint,
        gender_hint = gender_hint
    );

    let raw = run_agy_json_prompt(settings, &prompt).await?;
    let arr_re = Regex::new(r"(?s)\[.*\]").unwrap();
    let json_candidate = arr_re
        .find(&raw)
        .map(|m| m.as_str())
        .unwrap_or(raw.trim());

    let parsed: Vec<StoryIdea> = serde_json::from_str(json_candidate)
        .map_err(|_| "추천 스토리 구성을 읽는 중 오류가 발생했어요. 다시 시도해 주세요.".to_string())?;

    if parsed.is_empty() {
        return Err("추천 스토리를 만들지 못했어요.".to_string());
    }
    Ok(parsed.into_iter().take(3).collect())
}

fn find_image_paths_in_text(text: &str) -> Vec<PathBuf> {
    let mut results = Vec::new();
    // Windows absolute paths ending in image extension
    let win_re = Regex::new(r#"[A-Za-z]:\\[^\r\n"'<>|*?\]]+\.(?:png|jpg|jpeg|webp)"#).unwrap();
    for m in win_re.find_iter(text) {
        let p = PathBuf::from(m.as_str().trim());
        if p.exists() && p.is_file() {
            results.push(p);
        }
    }
    // Forward-slash Windows or Unix paths
    let slash_re = Regex::new(r#"(?:[A-Za-z]:)?/[^\r\n"'<>|*?\]]+\.(?:png|jpg|jpeg|webp)"#).unwrap();
    for m in slash_re.find_iter(text) {
        let raw = m.as_str().trim().trim_start_matches("file:///");
        let p = PathBuf::from(raw);
        if p.exists() && p.is_file() && !results.contains(&p) {
            results.push(p);
        }
    }
    results
}

fn find_newest_image_in_dir(dir: &Path) -> Option<PathBuf> {
    if !dir.exists() {
        return None;
    }
    let mut best: Option<(SystemTime, PathBuf)> = None;
    let Ok(entries) = fs::read_dir(dir) else {
        return None;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_file() {
            let ext = path
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("")
                .to_lowercase();
            if matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "webp") {
                if let Ok(meta) = entry.metadata() {
                    if let Ok(modified) = meta.modified() {
                        if best.as_ref().map(|(t, _)| modified > *t).unwrap_or(true) {
                            best = Some((modified, path));
                        }
                    }
                }
            }
        }
    }
    best.map(|(_, p)| p)
}

pub async fn generate_character_visual_design(
    settings: &AppSettings,
    book: &Book,
    character: &CharacterProfile,
) -> Result<String, String> {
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
- Do NOT call any tools. Output ONLY ONE single line of comma-separated English physical appearance tags (18 to 32 words max).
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

    let raw = run_agy_json_prompt(settings, &prompt).await?;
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
        return Err("캐릭터 외형 디자인을 정리하지 못했어요. 다시 시도해 주세요.".to_string());
    }
    Ok(cleaned)
}

pub async fn generate_image_via_agy(
    app: &AppHandle,
    settings: &AppSettings,
    book: &Book,
    message_id: Option<&str>,
    scene_prompt: &str,
    dest_images_dir: &Path,
) -> Result<(String, PathBuf), String> {
    generate_image_via_agy_with_refs(
        app,
        settings,
        book,
        message_id,
        scene_prompt,
        dest_images_dir,
        &[],
        "",
        false,
    )
    .await
}

pub async fn generate_image_via_agy_with_refs(
    app: &AppHandle,
    settings: &AppSettings,
    book: &Book,
    message_id: Option<&str>,
    scene_prompt: &str,
    dest_images_dir: &Path,
    reference_images: &[(String, PathBuf)],
    character_identity_block: &str,
    is_avatar_portrait: bool,
) -> Result<(String, PathBuf), String> {
    let bin = if settings.agy_path.trim().is_empty() {
        "agy"
    } else {
        settings.agy_path.trim()
    };

    let _ = app.emit(
        "image-progress",
        ImageProgressPayload {
            book_id: book.id.clone(),
            message_id: message_id.map(|s| s.to_string()),
            status: "generating".to_string(),
            detail: if is_avatar_portrait {
                "캐릭터 프로필 초상화를 그리는 중이에요...".to_string()
            } else {
                "장면에 어울리는 일러스트를 그리는 중이에요...".to_string()
            },
        },
    );

    let rating_art_direction = if book.is_adult {
        "Mature 19+ fine-art visual direction. Stay strictly faithful to the scene's actual lighting, color palette, and mood (do NOT force dark, red, crimson, warm amber, or bloody tones unless explicitly described in the scene). Avoid overly sanitized children's-book styling; render realistic emotion, tension, and atmosphere naturally."
    } else {
        "Clean, expressive illustration strictly matching the scene's actual lighting, color palette, and chosen art style."
    };

    let mut ref_block = String::new();
    if !character_identity_block.trim().is_empty() {
        ref_block.push_str("\nLocked Character Visual Identity (MUST stay strictly consistent — exact hair, eyes, face, outfit, accessories):\n");
        ref_block.push_str(character_identity_block.trim());
        ref_block.push('\n');
    }
    if !reference_images.is_empty() {
        ref_block.push_str("\nVisual Reference Portraits (pass these image files as reference inputs / match these characters' exact face, hair, eyes, and signature design):\n");
        for (name, path) in reference_images {
            ref_block.push_str(&format!("- {}: {}\n", name, path.display()));
        }
    }

    let framing_instruction = if is_avatar_portrait {
        "Create ONE crisp 1:1 square character profile portrait (bust-up, head and shoulders centered cleanly for a circular avatar icon, expressive face looking slightly toward viewer, clean subtle atmospheric backdrop that fits the book's world)."
    } else {
        "Create ONE high-quality cinematic story illustration."
    };

    let style_line = if book.art_style.trim().is_empty() {
        "Match the style and color palette described directly in the scene description (do not force a fixed warm/red tint).".to_string()
    } else {
        book.art_style.trim().to_string()
    };

    let full_prompt = format!(
        r#"Use generate_image (or the image-generator subagent) to {framing_instruction}
Book: "{title}"
Art style: {art_style}
Book genre: {genre}
Artistic direction: {rating_art_direction}
{ref_block}
Scene description: {scene_prompt}

Important constraints:
- No text, no speech bubbles, no letters, no watermarks inside the image.
- Keep every named character's face, hair color/style, eye color, and signature outfit strictly identical to the locked visual identity and reference portrait above.
- Follow the exact color palette, lighting, and visual style requested — do NOT default to dark crimson, orange, or warm candlelight unless the scene explicitly calls for it.
- When the image is ready, reply with ONLY the exact absolute file path to the generated image file."#,
        framing_instruction = framing_instruction,
        title = book.title,
        art_style = style_line,
        genre = book.genre,
        rating_art_direction = rating_art_direction,
        ref_block = ref_block,
        scene_prompt = scene_prompt
    );

    let mut cmd = Command::new(bin);
    cmd.arg("-p")
        .arg(&full_prompt)
        .arg("--add-dir")
        .arg(dest_images_dir);

    // Grant read access to character avatar directories when visual references exist
    let mut added_dirs: Vec<PathBuf> = vec![dest_images_dir.to_path_buf()];
    for (_, ref_path) in reference_images {
        if let Some(parent) = ref_path.parent() {
            if !added_dirs.iter().any(|d| d == parent) {
                cmd.arg("--add-dir").arg(parent);
                added_dirs.push(parent.to_path_buf());
            }
        }
    }

    cmd.arg("--output-format")
        .arg("stream-json")
        .arg("--mode")
        .arg("auto")
        .arg("--disable-slash-commands")
        .arg("--effort")
        .arg("low")
        .arg("--print-timeout")
        .arg("180s");

    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());
    configure_cmd(&mut cmd);

    let mut child = cmd
        .spawn()
        .map_err(|_| "이미지 생성을 시작하지 못했어요. 설정에서 연결 상태를 확인해 주세요.".to_string())?;

    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "Failed to capture agy stdout".to_string())?;
    let stderr = child
        .stderr
        .take()
        .ok_or_else(|| "Failed to capture agy stderr".to_string())?;

    let stderr_handle = tokio::spawn(async move {
        let mut reader = BufReader::new(stderr).lines();
        let mut buf = String::new();
        while let Ok(Some(line)) = reader.next_line().await {
            buf.push_str(&line);
            buf.push('\n');
        }
        buf
    });

    let mut reader = BufReader::new(stdout).lines();
    let mut conv_ids: Vec<String> = Vec::new();
    let mut final_response = String::new();

    while let Ok(Some(line)) = reader.next_line().await {
        let trimmed = line.trim();
        if trimmed.is_empty() || !trimmed.starts_with('{') {
            continue;
        }
        let Ok(val) = serde_json::from_str::<Value>(trimmed) else {
            continue;
        };

        let event_type = val.get("event").and_then(|v| v.as_str()).unwrap_or("");
        match event_type {
            "init" => {
                if let Some(cid) = val.get("conversation_id").and_then(|v| v.as_str()) {
                    conv_ids.push(cid.to_string());
                }
            }
            "step_update" => {
                if let Some(su) = val.get("step_update") {
                    if let Some(cid) = su.get("conversation_id").and_then(|v| v.as_str()) {
                        if !conv_ids.iter().any(|c| c == cid) {
                            conv_ids.push(cid.to_string());
                        }
                    }
                    if let Some(sub_info) = su.get("subagent_info") {
                        if let Some(arr) = sub_info.get("subagents").and_then(|v| v.as_array()) {
                            for sub in arr {
                                if let Some(scid) =
                                    sub.get("conversation_id").and_then(|v| v.as_str())
                                {
                                    if !conv_ids.iter().any(|c| c == scid) {
                                        conv_ids.push(scid.to_string());
                                    }
                                }
                            }
                        }
                        let _ = app.emit(
                            "image-progress",
                            ImageProgressPayload {
                                book_id: book.id.clone(),
                                message_id: message_id.map(|s| s.to_string()),
                                status: "generating".to_string(),
                                detail: "장면 일러스트를 정성스럽게 그리는 중이에요...".to_string(),
                            },
                        );
                    }
                }
            }
            "result" => {
                if let Some(res) = val.get("result") {
                    if let Some(cid) = res.get("conversation_id").and_then(|v| v.as_str()) {
                        if !conv_ids.iter().any(|c| c == cid) {
                            conv_ids.push(cid.to_string());
                        }
                    }
                    if let Some(resp) = res.get("response").and_then(|v| v.as_str()) {
                        final_response = resp.to_string();
                    }
                }
            }
            _ => {}
        }
    }

    let _ = child.wait().await;
    let stderr_text = stderr_handle.await.unwrap_or_default();

    // 1. Try extracting an existing image path directly from final_response
    let mut source_path = find_image_paths_in_text(&final_response).into_iter().last();

    // 2. Fallback: inspect ~/.gemini/antigravity-cli/brain/<conv_id>/ for newest image
    if source_path.is_none() {
        if let Some(home) = dirs::home_dir() {
            let brain_root = home.join(".gemini").join("antigravity-cli").join("brain");
            for cid in &conv_ids {
                let candidate_dir = brain_root.join(cid);
                if let Some(found) = find_newest_image_in_dir(&candidate_dir) {
                    source_path = Some(found);
                    break;
                }
            }
        }
    }

    // 3. Fallback: check if agy saved directly into dest_images_dir
    let image_id = Uuid::new_v4().to_string();
    let Some(src) = source_path else {
        let _ = app.emit(
            "image-progress",
            ImageProgressPayload {
                book_id: book.id.clone(),
                message_id: message_id.map(|s| s.to_string()),
                status: "error".to_string(),
                detail: "생성된 이미지 파일을 찾을 수 없습니다.".to_string(),
            },
        );
        return Err(format!(
            "이미지를 저장하지 못했어요. 다시 시도해 주세요. {}",
            stderr_text.trim()
        ));
    };

    let ext = src
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("png")
        .to_lowercase();
    let dest_path = dest_images_dir.join(format!("{image_id}.{ext}"));

    if src != dest_path {
        fs::copy(&src, &dest_path)
            .map_err(|e| format!("Failed to copy generated image into Book library: {e}"))?;
    }

    let _ = app.emit(
        "image-progress",
        ImageProgressPayload {
            book_id: book.id.clone(),
            message_id: message_id.map(|s| s.to_string()),
            status: "done".to_string(),
            detail: "이미지가 보관함에 저장되었어요.".to_string(),
        },
    );

    Ok((image_id, dest_path))
}

fn format_guide(format: &str) -> (&'static str, &'static str) {
    match format {
        "novel" => (
            "문학 소설 (Novel)",
            "풍부한 심리 묘사와 감각적인 배경 서술, 자연스러운 대사가 어우러진 완성도 높은 단편/중편 소설로 재구성하세요. 이야기의 흐름에 따라 챕터(## 제1장 ...)를 나누고, 여운 있는 결말이나 다음 장을 기대하게 하는 마무리로 다듬어 주세요.",
        ),
        "webnovel" => (
            "웹소설 (Web Novel)",
            "가독성 좋은 호흡, 강렬한 대사와 전개 템포, 몰입감 넘치는 장면 전환이 돋보이는 인기 웹소설 연재 형식으로 재구성하세요. 에피소드(## 1화 ...) 단위로 나누고 각 화마다 흥미진진한 엔딩 훅을 배치하세요.",
        ),
        "screenplay" => (
            "시나리오 / 대본 (Screenplay)",
            "영화나 드라마 각본 형식으로 재구성하세요. 씬 넘버(## S#1. 장소 - 시간대), 간결하고 시각적인 지문, 캐릭터별 대사와 감정 괄호 지시, 카메라/음향 연출 노트를 포함하세요.",
        ),
        "fairytale" => (
            "동화 / 그림책 (Fairytale)",
            "따뜻하고 시적인 어조, 리듬감 있는 문장, 상징적이고 아름다운 묘사가 어우러진 동화책으로 재구성하세요. 각 장면을 그림책 페이지처럼 서정적으로 구성하세요.",
        ),
        "webtoon" => (
            "웹툰 콘티 (Webtoon Storyboard)",
            "세로 스크롤 웹툰 기획/콘티 형식으로 재구성하세요. 컷 번호(### 컷 1), 구도/카메라 앵글, 배경 및 인물 연출 묘사, 말풍선 대사, 효과음(SFX)을 체계적으로 정리하세요.",
        ),
        "chronicle" => (
            "연대기 / 일기 (Chronicle)",
            "주인공 또는 목격자가 남긴 1인칭 일기나 회고록/연대기 형식으로 재구성하세요. 날짜/시점 표기와 내면의 독백, 사건의 기록을 깊이 있게 담아내세요.",
        ),
        _ => (
            "커스텀 작품",
            "사용자가 지정한 장르와 스타일 지침을 충실히 반영하여 하나의 완성된 문학/창작 작품으로 재탄생시키세요.",
        ),
    }
}

pub async fn transform_book_via_agy(
    app: &AppHandle,
    settings: &AppSettings,
    book: &Book,
    messages: &[Message],
    images: &[LibraryImage],
    work_title: &str,
    format: &str,
    custom_instruction: &str,
    scratch_dir: &Path,
) -> Result<String, String> {
    let bin = if settings.agy_path.trim().is_empty() {
        "agy"
    } else {
        settings.agy_path.trim()
    };

    let (format_label, format_desc) = format_guide(format);

    let mut transcript = String::new();
    for msg in messages {
        let speaker = if msg.role == "user" {
            "플레이어"
        } else {
            "스토리텔러"
        };
        let scene_tag = msg
            .scene_title
            .as_deref()
            .filter(|s| !s.is_empty())
            .map(|s| format!(" [장면: {s}]"))
            .unwrap_or_default();
        transcript.push_str(&format!(
            "--- Turn {} ({}){} ---\n{}\n\n",
            msg.turn_index, speaker, scene_tag, msg.content
        ));
    }

    let mut image_catalog = String::new();
    if images.is_empty() {
        image_catalog.push_str("(저장된 이미지 없음)\n");
    } else {
        for img in images.iter().rev() {
            image_catalog.push_str(&format!(
                "- ID: `{}` | Turn {} | 장면: {} | 설명: {}\n",
                img.id, img.turn_index, img.scene_title, img.caption
            ));
        }
    }

    let full_instruction = format!(
        r#"당신은 뛰어난 편집자이자 작가입니다. 아래의 인터랙티브 AI 채팅 플레이 기록을 바탕으로, 하나의 완성된 작품으로 탄생시켜 주세요.

[작품 정보]
- 원작 Book 제목: {book_title}
- 새 작품 제목: {work_title}
- 원작 장르: {genre}
- 연령 등급: {rating_label}
- 세계관 & 컨셉: {concept}
- 등장인물: {characters}
- 변환 목표 형식: {format_label}
- 형식 지침: {format_desc}
- 추가 사용자 요청: {custom}

[사용 가능한 이미지 라이브러리 목록]
{image_catalog}

[작성 규칙]
1. 반드시 순수 Markdown 본문만 출력하세요. (서론/인사말/메타 설명 금지, 도구 호출 금지)
2. 플레이 로그의 대화와 사건을 단순 복붙하지 말고, 목표 형식({format_label})에 걸맞게 문장을 다듬고, 사건의 연결을 자연스럽게 보강하며, 완성도 높은 작품으로 각색하세요.
3. 위 [사용 가능한 이미지 라이브러리 목록]에 이미지가 있다면, 해당 장면이 전개되는 가장 알맞은 위치에 아래 문법 그대로 일러스트를 삽입하세요 (ID를 절대 변경하지 마세요):
   ![이미지 캡션](storychat-img://<ID>)
4. 한국어로 작성하세요.

[원본 채팅 플레이 기록]
{transcript}"#,
        book_title = book.title,
        work_title = work_title,
        genre = book.genre,
        rating_label = if book.is_adult { "19+ 성인 등급" } else { "전체 이용가" },
        concept = book.concept,
        characters = if book.characters.is_empty() {
            "기록 참고"
        } else {
            &book.characters
        },
        format_label = format_label,
        format_desc = format_desc,
        custom = if custom_instruction.trim().is_empty() {
            "없음"
        } else {
            custom_instruction.trim()
        },
        image_catalog = image_catalog,
        transcript = transcript
    );

    let mut cmd = Command::new(bin);
    let mut temp_prompt_file: Option<PathBuf> = None;

    if full_instruction.len() > 12_000 {
        fs::create_dir_all(scratch_dir)
            .map_err(|e| format!("Failed to create scratch dir: {e}"))?;
        let p = scratch_dir.join(format!("work_prompt_{}.md", Uuid::new_v4()));
        fs::write(&p, &full_instruction)
            .map_err(|e| format!("Failed to write work prompt file: {e}"))?;
        let short_prompt = format!(
            "Read the file `{}` in full and follow every instruction inside it. Output ONLY the final transformed Markdown work.",
            p.to_string_lossy()
        );
        cmd.arg("-p")
            .arg(short_prompt)
            .arg("--add-dir")
            .arg(scratch_dir);
        temp_prompt_file = Some(p);
    } else {
        cmd.arg("-p").arg(&full_instruction);
    }

    cmd.arg("--output-format")
        .arg("stream-json")
        .arg("--mode")
        .arg("auto")
        .arg("--disable-slash-commands")
        .arg("--print-timeout")
        .arg("300s");

    let model = book
        .agy_model
        .as_deref()
        .filter(|m| !m.trim().is_empty())
        .or_else(|| {
            if settings.default_model.trim().is_empty() {
                None
            } else {
                Some(settings.default_model.trim())
            }
        });
    if let Some(m) = model {
        cmd.arg("--model").arg(m);
    }

    if !settings.default_effort.trim().is_empty() {
        cmd.arg("--effort").arg(settings.default_effort.trim());
    }

    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());
    configure_cmd(&mut cmd);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed to spawn agy for work transformation: {e}"))?;

    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "Failed to capture agy stdout".to_string())?;
    let stderr = child
        .stderr
        .take()
        .ok_or_else(|| "Failed to capture agy stderr".to_string())?;

    let stderr_handle = tokio::spawn(async move {
        let mut reader = BufReader::new(stderr).lines();
        let mut buf = String::new();
        while let Ok(Some(line)) = reader.next_line().await {
            buf.push_str(&line);
            buf.push('\n');
        }
        buf
    });

    let _ = app.emit(
        "work-stream",
        WorkStreamPayload {
            book_id: book.id.clone(),
            delta: String::new(),
            full_text: String::new(),
            status: "started".to_string(),
        },
    );

    let mut reader = BufReader::new(stdout).lines();
    let mut accumulated = String::new();
    let mut final_response: Option<String> = None;

    while let Ok(Some(line)) = reader.next_line().await {
        let trimmed = line.trim();
        if trimmed.is_empty() || !trimmed.starts_with('{') {
            continue;
        }
        let Ok(val) = serde_json::from_str::<Value>(trimmed) else {
            continue;
        };

        let event_type = val.get("event").and_then(|v| v.as_str()).unwrap_or("");
        match event_type {
            "step_update" => {
                if let Some(su) = val.get("step_update") {
                    if su.get("step_type").and_then(|v| v.as_str()) == Some("agent_response") {
                        if let Some(delta) = su.get("text_delta").and_then(|v| v.as_str()) {
                            accumulated.push_str(delta);
                            let _ = app.emit(
                                "work-stream",
                                WorkStreamPayload {
                                    book_id: book.id.clone(),
                                    delta: delta.to_string(),
                                    full_text: accumulated.clone(),
                                    status: "streaming".to_string(),
                                },
                            );
                        }
                    }
                }
            }
            "result" => {
                if let Some(res) = val.get("result") {
                    if let Some(resp) = res.get("response").and_then(|v| v.as_str()) {
                        final_response = Some(resp.to_string());
                    }
                }
            }
            _ => {}
        }
    }

    let status = child
        .wait()
        .await
        .map_err(|e| format!("Failed waiting for agy CLI: {e}"))?;
    let stderr_text = stderr_handle.await.unwrap_or_default();

    if let Some(tmp) = temp_prompt_file {
        let _ = fs::remove_file(tmp);
    }

    let final_md = final_response
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(accumulated)
        .trim()
        .to_string();

    if !status.success() && final_md.is_empty() {
        return Err(format!(
            "작품으로 변환하는 중 문제가 생겼어요. 잠시 후 다시 시도해 주세요. ({})",
            stderr_text.trim()
        ));
    }

    let _ = app.emit(
        "work-stream",
        WorkStreamPayload {
            book_id: book.id.clone(),
            delta: String::new(),
            full_text: final_md.clone(),
            status: "done".to_string(),
        },
    );

    Ok(final_md)
}
