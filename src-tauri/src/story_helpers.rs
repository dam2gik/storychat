use crate::models::{Book, CharacterProfile};
use std::path::PathBuf;

pub fn gender_label_ko(gender: &str) -> &'static str {
    match gender {
        "female" => "여성",
        "male" => "남성",
        "other" => "기타",
        _ => "",
    }
}

/// Strip art-style, lighting, mood, background, and portrait-framing tokens from a character's
/// visual_design so character appearance sheets NEVER hijack or clash with the book's fixed art style
/// or a scene's composition/lighting.
pub fn sanitize_character_visual_design(raw: &str) -> String {
    const FORBIDDEN_SUBSTRINGS: &[&str] = &[
        // Art style & medium words (belong strictly to book.art_style!)
        "anime",
        "photorealistic",
        "hyperrealistic",
        "realistic photo",
        "dslr",
        "watercolor",
        "oil painting",
        "gouache",
        "impasto",
        "sketch",
        "3d render",
        "unreal engine",
        "pixel art",
        "webtoon",
        "manga",
        "cel shad",
        "illustration",
        "art style",
        "artstyle",
        "masterpiece",
        "best quality",
        "painterly",
        "ink wash",
        "cyberpunk",
        "noir",
        "film still",
        "movie still",
        "studio ghibli",
        "concept art",
        // Lighting, mood & color-grading words (belong to each scene or neutral studio portrait!)
        "lighting",
        "sunlight",
        "moonlight",
        "backlight",
        "rim light",
        "shadow",
        "neon",
        "glowing",
        "glow",
        "moody",
        "dramatic",
        "cinematic",
        "atmospheric",
        "dreamy",
        "pastel palette",
        "color palette",
        "dark mood",
        "bokeh",
        "depth of field",
        "50mm",
        "35mm",
        "85mm",
        "film grain",
        // Portrait framing, count & background words (must not leak into multi-person scenes!)
        "solo",
        "1girl",
        "1boy",
        "2girls",
        "2boys",
        "portrait",
        "upper body",
        "close-up",
        "closeup",
        "head and shoulders",
        "looking at viewer",
        "centered",
        "background",
        "backdrop",
        "studio",
    ];

    let cleaned_tokens: Vec<String> = raw
        .split(|c| c == ',' || c == '\n' || c == ';')
        .map(|s| s.trim().trim_matches(|c: char| matches!(c, '"' | '\'' | '`')))
        .filter(|s| !s.is_empty())
        .filter(|s| {
            let lower = s.to_lowercase();
            !FORBIDDEN_SUBSTRINGS.iter().any(|bad| lower.contains(bad))
        })
        .map(|s| s.to_string())
        .collect();

    cleaned_tokens.join(", ")
}

pub fn ensure_gender_in_visual_design(gender: &str, design: &str) -> String {
    let cleaned = sanitize_character_visual_design(design);
    let lower = cleaned.to_lowercase();
    let prefix = match gender {
        "female"
            if !lower.contains("woman")
                && !lower.contains("female")
                && !lower.contains("girl")
                && !lower.contains("lady") =>
        {
            "young woman"
        }
        "male"
            if !lower.contains("man")
                && !lower.contains("male")
                && !lower.contains("boy") =>
        {
            "young man"
        }
        "other" if !lower.contains("androgynous") => "androgynous person",
        _ => "",
    };

    if prefix.is_empty() {
        cleaned
    } else if cleaned.is_empty() {
        prefix.to_string()
    } else {
        format!("{prefix}, {cleaned}")
    }
}

pub fn portrait_subject_tag(gender: &str) -> &'static str {
    match gender {
        "female" => "1girl, solo",
        "male" => "1boy, solo",
        "other" => "1person, solo, androgynous",
        _ => "1person, solo",
    }
}

pub fn enrich_book_with_character_sheets(book: &Book, characters: &[CharacterProfile]) -> Book {
    if characters.is_empty() {
        return book.clone();
    }
    let mut enriched = book.clone();
    let mut lines = Vec::new();

    for c in characters.iter().filter(|c| c.is_protagonist) {
        let mut line = format!("★ 주인공(플레이어 본인 '나'): {}", c.name);
        let g_label = gender_label_ko(&c.gender);
        if !g_label.is_empty() {
            line.push_str(&format!(" ({g_label})"));
        }
        if !c.role_summary.trim().is_empty() {
            line.push_str(&format!(" — {}", c.role_summary.trim()));
        }
        if c.lock_design && !c.visual_design.trim().is_empty() {
            line.push_str(&format!(
                " [주인공 고정 외형: {}]",
                ensure_gender_in_visual_design(&c.gender, &c.visual_design)
            ));
        }
        lines.push(line);
    }

    for c in characters.iter().filter(|c| !c.is_protagonist) {
        let mut line = format!("- {}", c.name);
        let g_label = gender_label_ko(&c.gender);
        if !g_label.is_empty() {
            line.push_str(&format!(" ({g_label})"));
        }
        if !c.role_summary.trim().is_empty() {
            line.push_str(&format!(": {}", c.role_summary.trim()));
        }
        if c.lock_design && !c.visual_design.trim().is_empty() {
            line.push_str(&format!(
                " [고정 외형 디자인(반드시 일관 유지): {}]",
                ensure_gender_in_visual_design(&c.gender, &c.visual_design)
            ));
        }
        lines.push(line);
    }
    enriched.characters = lines.join("\n");
    enriched
}

