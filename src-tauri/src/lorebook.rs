use crate::models::{CharacterProfile, LorebookEntry, Message};

pub fn affinity_tier_label(score: i64) -> &'static str {
    match score {
        s if s <= -40 => "적대 · 경계",
        s if s <= -10 => "서먹 · 불신",
        s if s < 20 => "중립 · 탐색",
        s if s < 50 => "우호 · 호감",
        s if s < 80 => "친밀 · 신뢰",
        _ => "깊은 애정 · 헌신",
    }
}

/// Select enabled lorebook entries that are either `always_active` or whose comma/newline-separated
/// keywords match the recent conversation turns or current user input.
pub fn select_triggered_lore_entries<'a>(
    entries: &'a [LorebookEntry],
    recent_messages: &[Message],
    current_input: &str,
    max_entries: usize,
) -> Vec<&'a LorebookEntry> {
    let mut haystack_parts: Vec<&str> = recent_messages
        .iter()
        .rev()
        .take(4)
        .map(|m| m.content.as_str())
        .collect();
    if !current_input.trim().is_empty() {
        haystack_parts.push(current_input);
    }
    let haystack_lower = haystack_parts.join("\n").to_lowercase();

    let mut matched: Vec<&LorebookEntry> = entries
        .iter()
        .filter(|e| e.enabled && !e.content.trim().is_empty())
        .filter(|e| {
            if e.always_active {
                return true;
            }
            e.keywords
                .split(|c| c == ',' || c == '\n' || c == ';')
                .map(|k| k.trim().to_lowercase())
                .filter(|k| !k.is_empty())
                .any(|kw| haystack_lower.contains(&kw))
        })
        .collect();

    matched.sort_by(|a, b| {
        b.always_active
            .cmp(&a.always_active)
            .then_with(|| b.priority.cmp(&a.priority))
            .then_with(|| a.created_at.cmp(&b.created_at))
    });
    matched.truncate(max_entries);
    matched
}

/// Build an in-memory context appendix combining triggered Lorebook entries and NPC affinity states.
/// Appended to `enriched.story_memory` per turn without mutating the user's saved `book.story_memory`.
pub fn build_lorebook_and_affinity_context(
    entries: &[LorebookEntry],
    characters: &[CharacterProfile],
    recent_messages: &[Message],
    current_input: &str,
) -> String {
    let mut sections: Vec<String> = Vec::new();

    let triggered = select_triggered_lore_entries(entries, recent_messages, current_input, 6);
    if !triggered.is_empty() {
        let mut lore_lines = vec!["[로어북 — 현재 장면과 연결된 세계관 설정]".to_string()];
        let mut budget = 1400usize;
        for entry in triggered {
            let body = entry.content.trim();
            let line = format!("- {}: {}", entry.title.trim(), body);
            let len = line.chars().count();
            if len > budget && lore_lines.len() > 1 {
                break;
            }
            budget = budget.saturating_sub(len);
            lore_lines.push(line);
        }
        sections.push(lore_lines.join("\n"));
    }

    let npc_affinities: Vec<String> = characters
        .iter()
        .filter(|c| !c.is_protagonist)
        .filter(|c| c.affinity != 0 || !c.relationship_note.trim().is_empty())
        .map(|c| {
            let tier = affinity_tier_label(c.affinity);
            let sign = if c.affinity > 0 { "+" } else { "" };
            if c.relationship_note.trim().is_empty() {
                format!("- {}: 호감도 {sign}{} ({tier})", c.name, c.affinity)
            } else {
                format!(
                    "- {}: 호감도 {sign}{} ({tier}) — {}",
                    c.name,
                    c.affinity,
                    c.relationship_note.trim()
                )
            }
        })
        .collect();

    if !npc_affinities.is_empty() {
        let mut rel_lines = vec!["[등장인물 현재 호감도 · 관계 상태 (말투와 태도에 자연스럽게 반영)]".to_string()];
        rel_lines.extend(npc_affinities);
        sections.push(rel_lines.join("\n"));
    }

    sections.join("\n\n")
}

