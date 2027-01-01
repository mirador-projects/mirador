//! Root selection page for multi-root profiles (UI-13).
//!
//! This is a standalone SSR document (not the application shell): no topbar,
//! navigation, breadcrumbs, page head or footer. Every root is one full-card
//! `<a>` whose accessible name is the root name. The background is a solid M3
//! tonal layer plus one oversized, tilted, filled Material Symbols `folder`;
//! hue, tilt, bleed and colour family derive deterministically from the root
//! name (never from directory contents or requests).

use axum::http::StatusCode;
use axum::response::Response;

use crate::core::html_escape::escape_html;
use crate::core::roots::RootEntry;

use crate::http::document::{DocumentHead, document_head};
use crate::http::page::appearance_pop_html;
use crate::http::respond::html_response;
use crate::http::security::{csp_header, random_nonce};
use crate::http::state::AppState;
use crate::http::url::root_selector_href;

/// Colour families a root may draw its tonal surface and folder from. The CSS
/// mixes these with `surface` / `primary` inside `@supports` and keeps a solid
/// fallback for older kernels.
const ROOT_CONTAINERS: [&str; 3] = [
    "var(--md-sys-color-primary-container)",
    "var(--md-sys-color-secondary-container)",
    "var(--md-sys-color-tertiary-container)",
];

const HEADING_ID: &str = "roots-heading";

/// FNV-1a 64-bit followed by a SplitMix64 avalanche. Deliberately independent
/// of `std::hash` (not stable across Rust releases) and of filesystem state.
fn root_seed(name: &str) -> u64 {
    let mut hash = 0xcbf2_9ce4_8422_2325u64;
    for byte in name.as_bytes() {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    let mut z = hash.wrapping_add(0x9e37_79b9_7f4a_7c15);
    z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
    z ^ (z >> 31)
}

/// Map one byte slice of the seed into `min..=max` with 8-bit resolution.
fn seeded_range(hash: u64, byte: u32, min: f64, max: f64) -> f64 {
    let t = ((hash >> (byte * 8)) & 0xff) as f64 / 255.0;
    min + (max - min) * t
}

/// Per-root visual parameters written as CSS custom properties on the card.
struct RootVisual {
    style: String,
}

impl RootVisual {
    fn for_name(name: &str) -> Self {
        let hash = root_seed(name);
        let container = ROOT_CONTAINERS[(hash % ROOT_CONTAINERS.len() as u64) as usize];
        // Ranges confirmed in the prototype: hue -40..40deg, tilt -20..-8deg,
        // right bleed 6..14%, bottom bleed 20..31%, folder scale 0.96..1.04.
        let hue = seeded_range(hash, 0, -40.0, 40.0);
        let tilt = seeded_range(hash, 1, -20.0, -8.0);
        let bleed_x = seeded_range(hash, 2, 6.0, 14.0);
        let bleed_y = seeded_range(hash, 3, 20.0, 31.0);
        let scale = seeded_range(hash, 4, 0.96, 1.04);
        let style = format!(
            "--root-container:{container};--root-hue:{hue:.1}deg;--root-tilt:{tilt:.1}deg;\
             --root-bleed-x:{bleed_x:.1}%;--root-bleed-y:{bleed_y:.1}%;--root-folder-scale:{scale:.2}"
        );
        Self { style }
    }
}

/// One root card: the whole island is the link, the accessible name is the
/// root name, and the folder glyph plus "进入目录" pill are hidden from AT.
fn card_html(entry: &RootEntry, index: usize) -> String {
    let name = entry.name.as_str();
    let href = root_selector_href(name);
    let visual = RootVisual::for_name(name);
    format!(
        "<li class=\"roots-item\">\
         <a class=\"root-card\" href=\"{href}\" data-root-card data-root-index=\"{index}\" \
         data-root-name=\"{name_attr}\" style=\"{style}\">\
         <span class=\"root-card-bg\" aria-hidden=\"true\">\
         <span class=\"icon icon--filled material-symbols-rounded root-card-folder\" \
         data-icon=\"folder\" aria-hidden=\"true\"></span></span>\
         <span class=\"root-card-name\">{name_text}</span>\
         <span class=\"root-card-enter\" aria-hidden=\"true\">进入目录\
         <span class=\"icon material-symbols-rounded root-card-chevron\" \
         data-icon=\"chevron_right\" aria-hidden=\"true\"></span></span>\
         </a></li>",
        href = escape_html(&href),
        index = index,
        name_attr = escape_html(name),
        style = escape_html(&visual.style),
        name_text = escape_html(name),
    )
}

/// Two-column geometry (2 or 4 roots) keeps 16:9 cards; three-column geometry
/// (3 or 5+ roots, and 641–759px where 3 columns fold down to 2) keeps 4:3.
fn grid_columns(count: usize) -> &'static str {
    match count {
        2 | 4 => "two",
        _ => "three",
    }
}

/// Standalone body: hidden H1 + root grid + the shared appearance button and
/// popover. No topbar, navigation, breadcrumb, page head or footer.
fn selection_body(state: &AppState) -> String {
    let count = state.roots().len();
    let cards = state
        .roots()
        .iter()
        .enumerate()
        .map(|(index, entry)| card_html(entry, index))
        .collect::<String>();
    let appearance = appearance_pop_html(&crate::core::theme::palette_options_html());
    format!(
        "<main class=\"roots-main\" aria-labelledby=\"{HEADING_ID}\">\
         <h1 class=\"sr-only\" id=\"{HEADING_ID}\">选择目录</h1>\
         <ul class=\"roots-grid\" data-roots-grid data-root-count=\"{count}\" \
         data-root-columns=\"{columns}\">{cards}</ul></main>{appearance}",
        columns = grid_columns(count),
    )
}

pub(crate) async fn selection_page(state: &AppState, is_head: bool) -> Response {
    let nonce = random_nonce();
    let version = crate::core::assets::asset_version();
    let head = document_head(
        version,
        &nonce,
        &DocumentHead {
            html_class: "js roots-standalone-html",
            title: "选择目录",
            description: None,
            noindex: true,
            style_links: "",
            scripts: "",
        },
    );
    let body = selection_body(state);
    let html = format!(
        "{head}<body class=\"roots-standalone-body\" data-page=\"roots\" \
         data-islands=\"appearance roots\">{body}</body></html>"
    );
    let extra_headers = vec![("Content-Security-Policy", csp_header(&nonce))];
    html_response(StatusCode::OK, html, is_head, &extra_headers)
}