pub fn character_matches_text(char_name: &str, haystack_lower: &str) -> bool {
    let trimmed = char_name.trim().to_lowercase();
    if trimmed.is_empty() {
        return false;
    }
    if haystack_lower.contains(&trimmed) {
        return true;
    }
    for token in trimmed.split_whitespace() {
        if token.chars().count() >= 2 && haystack_lower.contains(token) {
            return true;
        }
    }
    false
}

pub fn protagonist_present_in_scene(protag: &CharacterProfile, haystack_lower: &str) -> bool {
    if protag.name.trim() != "나" && character_matches_text(&protag.name, haystack_lower) {
        return true;
    }
    [
        "couple",
        "two people",
        "man and woman",
        "boy and girl",
        "1boy, 1girl",
        "1girl, 1boy",
        "holding hands",
        "embrace",
        "hugging",
        "kiss",
        "together",
        "both of them",
        "둘이",
        "함께",
        "서로",
        "마주 앉",
        "손을 잡",
        "끌어안",
    ]
    .iter()
    .any(|kw| haystack_lower.contains(kw))
}

pub fn build_scene_character_consistency(
    characters: &[CharacterProfile],
    message_text: &str,
    scene_title: &str,
    prompt: &str,
) -> (String, String, Vec<(String, PathBuf)>) {
    let haystack_lower = format!("{}\n{}\n{}", message_text, scene_title, prompt).to_lowercase();
    let locked: Vec<&CharacterProfile> = characters
        .iter()
        .filter(|c| c.lock_design)
        .collect();

    if locked.is_empty() {
        return (prompt.to_string(), String::new(), Vec::new());
    }

    let locked_npcs: Vec<&CharacterProfile> = locked
        .iter()
        .copied()
        .filter(|c| !c.is_protagonist)
        .collect();

    let mut matched: Vec<&CharacterProfile> = locked_npcs
        .iter()
        .copied()
        .filter(|c| character_matches_text(&c.name, &haystack_lower))
        .collect();

    if matched.is_empty() && locked_npcs.len() == 1 {
        let mentions_person = [
            "그녀", "그가", "그의", "그를", "woman", "girl", "man", "boy", "1girl", "1boy",
            "she ", "he ", "smiling", "portrait", "looking", "eyes", "hair",
        ]
        .iter()
        .any(|kw| haystack_lower.contains(kw));
        if mentions_person {
            matched.push(locked_npcs[0]);
        }
    }

    for protag in locked.iter().copied().filter(|c| c.is_protagonist) {
        if protagonist_present_in_scene(protag, &haystack_lower) {
            matched.push(protag);
        }
    }

    if matched.is_empty() {
        return (prompt.to_string(), String::new(), Vec::new());
    }

    let mut design_tags: Vec<String> = Vec::new();
    let mut identity_lines: Vec<String> = Vec::new();
    let mut ref_images: Vec<(String, PathBuf)> = Vec::new();
    let mut female_count = 0usize;
    let mut male_count = 0usize;

    for c in matched {
        match c.gender.as_str() {
            "female" => female_count += 1,
            "male" => male_count += 1,
            _ => {}
        }
        let design = ensure_gender_in_visual_design(&c.gender, &c.visual_design);
        if !design.is_empty() {
            design_tags.push(design.clone());
            identity_lines.push(format!("- {}: {}", c.name, design));
        }
        if let Some(av) = c.avatar_image_path.as_deref() {
            let p = PathBuf::from(av);
            if p.exists() {
                ref_images.push((c.name.clone(), p));
            }
        }
    }

    let mut count_tags: Vec<String> = Vec::new();
    if female_count == 1 {
        count_tags.push("1girl".to_string());
    } else if female_count > 1 {
        count_tags.push(format!("{female_count}girls"));
    }
    if male_count == 1 {
        count_tags.push("1boy".to_string());
    } else if male_count > 1 {
        count_tags.push(format!("{male_count}boys"));
    }

    let comfyui_prompt = if design_tags.is_empty() {
        prompt.to_string()
    } else if count_tags.is_empty() {
        format!("{}, {}", prompt.trim(), design_tags.join(", "))
    } else {
        format!(
            "{}, {}, {}",
            count_tags.join(", "),
            prompt.trim(),
            design_tags.join(", ")
        )
    };

    (comfyui_prompt, identity_lines.join("\n"), ref_images)
}
