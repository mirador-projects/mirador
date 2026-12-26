//! UI-04: theme manifest, boot script, appearance overlay and palette tokens.

use super::common::*;
use mirador::theme;

const PALETTES: [(&str, &str); 6] = [
    ("tide", "潮蓝"),
    ("fog", "雾蓝灰"),
    ("moss", "苔绿"),
    ("clay", "暖陶"),
    ("dusk", "暮紫"),
    ("rose", "玫灰"),
];

fn token_map(block: &str) -> Vec<(String, String)> {
    let mut tokens = css_tokens(block);
    tokens.sort();
    tokens
}

fn token_value(block: &str, name: &str) -> Option<String> {
    css_tokens(block)
        .into_iter()
        .find(|(key, _)| key == name)
        .map(|(_, value)| value)
}

#[test]
fn manifest_is_the_single_source_for_defaults_and_palettes() {
    let ids: Vec<&str> = theme::palettes().iter().map(|p| p.id.as_str()).collect();
    let labels: Vec<&str> = theme::palettes().iter().map(|p| p.label.as_str()).collect();
    assert_eq!(ids, PALETTES.map(|(id, _)| id));
    assert_eq!(labels, PALETTES.map(|(_, label)| label));
    assert_eq!(theme::default_palette(), "tide");
    assert_eq!(theme::export_default_theme(), "light");
    assert!(theme::is_palette("tide") && theme::is_palette("rose"));
    assert!(!theme::is_palette("neon") && !theme::is_palette(""));
    assert_eq!(theme::normalize_palette("dusk"), "dusk");
    assert_eq!(theme::normalize_palette("neon"), "tide");
    assert_eq!(theme::normalize_export_theme("dark"), "dark");
    assert_eq!(theme::normalize_export_theme("sepia"), "light");

    let options = theme::palette_options_html();
    assert_eq!(options.matches("data-palette-opt=").count(), 6);
    let mut cursor = 0usize;
    for (id, label) in PALETTES {
        let marker = format!("data-palette-opt=\"{id}\"");
        let index = options[cursor..]
            .find(&marker)
            .unwrap_or_else(|| panic!("missing palette option {id}"));
        cursor += index + marker.len();
        let start = options[..cursor].rfind("<button").unwrap();
        let end = cursor + options[cursor..].find("</button>").unwrap();
        let button = &options[start..end];
        assert!(
            button.contains(&format!(
                "<span class=\"palette-dot\" aria-hidden=\"true\"></span>{label}"
            )),
            "{button}"
        );
        assert!(button.contains("role=\"radio\""));
        let expected = if id == "tide" {
            "aria-checked=\"true\""
        } else {
            "aria-checked=\"false\""
        };
        assert!(button.contains(expected), "{id}: {button}");
    }
}

#[test]
fn boot_script_whitelists_manifest_and_falls_back_to_tide() {
    let script = theme::theme_boot_script("nonce-123");
    assert!(script.starts_with("<script nonce=\"nonce-123\">"));
    assert!(script.ends_with("</script>"));
    for needle in [
        "d.classList.remove('no-js');d.classList.add('js')",
        "var t=localStorage.getItem('mirador-theme')",
        "var p=localStorage.getItem('mirador-palette')",
        "if(t==='light'||t==='dark'){d.dataset.theme=t;d.dataset.themeMode=t;}",
        "else if(t==='system'){d.dataset.themeMode='system';}",
        "else{d.dataset.palette='tide';}",
        "catch(e){}",
    ] {
        assert!(script.contains(needle), "boot script missing {needle}");
    }
    assert!(
        script.contains("p==='tide'||p==='fog'||p==='moss'||p==='clay'||p==='dusk'||p==='rose'")
    );
    assert!(!script.contains("p==='neon'"));
    assert!(!script.contains("innerHTML") && !script.contains("document.write"));
}

