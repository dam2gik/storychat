use crate::db::Database;
use crate::models::{Book, ExportImagesResult, ExportResult, LibraryImage, Work};
use base64::Engine;
use chrono::Utc;
use regex::Regex;
use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::sync::OnceLock;

fn bold_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\*\*(.+?)\*\*").unwrap())
}

fn italic_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\*(.+?)\*").unwrap())
}

fn code_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"`([^`]+)`").unwrap())
}

fn line_img_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^!\[(.*?)\]\(storychat-img://([a-zA-Z0-9_-]+)\)$").unwrap())
}

fn inline_img_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"!\[(.*?)\]\(storychat-img://([a-zA-Z0-9_-]+)\)").unwrap())
}

fn sanitize_filename(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == '-' || c == '_' || c == ' ' || ('\u{AC00}'..='\u{D7A3}').contains(&c) {
                c
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = cleaned.trim().replace(' ', "_");
    if trimmed.is_empty() {
        "storychat_work".to_string()
    } else {
        trimmed.chars().take(60).collect()
    }
}

fn mime_for_path(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase()
        .as_str()
    {
        "png" => "image/png",
        "webp" => "image/webp",
        "gif" => "image/gif",
        _ => "image/jpeg",
    }
}

fn escape_html(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn inline_markdown_to_html(line: &str) -> String {
    let mut out = escape_html(line);
    // Bold **text**
    out = bold_re().replace_all(&out, "<strong>$1</strong>").to_string();
    // Italic *text*
    out = italic_re().replace_all(&out, "<em>$1</em>").to_string();
    // Inline code `text`
    out = code_re().replace_all(&out, "<code>$1</code>").to_string();
    out
}

fn markdown_to_book_html(markdown: &str, image_map: &HashMap<String, LibraryImage>) -> String {
    let img_re = line_img_re();
    let mut html = String::new();
    let mut in_blockquote = false;

    for raw_line in markdown.lines() {
        let line = raw_line.trim();

        if in_blockquote && !line.starts_with('>') {
            html.push_str("</blockquote>\n");
            in_blockquote = false;
        }

        if line.is_empty() {
            continue;
        }

        if let Some(caps) = img_re.captures(line) {
            let alt = caps.get(1).map(|m| m.as_str()).unwrap_or("");
            let img_id = caps.get(2).map(|m| m.as_str()).unwrap_or("");
            if let Some(img) = image_map.get(img_id) {
                let p = Path::new(&img.file_path);
                if let Ok(bytes) = fs::read(p) {
                    let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
                    let mime = mime_for_path(p);
                    let caption = if !alt.is_empty() {
                        alt
                    } else if !img.caption.is_empty() {
                        &img.caption
                    } else {
                        &img.scene_title
                    };
                    html.push_str(&format!(
                        "<figure class=\"illustration\">\n  <img src=\"data:{mime};base64,{b64}\" alt=\"{}\" />\n  {}\n</figure>\n",
                        escape_html(caption),
                        if caption.is_empty() {
                            String::new()
                        } else {
                            format!("<figcaption>{}</figcaption>", escape_html(caption))
                        }
                    ));
                    continue;
                }
            }
        }

        if line == "---" || line == "***" || line == "* * *" {
            html.push_str("<hr class=\"scene-break\" />\n");
        } else if let Some(rest) = line.strip_prefix("### ") {
            html.push_str(&format!("<h3>{}</h3>\n", inline_markdown_to_html(rest)));
        } else if let Some(rest) = line.strip_prefix("## ") {
            html.push_str(&format!("<h2>{}</h2>\n", inline_markdown_to_html(rest)));
        } else if let Some(rest) = line.strip_prefix("# ") {
            html.push_str(&format!("<h1>{}</h1>\n", inline_markdown_to_html(rest)));
        } else if let Some(rest) = line.strip_prefix("> ") {
            if !in_blockquote {
                html.push_str("<blockquote>\n");
                in_blockquote = true;
            }
            html.push_str(&format!("<p>{}</p>\n", inline_markdown_to_html(rest)));
        } else {
            html.push_str(&format!("<p>{}</p>\n", inline_markdown_to_html(line)));
        }
    }

    if in_blockquote {
        html.push_str("</blockquote>\n");
    }

    html
}

pub fn export_work_as_html(
    db: &Database,
    book: &Book,
    work: &Work,
    images: &[LibraryImage],
) -> Result<ExportResult, String> {
    let exports_dir = db.book_exports_dir(&book.id)?;
    let slug = sanitize_filename(&work.title);
    let stamp = Utc::now().format("%Y%m%d_%H%M%S");
    let file_path = exports_dir.join(format!("{slug}_{stamp}.html"));

    let image_map: HashMap<String, LibraryImage> = images
        .iter()
        .map(|img| (img.id.clone(), img.clone()))
        .collect();

    let cover_html = book
        .cover_image_path
        .as_deref()
        .and_then(|p| {
            let path = Path::new(p);
            fs::read(path).ok().map(|bytes| {
                let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
                let mime = mime_for_path(path);
                format!(
                    "<div class=\"cover-wrap\"><img class=\"cover\" src=\"data:{mime};base64,{b64}\" alt=\"{}\" /></div>",
                    escape_html(&book.title)
                )
            })
        })
        .unwrap_or_default();

    let body_html = markdown_to_book_html(&work.content_markdown, &image_map);

    let full_html = format!(
        r#"<!doctype html>
<html lang="ko">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{title} — {book_title}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Gowun+Batang:wght@400;700&family=Playfair+Display:wght@500;700&display=swap" rel="stylesheet" />
  <style>
    :root {{
      --paper: #faf6ee;
      --ink: #221e1a;
      --muted: #6e6357;
      --accent: #a66a2e;
      --border: #e5dac8;
    }}
    * {{ box-sizing: border-box; }}
    body {{
      margin: 0;
      padding: 48px 20px 88px;
      background: #f0e9dc;
      color: var(--ink);
      font-family: 'Gowun Batang', Georgia, serif;
      line-height: 1.95;
      font-size: 18px;
    }}
    main {{
      max-width: 760px;
      margin: 0 auto;
      background: var(--paper);
      padding: 64px 72px;
      border-radius: 6px;
      box-shadow: 0 24px 60px rgba(34, 30, 26, 0.12);
      border: 1px solid var(--border);
    }}
    header {{
      text-align: center;
      padding-bottom: 40px;
      margin-bottom: 44px;
      border-bottom: 1px solid var(--border);
    }}
    .genre-pill {{
      display: inline-block;
      font-size: 12px;
      letter-spacing: 0.16em;
      text-transform: uppercase;
      color: var(--accent);
      margin-bottom: 14px;
    }}
    header h1 {{
      font-size: 2.2rem;
      line-height: 1.3;
      margin: 0 0 10px;
      font-weight: 700;
    }}
    header .subtitle {{
      color: var(--muted);
      font-size: 1rem;
      margin: 0;
    }}
    .cover-wrap {{
      margin: 28px auto 0;
      max-width: 440px;
    }}
    .cover {{
      width: 100%;
      border-radius: 6px;
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.18);
    }}
    article h1 {{ font-size: 1.75rem; margin-top: 2.6rem; color: var(--ink); }}
    article h2 {{ font-size: 1.4rem; margin-top: 2.4rem; padding-bottom: 8px; border-bottom: 1px solid var(--border); }}
    article h3 {{ font-size: 1.15rem; margin-top: 1.8rem; color: var(--accent); }}
    article p {{ margin: 0 0 1.25em; text-align: justify; word-break: keep-all; }}
    blockquote {{
      margin: 1.8em 0;
      padding: 14px 24px;
      border-left: 3px solid var(--accent);
      background: rgba(166, 106, 46, 0.06);
      color: #423930;
      font-style: italic;
    }}
    hr.scene-break {{
      border: none;
      text-align: center;
      margin: 2.8em 0;
    }}
    hr.scene-break::before {{
      content: "✦   ✦   ✦";
      color: var(--accent);
      letter-spacing: 0.35em;
      font-size: 0.85rem;
    }}
    figure.illustration {{
      margin: 2.4em 0;
      text-align: center;
    }}
    figure.illustration img {{
      max-width: 100%;
      border-radius: 6px;
      box-shadow: 0 10px 28px rgba(34, 30, 26, 0.14);
    }}
    figure.illustration figcaption {{
      margin-top: 10px;
      font-size: 0.88rem;
      color: var(--muted);
    }}
    footer {{
      margin-top: 56px;
      padding-top: 24px;
      border-top: 1px solid var(--border);
      text-align: center;
      font-size: 0.82rem;
      color: var(--muted);
    }}
    @media print {{
      body {{ background: white; padding: 0; }}
      main {{ box-shadow: none; border: none; padding: 24px; max-width: 100%; }}
    }}
    @media (max-width: 640px) {{
      main {{ padding: 32px 24px; }}
    }}
  </style>
</head>
<body>
  <main>
    <header>
      <div class="genre-pill">{rating_prefix}{genre} · {format}</div>
      <h1>{title}</h1>
      <p class="subtitle">{book_title}{subtitle_suffix}</p>
      {cover_html}
    </header>
    <article>
      {body_html}
    </article>
    <footer>
      Created with StoryChat Atelier
    </footer>
  </main>
</body>
</html>
"#,
        title = escape_html(&work.title),
        book_title = escape_html(&book.title),
        subtitle_suffix = if book.subtitle.is_empty() {
            String::new()
        } else {
            format!(" — {}", escape_html(&book.subtitle))
        },
        genre = escape_html(&book.genre),
        rating_prefix = if book.is_adult { "[19+] " } else { "" },
        format = escape_html(&work.format),
        cover_html = cover_html,
        body_html = body_html
    );

    fs::write(&file_path, full_html)
        .map_err(|e| format!("Failed to write HTML export: {e}"))?;

    Ok(ExportResult {
        file_path: file_path.to_string_lossy().to_string(),
        folder_path: exports_dir.to_string_lossy().to_string(),
        format: "html".to_string(),
    })
}

pub fn export_work_as_markdown(
    db: &Database,
    book: &Book,
    work: &Work,
    images: &[LibraryImage],
) -> Result<ExportResult, String> {
    let exports_dir = db.book_exports_dir(&book.id)?;
    let slug = sanitize_filename(&work.title);
    let stamp = Utc::now().format("%Y%m%d_%H%M%S");
    let bundle_dir = exports_dir.join(format!("{slug}_{stamp}"));
    let images_dir = bundle_dir.join("images");
    fs::create_dir_all(&images_dir)
        .map_err(|e| format!("Failed to create markdown export images dir: {e}"))?;

    let image_map: HashMap<String, LibraryImage> = images
        .iter()
        .map(|img| (img.id.clone(), img.clone()))
        .collect();

    let img_re = inline_img_re();
    let mut counter = 0usize;

    let rewritten = img_re.replace_all(&work.content_markdown, |caps: &regex::Captures| {
        let alt = caps.get(1).map(|m| m.as_str()).unwrap_or("");
        let img_id = caps.get(2).map(|m| m.as_str()).unwrap_or("");
        if let Some(img) = image_map.get(img_id) {
            let src = Path::new(&img.file_path);
            if src.exists() {
                counter += 1;
                let ext = src
                    .extension()
                    .and_then(|e| e.to_str())
                    .unwrap_or("png");
                let filename = format!("scene_{counter:02}_{img_id}.{ext}");
                let dest = images_dir.join(&filename);
                if fs::copy(src, &dest).is_ok() {
                    return format!("![{alt}](./images/{filename})");
                }
            }
        }
        caps.get(0).map(|m| m.as_str()).unwrap_or("").to_string()
    });

    let header = format!(
        "# {}\n\n> **Book**: {} · **Genre**: {} · **Format**: {}{}\n\n---\n\n",
        work.title,
        book.title,
        book.genre,
        work.format,
        if book.is_adult { " · **Rating**: 19+" } else { "" }
    );
    let md_path = bundle_dir.join(format!("{slug}.md"));
    fs::write(&md_path, format!("{header}{rewritten}"))
        .map_err(|e| format!("Failed to write Markdown export: {e}"))?;

    Ok(ExportResult {
        file_path: md_path.to_string_lossy().to_string(),
        folder_path: bundle_dir.to_string_lossy().to_string(),
        format: "markdown".to_string(),
    })
}

pub fn open_path_in_explorer(target_path: &str) -> Result<(), String> {
    let p = Path::new(target_path);
    if !p.exists() {
        return Err(format!("Path does not exist: {target_path}"));
    }

    #[cfg(target_os = "windows")]
    {
        let mut cmd = std::process::Command::new("explorer");
        if p.is_file() {
            cmd.arg(format!("/select,{}", target_path));
        } else {
            cmd.arg(target_path);
        }
        cmd.spawn()
            .map_err(|e| format!("Failed to open Explorer: {e}"))?;
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(target_path)
            .spawn()
            .map_err(|e| format!("Failed to open Finder: {e}"))?;
    }

    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(target_path)
            .spawn()
            .map_err(|e| format!("Failed to open file manager: {e}"))?;
    }

    Ok(())
}