/// Lightweight heuristic affinity delta applied after an assistant turn for characters
/// actively participating in the scene (small bounded step so user stays in control).
pub fn estimate_turn_affinity_delta(user_input: &str, ai_reply: &str) -> i64 {
    let text = format!("{user_input}\n{ai_reply}").to_lowercase();
    let positive_hits = [
        "고마워", "감사", "미소", "웃었", "손을 잡", "안았", "포옹", "키스", "좋아",
        "사랑", "믿어", "신뢰", "다정", "따뜻", "도와", "지켜", "속삭", "설레", "행복",
    ]
    .iter()
    .filter(|kw| text.contains(**kw))
    .count() as i64;

    let negative_hits = [
        "배신", "거짓말", "화났", "분노", "짜증", "꺼져", "싫어", "경계", "노려",
        "차가운", "냉정", "협박", "공격", "밀쳐", "외면", "원망", "불신",
    ]
    .iter()
    .filter(|kw| text.contains(**kw))
    .count() as i64;

    let net = positive_hits - negative_hits;
    if net >= 3 {
        4
    } else if net >= 1 {
        2
    } else if net <= -3 {
        -4
    } else if net <= -1 {
        -2
    } else {
        0
    }
}

#[cfg(test)]
mod lorebook_tests {
    use super::*;

    fn sample_entry(
        id: &str,
        title: &str,
        keywords: &str,
        content: &str,
        always_active: bool,
        priority: i64,
    ) -> LorebookEntry {
        LorebookEntry {
            id: id.to_string(),
            book_id: "b1".to_string(),
            title: title.to_string(),
            keywords: keywords.to_string(),
            content: content.to_string(),
            always_active,
            enabled: true,
            priority,
            created_at: "2026-01-01".to_string(),
            updated_at: "2026-01-01".to_string(),
        }
    }

    #[test]
    fn triggers_matching_keywords_and_always_active_entries() {
        let entries = vec![
            sample_entry("1", "세계 규칙", "", "마법은 달빛 아래서만 강해진다.", true, 10),
            sample_entry("2", "은빛 열쇠", "열쇠, 금고, 지하실", "지하실 금고를 여는 유일한 열쇠.", false, 5),
            sample_entry("3", "북부 요새", "요새, 설원", "얼어붙은 국경의 요새.", false, 8),
        ];

        let picked = select_triggered_lore_entries(&entries, &[], "주머니에서 은빛 열쇠를 꺼냈다.", 5);
        assert_eq!(picked.len(), 2);
        assert_eq!(picked[0].title, "세계 규칙");
        assert_eq!(picked[1].title, "은빛 열쇠");
    }

    #[test]
    fn formats_lorebook_and_affinity_context_cleanly() {
        let entries = vec![sample_entry("1", "비밀 약속", "약속", "둘은 3년 전 등대에서 다시 만나기로 했다.", false, 5)];
        let chars = vec![CharacterProfile {
            id: "c1".to_string(),
            book_id: "b1".to_string(),
            name: "하린".to_string(),
            gender: "female".to_string(),
            role_summary: "바리스타".to_string(),
            visual_design: String::new(),
            seed: 1,
            lock_design: true,
            is_protagonist: false,
            avatar_image_path: None,
            voice_name: String::new(),
            voice_pitch: 1.0,
            voice_sample_id: String::new(),
            affinity: 55,
            relationship_note: "마음을 열기 시작한 사이".to_string(),
            created_at: String::new(),
            updated_at: String::new(),
        }];

        let ctx = build_lorebook_and_affinity_context(&entries, &chars, &[], "그날의 약속을 기억해?");
        assert!(ctx.contains("비밀 약속"));
        assert!(ctx.contains("하린: 호감도 +55 (친밀 · 신뢰)"));
        assert!(ctx.contains("마음을 열기 시작한 사이"));
    }
}
