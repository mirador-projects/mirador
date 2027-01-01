//! Shared page-chrome builders and the client-facing shell chrome contract.
//!
//! Direct pages (`page::html_page`) and the fast application shell
//! (`server::app_shell`) both render topbar, breadcrumb and navigation chrome
//! from these builders. `shell_chrome_json` is serialized into
//! `body[data-shell-chrome]` so `web/src/shell/app-shell.ts` can update the
//! chrome without hard-coding the server markup.

use crate::core::html_escape::escape_html;

use crate::http::url::RequestRoot;

/// Topbar heading fragment shared by direct pages and the application shell.
pub(crate) fn topbar_title_html(title: Option<&str>) -> String {
    title
        .map(|title| {
            format!(
                "<div class=\"topbar-title\"><h1>{}</h1></div>",
                escape_html(title)
            )
        })
        .unwrap_or_default()
}

/// Breadcrumb band shared by direct pages and the application shell.
pub(crate) fn gap_crumb_wrap(crumbs: Option<&str>) -> String {
    crumbs
        .map(|crumbs| format!("<div class=\"gap-crumb\">{crumbs}</div>"))
        .unwrap_or_default()
}

/// Root container classes shared by direct pages and the application shell.
pub(crate) fn app_class(has_gap_crumb: bool) -> String {
    if has_gap_crumb {
        format!("app {SHELL_CHROME_HAS_GAP_CRUMB}")
    } else {
        "app".to_string()
    }
}

/// Shell container classes shared by direct pages and the application shell.
pub(crate) fn shell_class(has_toc: bool) -> String {
    if has_toc {
        format!("shell {SHELL_CHROME_HAS_TOC}")
    } else {
        "shell".to_string()
    }
}

/// Root-scoped body attributes shared by direct pages and the application shell.
/// `None` covers site-level pages that are outside every mounted root.
pub(crate) struct RootAttrs {
    pub(crate) name: String,
    pub(crate) prefix: String,
    pub(crate) home: String,
    pub(crate) multi: &'static str,
    pub(crate) nav_api: String,
}

pub(crate) fn root_attrs(root: Option<&RequestRoot>) -> RootAttrs {
    match root {
        Some(root) => RootAttrs {
            name: root.display_name.clone(),
            prefix: root.urls.mount_prefix().to_string(),
            home: root.urls.root_home().to_string(),
            multi: if root.urls.is_multi() { "1" } else { "0" },
            nav_api: root.urls.nav_api(),
        },
        None => RootAttrs {
            name: String::new(),
            prefix: "/".to_string(),
            home: "/".to_string(),
            multi: "0",
            nav_api: String::new(),
        },
    }
}

/// Navigation panel chrome shared by direct pages and the application shell.
pub(crate) fn nav_chrome_html(root: Option<&RequestRoot>) -> String {
    root.map(|root| {
        format!(
            "<aside class=\"nav-panel\" id=\"nav-panel\" data-root=\"{root}\" aria-label=\"全站导航\" aria-hidden=\"true\"></aside>\
             <div class=\"nav-scrim\" id=\"nav-scrim\"></div>",
            root = escape_html(&root.display_name)
        )
    })
    .unwrap_or_default()
}

/// Stable client-facing contract for the parts of the page chrome the
/// application shell updates in place after swapping page content.
///
/// `app_shell.rs` serializes this table into `body[data-shell-chrome]`;
/// `web/src/shell/app-shell.ts` reads selectors and creation specs from that
/// attribute instead of hard-coding the server markup. Direct pages and the
/// shell render the same elements; `ui_12_app_shell` asserts every selector,
/// tag, class, id and label below resolves in the real HTML.
const SHELL_CHROME_SELECTORS: &[(&str, &str)] = &[
    ("topbar", ".topbar"),
    ("title", ".topbar-title"),
    ("actions", ".topbar-actions"),
    ("app", ".app"),
    ("crumbs", ".gap-crumb"),
    ("nav", ".nav-panel"),
    ("shell", "#shell"),
    ("toc", "#toc-rail"),
    ("main", ".main"),
    ("card", ".content-card"),
];

/// Elements the client may create when a page has no title, breadcrumb or TOC
/// rail in the shell (directory pages, non-document pages, cross-type routes).
const SHELL_CHROME_CREATE: &[ShellChromeNode] = &[
    ShellChromeNode {
        key: "title",
        tag: "div",
        class: "topbar-title",
        id: "",
        label: "",
    },
    ShellChromeNode {
        key: "crumbs",
        tag: "div",
        class: "gap-crumb",
        id: "",
        label: "",
    },
    ShellChromeNode {
        key: "toc",
        tag: "aside",
        class: "toc-rail",
        id: "toc-rail",
        label: "本页目录",
    },
];

struct ShellChromeNode {
    key: &'static str,
    tag: &'static str,
    class: &'static str,
    id: &'static str,
    label: &'static str,
}

/// CSS state classes the client toggles on server-owned chrome elements.
const SHELL_CHROME_HAS_GAP_CRUMB: &str = "has-gap-crumb";
const SHELL_CHROME_HAS_TOC: &str = "has-toc";

pub(crate) fn shell_chrome_json() -> String {
    let selectors: serde_json::Map<String, serde_json::Value> = SHELL_CHROME_SELECTORS
        .iter()
        .map(|(key, selector)| {
            (
                (*key).to_string(),
                serde_json::Value::String((*selector).to_string()),
            )
        })
        .collect();
    let create: serde_json::Map<String, serde_json::Value> = SHELL_CHROME_CREATE
        .iter()
        .map(|node| {
            let mut spec = serde_json::Map::new();
            spec.insert(
                "tag".to_string(),
                serde_json::Value::String(node.tag.to_string()),
            );
            spec.insert(
                "class".to_string(),
                serde_json::Value::String(node.class.to_string()),
            );
            if !node.id.is_empty() {
                spec.insert(
                    "id".to_string(),
                    serde_json::Value::String(node.id.to_string()),
                );
            }
            if !node.label.is_empty() {
                spec.insert(
                    "label".to_string(),
                    serde_json::Value::String(node.label.to_string()),
                );
            }
            (node.key.to_string(), serde_json::Value::Object(spec))
        })
        .collect();
    serde_json::json!({
        "selectors": selectors,
        "create": create,
        "states": {
            "gapCrumb": SHELL_CHROME_HAS_GAP_CRUMB,
            "toc": SHELL_CHROME_HAS_TOC,
        },
    })
    .to_string()
}
