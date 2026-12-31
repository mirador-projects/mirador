//! URL space and request root resolution.
//!
//! Single-root profiles keep the historic URL shape: every page lives at
//! `/<root-relative-path>` with no prefix, and `/_nav`/`/_archive` stay at the
//! origin root. Multi-root profiles mount each root at `/<encoded-name>/...`
//! and scope the root-related internal endpoints (`/<name>/_nav`,
//! `/<name>/_archive`). Origin-level assets and formatter endpoints
//! (`/_assets`, `/_format`) never carry a root prefix.

use std::path::Path;

use percent_encoding::{AsciiSet, CONTROLS, percent_decode_str, utf8_percent_encode};

use crate::roots::{RootEntry, RootSet};

/// Query key for internal-origin markers (`?__mirador=...`).
pub(super) const INTERNAL_QUERY_KEY: &str = "__mirador";
/// Settings-origin page path.
pub(super) const SETTINGS_PATH: &str = "/settings";
/// Settings-origin lock endpoint.
pub(super) const SETTINGS_LOCK_PATH: &str = "/settings/lock";
/// Clean settings page URL (the marker query used by forms and redirects).
pub(super) const SETTINGS_CLEAN_URL: &str = "/settings?__mirador=settings";

/// Encoding set for one server path segment. Keeps `:` literal (routing
/// segments may contain it and never form a scheme in this position) while
/// encoding spaces, `%`, separators (`/`, `\`), control bytes and the HTML /
/// query delimiters. Non-ASCII UTF-8 bytes are percent-encoded as well.
///
/// This is the single server URL path encoder: Markdown links use the
/// distinct `path_policy::LINK_SEGMENT_SET` (which also encodes `:`) and the
/// offline packager keeps its own literal-non-ASCII encoder for package-local
/// relative URLs; all three preserve their historic bytes.
const PATH_SEGMENT_SET: &AsciiSet = &CONTROLS
    .add(b' ')
    .add(b'"')
    .add(b'#')
    .add(b'<')
    .add(b'>')
    .add(b'?')
    .add(b'`')
    .add(b'{')
    .add(b'}')
    .add(b'%')
    .add(b'/')
    .add(b'\\');

/// Encode one server URL path segment.
pub fn encode_segment(value: &str) -> String {
    utf8_percent_encode(value, PATH_SEGMENT_SET).to_string()
}

/// Encode a root-relative path (`/` separates segments and stays literal).
pub fn encode_path(value: &str) -> String {
    value
        .split('/')
        .map(encode_segment)
        .collect::<Vec<_>>()
        .join("/")
}

/// Root selection card href for one configured root (`/<encoded-name>/`).
pub(super) fn root_selector_href(name: &str) -> String {
    format!("/{}/", encode_path(name))
}

/// Root-relative request path for an already-decoded archive target
/// (`/<encoded-target>`); used when re-entering the archive walker.
pub(super) fn archive_target_path(target_rel: &str) -> String {
    format!("/{}", encode_path(target_rel))
}

/// Asset route path (`/_assets/<name>`).
pub(super) fn asset_route_path(name: &str) -> String {
    format!("/_assets/{name}")
}

/// Internal asset URL with the asset marker and version query
/// (`/_assets/<name>?__mirador=asset&v=<version>`).
pub(super) fn asset_href(name: &str, version: &str) -> String {
    format!(
        "{}?{}=asset&v={version}",
        asset_route_path(name),
        INTERNAL_QUERY_KEY
    )
}

/// URL generator for one request's root. All page, redirect and action URLs
/// for that request go through this type so a root prefix cannot be forgotten.
#[derive(Debug, Clone)]
pub(super) struct UrlSpace {
    multi: bool,
    /// Empty for single-root profiles; `/<encoded-name>/` for multi-root.
    prefix: String,
    /// `/` for single-root; `/<encoded-name>/` for multi-root.
    root_home: String,
}

impl UrlSpace {
    pub(super) fn new(roots: &RootSet, entry: &RootEntry) -> Self {
        let multi = !roots.is_single();
        // Single-root pages keep `/<root-relative-path>`; multi-root pages use
        // `/<encoded-root>/<root-relative-path>`. `prefix` always starts and
        // ends with `/` so page/dir construction stays a plain concatenation.
        let prefix = if multi {
            root_selector_href(entry.name.as_str())
        } else {
            "/".to_string()
        };
        let root_home = prefix.clone();
        Self {
            multi,
            prefix,
            root_home,
        }
    }

    pub(super) fn is_multi(&self) -> bool {
        self.multi
    }

    /// The prefix used for Markdown root-relative links and page `href`s that
    /// always begin with `/` (`/` for single-root).
    pub(super) fn mount_prefix(&self) -> &str {
        if self.multi { &self.prefix } else { "/" }
    }

    /// Current root's home: `/` for single-root, `/<name>/` for multi-root.
    /// Every in-root "home" entry (topbar brand, breadcrumb root, error and
    /// empty-state home actions, client fallbacks) points here.
    pub(super) fn root_home(&self) -> &str {
        &self.root_home
    }

