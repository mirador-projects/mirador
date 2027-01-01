//! Offline package template: embedded fonts/CSS, the standalone page script
//! and the offline HTML document shell.

use crate::core::assets::{ROBOTO_ITALIC, ROBOTO_MONO, ROBOTO_NORMAL, TABLE_LAYOUT_JS};
use crate::core::base64::base64_encode;

pub(crate) fn strip_font_faces(css: &str) -> String {
    let mut out = String::with_capacity(css.len());
    let mut rest = css;
    while let Some(index) = rest.find("@font-face") {
        out.push_str(&rest[..index]);
        let after = &rest[index + "@font-face".len()..];
        if let Some(end) = after.find('}') {
            rest = &after[end + 1..];
        } else {
            rest = "";
        }
    }
    out.push_str(rest);
    out
}

/// 导出离线包时只内嵌文档实际会用到的字体：正体总是需要；斜体按 em/i 等
/// 元素决定；Roboto Mono 仅在出现代码/等宽元素时内嵌。
pub(crate) fn offline_fonts_css(need_italic: bool, need_mono: bool) -> String {
    let face = |family: &str, style: &str, weight: &str, bytes: &[u8]| {
        format!(
            "@font-face{{font-family:\"{family}\";font-style:{style};font-weight:{weight};font-display:swap;src:url(\"data:font/woff2;base64,{}\") format(\"woff2\");}}",
            base64_encode(bytes)
        )
    };
    let mut faces = vec![face("Roboto", "normal", "100 900", ROBOTO_NORMAL)];
    if need_italic {
        faces.push(face("Roboto", "italic", "100 900", ROBOTO_ITALIC));
    }
    if need_mono {
        faces.push(face("Roboto Mono", "normal", "100 700", ROBOTO_MONO));
    }
    faces.join("\n")
}

pub(crate) const OFFLINE_EXTRA_CSS: &str = "\nhtml, body { height: auto; overflow: visible; }\nhtml { background: var(--surface); }\nbody { margin: 0; background: var(--surface); color: var(--fg); }\nbody > .doc-prose { padding: 0 16px 48px; }\n.doc-prose .markdown-body { max-width: min(1200px, calc(100vw - 32px)); margin: 0 auto; padding: 25px 30px 40px; }\nhtml.no-export-js .copy-btn { display: none; }\n@media print { .code-bar, .copy-btn { display: none; } body > .doc-prose { padding: 0; } .doc-prose .markdown-body { max-width: none; padding: 0; } }\n";

const OFFLINE_UI_SCRIPT: &str = r#"(function () {
  var COPY_ICON = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
  function language(code) {
    var match = (code.className || '').match(/(?:^|\s)language-([\w-]+)/);
    return match ? match[1] : '代码';
  }
  function addCopyUi() {
    var codes = document.querySelectorAll('.markdown-body pre > code');
    for (var i = 0; i < codes.length; i += 1) {
      var code = codes[i];
      var pre = code.parentElement;
      var block = pre.closest('.code-block');
      if (!block) {
        block = document.createElement('div');
        block.className = 'code-block';
        pre.parentNode.insertBefore(block, pre);
        block.appendChild(pre);
      }
      var bar = document.createElement('div');
      bar.className = 'code-bar';
      var lang = document.createElement('span');
      lang.className = 'lang';
      lang.textContent = language(code);
      var button = document.createElement('button');
      button.className = 'copy-btn';
      button.type = 'button';
      button.setAttribute('aria-label', '复制代码');
      button.setAttribute('aria-live', 'polite');
      button.innerHTML = COPY_ICON + '<span class="copy-label">复制</span>';
      bar.appendChild(lang);
      bar.appendChild(button);
      block.insertBefore(bar, pre);
      if (window.hljs && /(?:^|\s)language-[\w-]+/.test(code.className || '') && (code.textContent || '').length <= __MIRADOR_HIGHLIGHT_SKIP_CHARS__) {
        try { window.hljs.highlightElement(code); } catch (error) {}
      }
    }
  }
  addCopyUi();
})();"#;

/// One standalone offline page around already rewritten content.
pub(crate) fn offline_page_html(
    title: &str,
    prefix: &str,
    content: &str,
    normalized_theme: &str,
    normalized_palette: &str,
) -> String {
    let table_layout_js = TABLE_LAYOUT_JS.replace("</script", "<\\/script");
    let script = offline_page_script();
    format!(
        "<!doctype html><html lang=\"zh-CN\" class=\"no-export-js\" data-theme=\"{normalized_theme}\" data-palette=\"{normalized_palette}\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>{title}</title><link rel=\"stylesheet\" href=\"{prefix}_mirador/offline.css\"><script src=\"{prefix}_mirador/highlight.min.js\"></script></head><body><div class=\"doc-prose\" data-mirador-markdown=\"1\"><article class=\"markdown-body\">{content}</article></div><script>{table_layout_js}</script>{script}</body></html>"
    )
}

/// Offline-only copy UI/highlight setup plus the shared copy-feedback runtime
/// (`assets/export-copy-runtime.txt`, the single source also used by the
/// single-file HTML export). Cross-layer thresholds are filled in from
/// `src/core/export_rules.rs` so timing and highlight limits have one source.
pub(crate) fn offline_page_script() -> String {
    let shared = include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/web/src/contracts/export-copy-runtime.txt"
    ));
    format!(
        "<script>\n{}\n{}\n</script>",
        OFFLINE_UI_SCRIPT.trim(),
        shared.trim()
    )
    .replace(
        "__MIRADOR_HIGHLIGHT_SKIP_CHARS__",
        &crate::core::export_rules::highlight_skip_chars().to_string(),
    )
    .replace(
        "__MIRADOR_COPY_FEEDBACK_MS__",
        &crate::core::export_rules::copy_feedback_ms().to_string(),
    )
}