pub fn export_images_bundle(
    items: &[(String, String)],
    bundle_label: &str,
    format: &str,
    fallback_root: &Path,
) -> Result<ExportImagesResult, String> {
    if items.is_empty() {
        return Err("추출할 이미지를 먼저 선택해 주세요.".to_string());
    }

    let base_out = dirs::download_dir()
        .or_else(dirs::picture_dir)
        .unwrap_or_else(|| fallback_root.join("exports"));
    fs::create_dir_all(&base_out)
        .map_err(|e| format!("내보내기 폴더를 준비하지 못했어요: {e}"))?;

    let slug = sanitize_filename(bundle_label);
    let stamp = Utc::now().format("%Y%m%d_%H%M%S");
    let bundle_name = format!("StoryChat_{slug}_{stamp}");
    let is_zip = format.trim().eq_ignore_ascii_case("zip");

    let staging_dir = if is_zip {
        std::env::temp_dir().join(format!("{bundle_name}_stage"))
    } else {
        base_out.join(&bundle_name)
    };
    fs::create_dir_all(&staging_dir)
        .map_err(|e| format!("추출 폴더를 만들지 못했어요: {e}"))?;

    let mut copied = 0usize;
    for (idx, (src_str, label)) in items.iter().enumerate() {
        let src = Path::new(src_str.trim());
        if !src.is_file() {
            continue;
        }
        let ext = src
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("png")
            .to_lowercase();
        let item_slug = sanitize_filename(label);
        let short_slug: String = item_slug.chars().take(36).collect();
        let file_name = if short_slug.is_empty() || short_slug == "storychat_work" {
            format!("{:02}.{ext}", idx + 1)
        } else {
            format!("{:02}_{short_slug}.{ext}", idx + 1)
        };
        let dest = staging_dir.join(file_name);
        if fs::copy(src, &dest).is_ok() {
            copied += 1;
        }
    }

    if copied == 0 {
        let _ = fs::remove_dir_all(&staging_dir);
        return Err("추출할 수 있는 이미지 파일을 찾지 못했어요.".to_string());
    }

    if is_zip {
        let zip_path = base_out.join(format!("{bundle_name}.zip"));
        let mut tar_cmd = std::process::Command::new("tar");
        tar_cmd
            .current_dir(&staging_dir)
            .args(["-a", "-cf", &zip_path.to_string_lossy(), "."]);
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            tar_cmd.creation_flags(0x08000000);
        }
        let mut packed = tar_cmd
            .status()
            .map(|s| s.success() && zip_path.is_file())
            .unwrap_or(false);

        #[cfg(target_os = "windows")]
        if !packed {
            use std::os::windows::process::CommandExt;
            let ps_script = format!(
                "Compress-Archive -Path '{}' -DestinationPath '{}' -Force",
                staging_dir.join("*").to_string_lossy().replace('\'', "''"),
                zip_path.to_string_lossy().replace('\'', "''"),
            );
            packed = std::process::Command::new("powershell")
                .args(["-NoProfile", "-NonInteractive", "-Command", &ps_script])
                .creation_flags(0x08000000)
                .status()
                .map(|s| s.success() && zip_path.is_file())
                .unwrap_or(false);
        }

        let _ = fs::remove_dir_all(&staging_dir);
        if !packed {
            return Err("ZIP 압축 파일을 만들지 못했어요.".to_string());
        }

        let zip_str = zip_path.to_string_lossy().to_string();
        return Ok(ExportImagesResult {
            count: copied,
            path: zip_str,
            format: "zip".to_string(),
        });
    }

    let folder_str = staging_dir.to_string_lossy().to_string();
    Ok(ExportImagesResult {
        count: copied,
        path: folder_str,
        format: "folder".to_string(),
    })
}

#[cfg(test)]
mod export_tests {
    use super::*;

    #[test]
    fn export_images_bundle_copies_folder_and_packs_zip() {
        let tmp = std::env::temp_dir().join(format!("storychat_exp_test_{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&tmp).unwrap();
        let a = tmp.join("a.png");
        let b = tmp.join("b.webp");
        fs::write(&a, b"png-bytes").unwrap();
        fs::write(&b, b"webp-bytes").unwrap();

        let items = vec![
            (a.to_string_lossy().to_string(), "첫 장면".to_string()),
            (b.to_string_lossy().to_string(), "모션 장면".to_string()),
        ];

        let folder_res = export_images_bundle(&items, "TestBook", "folder", &tmp).unwrap();
        assert_eq!(folder_res.count, 2);
        assert!(Path::new(&folder_res.path).is_dir());
        let _ = fs::remove_dir_all(&folder_res.path);

        let zip_res = export_images_bundle(&items, "TestBook", "zip", &tmp).unwrap();
        assert_eq!(zip_res.count, 2);
        assert!(Path::new(&zip_res.path).is_file());
        let _ = fs::remove_file(&zip_res.path);

        let _ = fs::remove_dir_all(&tmp);
    }
}