#[tokio::test]
async fn appearance_overlay_markup_exposes_six_palettes_and_three_modes() {
    let state = state("UI-04");
    let body = get(&state, "/doc.md").await.body;
    let pop = between(
        &body,
        "<div class=\"appearance-pop\" id=\"appearance-pop\" hidden>",
        "<span class=\"theme-status\"",
    );
    assert!(!pop.is_empty());
    assert!(pop.contains("id=\"appearance-palette-label\">色板<"));
    assert!(pop.contains("id=\"appearance-theme-label\">明暗<"));
    assert_eq!(pop.matches("role=\"radiogroup\"").count(), 2);
    assert!(pop.contains("aria-labelledby=\"appearance-palette-label\""));
    assert!(pop.contains("aria-labelledby=\"appearance-theme-label\""));
    assert_eq!(pop.matches("data-palette-opt=\"").count(), 6);
    assert_eq!(pop.matches("data-theme-opt=\"").count(), 3);
    for (id, label) in PALETTES {
        assert!(
            pop.contains(&format!("data-palette-opt=\"{id}\"")),
            "missing palette {id}"
        );
        assert!(pop.contains(label), "missing label {label}");
    }
    for (id, label) in [("system", "跟随系统"), ("light", "浅色"), ("dark", "深色")] {
        assert!(
            pop.contains(&format!("data-theme-opt=\"{id}\"")),
            "missing theme {id}"
        );
        assert!(pop.contains(label), "missing theme label {label}");
    }
    assert!(body.contains("id=\"appearance-status\" role=\"status\" aria-live=\"polite\""));
    assert!(pop.contains("data-icon=\"brightness_auto\""));
    assert!(pop.contains("data-icon=\"light_mode\""));
    assert!(pop.contains("data-icon=\"dark_mode\""));
    let toggle = between(&body, "class=\"icon-btn appearance-toggle\"", ">");
    assert!(toggle.contains("aria-label=\"外观：Material 3，跟随系统\""));
    assert!(toggle.contains("aria-expanded=\"false\""));
    assert!(toggle.contains("aria-controls=\"appearance-pop\""));
    assert!(toggle.contains("data-tip=\"Material 3 · 跟随系统\""));
    // Six swatch rules, one per manifest palette.
    let css = normalized_css();
    for (id, _) in PALETTES {
        let block = css_block(&css, &format!(".palette-opt[data-palette-opt=\"{id}\"]"));
        assert!(block.contains("--swatch-primary: #"));
        assert!(block.contains("--swatch-secondary: #"));
    }
    assert!(css.contains(".palette-dot { width: 16px; height: 16px; border-radius: 50%;"));
}