    /// Root selection page entry (`/`). Multi-root in-root chrome exposes this
    /// only through the explicit "返回目录页" button; rootless site-level pages
    /// keep it as their home. It is never the in-root home.
    pub(super) fn roots_page(&self) -> &'static str {
        "/"
    }

    /// Root-relative path → page URL (no trailing slash added).
    pub(super) fn page(&self, rel: &str) -> String {
        let rel = rel.trim_start_matches('/');
        if rel.is_empty() {
            self.root_home.clone()
        } else {
            format!("{}{}", self.prefix, encode_path(rel))
        }
    }

    /// Root-relative directory path → directory URL with a trailing slash.
    pub(super) fn dir(&self, rel: &str) -> String {
        let rel = rel.trim_matches('/');
        if rel.is_empty() {
            self.root_home.clone()
        } else {
            format!("{}{}/", self.prefix, encode_path(rel))
        }
    }

    /// Page URL with a query string (the query is appended verbatim).
    pub(super) fn page_query(&self, rel: &str, query: &str) -> String {
        let mut url = self.page(rel);
        if !query.is_empty() {
            url.push('?');
            url.push_str(query);
        }
        url
    }

    /// `?query` variant that keeps a directory's trailing slash.
    pub(super) fn dir_query(&self, rel: &str, query: &str) -> String {
        let mut url = self.dir(rel);
        if !query.is_empty() {
            url.push('?');
            url.push_str(query);
        }
        url
    }

    /// URL of one child entry inside a directory. `rel_dir` is the root-relative
    /// directory (empty at the root); `name` is the single entry name.
    pub(super) fn child(&self, rel_dir: &str, name: &str, is_dir: bool) -> String {
        let rel = if rel_dir.trim_matches('/').is_empty() {
            name.to_string()
        } else {
            format!("{}/{}", rel_dir.trim_matches('/'), name)
        };
        if is_dir {
            self.dir(&rel)
        } else {
            self.page(&rel)
        }
    }

    /// Root-scoped navigation API (`/<name>/_nav` in multi-root).
    pub(super) fn nav_api(&self) -> String {
        if self.multi {
            format!("{}_nav", self.prefix)
        } else {
            "/_nav".to_string()
        }
    }

    /// Root-scoped archive unlock endpoint (`/<name>/_archive` in multi-root).
    pub(super) fn archive_api(&self) -> String {
        if self.multi {
            format!("{}_archive", self.prefix)
        } else {
            "/_archive".to_string()
        }
    }

    /// Root-scoped global search endpoint (`/_search` in single-root,
    /// `/<name>/_search` in multi-root). Clients derive the same endpoint from
    /// the root prefix; the handler routes by the `_search` rel plus marker.
    #[allow(dead_code)]
    pub(super) fn search_api(&self) -> String {
        if self.multi {
            format!("{}_search", self.prefix)
        } else {
            "/_search".to_string()
        }
    }
}

/// Request-scoped root context: the ordered root entry plus its URL space and
/// display name.
#[derive(Clone)]
pub(super) struct RequestRoot {
    pub(super) entry: RootEntry,
    pub(super) display_name: String,
    pub(super) urls: UrlSpace,
}

impl RequestRoot {
    pub(super) fn new(roots: &RootSet, entry: &RootEntry) -> Self {
        Self {
            entry: entry.clone(),
            display_name: roots.display_name(entry),
            urls: UrlSpace::new(roots, entry),
        }
    }

    pub(super) fn path(&self) -> &Path {
        &self.entry.path
    }
}

/// What a request path names.
#[derive(Clone)]
pub(super) enum RouteTarget {
    /// Multi-root `/`: the root selection page.
    Selection,
    /// Content inside one root. `rel` is the decoded, root-relative path with
    /// leading slashes removed and any trailing slash preserved.
    Root {
        root: RequestRoot,
        rel: String,
        /// Multi-root `/<name>` without its trailing slash: 301 to `/<name>/`.
        redirect_root: bool,
    },
    /// A multi-root path whose first segment is not a configured root.
    UnknownRoot,
    /// The request path could not be percent-decoded as UTF-8.
    BadPath,
}

/// One resolved request path, decoded exactly once at the entry point.
#[derive(Clone)]
pub(super) struct ResolvedRoute {
    pub(super) target: RouteTarget,
}

impl RouteTarget {
    pub(super) fn root(&self) -> Option<&RequestRoot> {
        match self {
            Self::Root { root, .. } => Some(root),
            _ => None,
        }
    }
}

/// Resolve a raw request path against the active root set. Parsing is
/// deterministic: single-root profiles never interpret the first segment as a
/// root name, and multi-root profiles never fall back to a default root.
pub(super) fn resolve_route(roots: &RootSet, raw_path: &str) -> ResolvedRoute {
    let Ok(decoded) = percent_decode_str(raw_path).decode_utf8() else {
        return ResolvedRoute {
            target: RouteTarget::BadPath,
        };
    };
    let decoded = decoded.to_string();
    if roots.is_single() {
        let root = RequestRoot::new(roots, &roots.entries()[0]);
        return ResolvedRoute {
            target: RouteTarget::Root {
                root,
                rel: decoded.trim_start_matches('/').to_string(),
                redirect_root: false,
            },
        };
    }
    if decoded == "/" {
        return ResolvedRoute {
            target: RouteTarget::Selection,
        };
    }
    let without_leading = decoded.trim_start_matches('/');
    let (first, rest) = match without_leading.split_once('/') {
        Some((first, rest)) => (first, Some(rest)),
        None => (without_leading, None),
    };
    let Some(entry) = roots.iter().find(|entry| entry.name.as_str() == first) else {
        return ResolvedRoute {
            target: RouteTarget::UnknownRoot,
        };
    };
    let root = RequestRoot::new(roots, entry);
    let (rel, redirect_root) = match rest {
        None => (String::new(), true),
        Some(rest) => (rest.trim_start_matches('/').to_string(), false),
    };
    ResolvedRoute {
        target: RouteTarget::Root {
            root,
            rel,
            redirect_root,
        },
    }
}