#[test]
fn six_palettes_both_dark_copies_are_token_identical_and_role_complete() {
    let css = normalized_css();
    let ids: Vec<&str> = PALETTES.iter().map(|(id, _)| *id).collect();

    let root = css_block(&css, ":root");
    assert!(!root.is_empty(), "default :root block");
    let root_map = token_map(&root);
    assert!(token_value(&root, "--md-sys-color-primary").is_some());

    let default_system = css_block(&css, "html:not([data-theme=\"light\"])");
    let default_manual = css_block(&css, "html[data-theme=\"dark\"]");
    assert!(default_system.contains("--md-sys-color-primary"));
    assert!(default_manual.contains("--md-sys-color-primary"));
    assert_eq!(
        token_map(&default_system),
        token_map(&default_manual),
        "tide system/manual dark copies drifted"
    );

    let light_blocks: Vec<(String, String)> = ids
        .iter()
        .filter(|id| **id != "tide")
        .map(|id| {
            let block = css_block(&css, &format!("html[data-palette=\"{id}\"]"));
            assert!(!block.is_empty(), "missing light block for {id}");
            (id.to_string(), block)
        })
        .collect();
    assert_eq!(light_blocks.len(), 5);
    let role_keys: Vec<String> = token_map(&light_blocks[0].1)
        .into_iter()
        .map(|(k, _)| k)
        .collect();
    let root_keys: Vec<String> = root_map.iter().map(|(k, _)| k.clone()).collect();
    let default_dark_keys: Vec<String> = token_map(&default_system)
        .into_iter()
        .map(|(k, _)| k)
        .collect();
    for key in &role_keys {
        assert!(
            root_keys.contains(key),
            "default :root missing role token {key}"
        );
        assert!(
            default_dark_keys.contains(key),
            "tide dark blocks missing role token {key}"
        );
    }
    for (id, light) in &light_blocks {
        assert_eq!(
            token_map(light)
                .into_iter()
                .map(|(k, _)| k)
                .collect::<Vec<_>>(),
            role_keys,
            "{id} light token set diverges"
        );
        let system = css_block(
            &css,
            &format!("html:not([data-theme=\"light\"])[data-palette=\"{id}\"]"),
        );
        let manual = css_block(
            &css,
            &format!("html[data-theme=\"dark\"][data-palette=\"{id}\"]"),
        );
        assert!(
            !system.is_empty() && !manual.is_empty(),
            "{id} dark blocks missing"
        );
        assert_eq!(
            token_map(&system),
            token_map(&manual),
            "{id} system/manual dark copies drifted"
        );
        assert_eq!(
            token_map(&system)
                .into_iter()
                .map(|(k, _)| k)
                .collect::<Vec<_>>(),
            role_keys,
            "{id} dark token set diverges"
        );
    }

    // Every palette has its own primary in light and dark; system/manual match.
    let mut light_primaries = Vec::new();
    let mut dark_primaries = Vec::new();
    for id in &ids {
        let light = if *id == "tide" {
            token_value(&root, "--md-sys-color-primary").unwrap()
        } else {
            token_value(
                &css_block(&css, &format!("html[data-palette=\"{id}\"]")),
                "--md-sys-color-primary",
            )
            .unwrap()
        };
        let dark = if *id == "tide" {
            token_value(&default_system, "--md-sys-color-primary").unwrap()
        } else {
            token_value(
                &css_block(
                    &css,
                    &format!("html:not([data-theme=\"light\"])[data-palette=\"{id}\"]"),
                ),
                "--md-sys-color-primary",
            )
            .unwrap()
        };
        assert_ne!(light, dark, "{id} light and dark primary must differ");
        light_primaries.push(light);
        dark_primaries.push(dark);
    }
    light_primaries.sort();
    light_primaries.dedup();
    dark_primaries.sort();
    dark_primaries.dedup();
    assert_eq!(
        light_primaries.len(),
        6,
        "six light primaries must be distinct"
    );
    assert_eq!(
        dark_primaries.len(),
        6,
        "six dark primaries must be distinct"
    );

    // Swatches stay distinct too.
    let mut swatches = Vec::new();
    for id in &ids {
        let block = css_block(&css, &format!(".palette-opt[data-palette-opt=\"{id}\"]"));
        let primary = token_value(&block, "--swatch-primary").unwrap();
        let secondary = token_value(&block, "--swatch-secondary").unwrap();
        swatches.push(format!("{primary}|{secondary}"));
    }
    swatches.sort();
    swatches.dedup();
    assert_eq!(swatches.len(), 6);
}

#[test]
fn dark_tokens_are_screen_only_and_print_and_color_mix_fallbacks_exist() {
    let css = normalized_css();
    assert!(
        !css.contains("@media (prefers-color-scheme: dark)"),
        "dark media must include screen"
    );
    assert!(css.contains("@media screen and (prefers-color-scheme: dark) {"));
    assert!(css.contains("@media screen { html[data-theme=\"dark\"] {"));
    assert!(css.contains(
        "@media print { html { color-scheme: light; } html, body { background: #ffffff !important;"
    ));
    // Static rgba fallbacks live in :root, color-mix overrides only under @supports.
    let root = css_block(&css, ":root");
    assert!(
        token_value(&root, "--md-sys-color-accent-soft")
            .unwrap()
            .starts_with("rgba(")
    );
    assert!(
        token_value(&root, "--topbar-bg")
            .unwrap()
            .starts_with("rgba(")
    );
    assert!(css.contains("@supports (color: color-mix(in srgb, red, blue)) {"));
    assert!(css.contains("--md-sys-color-accent-soft: color-mix(in srgb, var(--md-sys-color-primary) 10%, transparent);"));
    assert!(css.contains("--media-bg: color-mix(in srgb, #FFFFFF 18%, transparent);"));
    // dvh keeps the vh fallback.
    assert!(css.contains("height: 100vh; height: 100dvh;"));
}
