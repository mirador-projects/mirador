//! Directory listings and archive browsing: the directory page, virtual
//! archive paths and the archive container download entry.
//!
//! Moved out of `server.rs` as part of #173 (browse subdomain). Behaviour,
//! templates, routes and copy are unchanged.

use super::archive_unlock::{self, ArchiveAccess};
use super::*;
use zeroize::Zeroizing;

pub(super) async fn load_archive(
    state: &AppState,
    root: &RequestRoot,
    request: &ArchiveRequest,
    is_head: bool,
    access: &mut ArchiveAccess,
) -> Result<Arc<Extracted>, Box<Response>> {
    // A password remembered by this browser session (or the one candidate
    // password from an unlock POST) is tried before asking again.
    if let Some(password) = access.password_for(&request.path) {
        match extract_archive_once(state, request, Some(password)).await {
            Ok(extracted) => return Ok(extracted),
            Err(ExtractFailure::PasswordRequired) => {}
            Err(ExtractFailure::Error(error))
                if error.kind == archive::ArchiveErrorKind::BadPassword =>
            {
                // The archive changed (or its password was rotated) after the
                // session grant: drop the stale session and ask again from the
                // outermost layer instead of showing a dead-end error page.
                access.revoke();
            }
            Err(ExtractFailure::Error(error)) => {
                access.last_error = Some(error.clone());
                return Err(Box::new(
                    archive_error_response(state, root, &error, is_head).await,
                ));
            }
        }
    }
    // Plain archives stay zero-touch: no password is needed or remembered.
    match extract_archive_once(state, request, None).await {
        Ok(extracted) => return Ok(extracted),
        Err(ExtractFailure::Error(error)) => {
            access.last_error = Some(error.clone());
            return Err(Box::new(
                archive_error_response(state, root, &error, is_head).await,
            ));
        }
        Err(ExtractFailure::PasswordRequired) => {}
    }
    // One unlock POST carries one candidate password; it is used for the
    // first layer that still needs one. A later encrypted layer is asked
    // separately on the next round.
    if let Some(candidate) = access.take_candidate() {
        match extract_archive_once(state, request, Some(candidate.clone())).await {
            Ok(extracted) => {
                access.grant(&request.path, &candidate);
                return Ok(extracted);
            }
            Err(ExtractFailure::PasswordRequired) => {}
            Err(ExtractFailure::Error(error)) => {
                access.last_error = Some(error.clone());
                if error.kind == archive::ArchiveErrorKind::BadPassword {
                    access.pending = Some(access.prompt_for(request));
                    access.bad_password = Some(error.clone());
                }
                return Err(Box::new(
                    archive_error_response(state, root, &error, is_head).await,
                ));
            }
        }
    }
    // Fresh entry/refresh: drop the grants so the outermost layer is asked
    // again. In-archive link navigation (and the request right after an
    // unlock) keeps the session and only asks for still-locked layers.
    if access.denied_grants() {
        access.revoke();
    }
    access.pending = Some(access.prompt_for(request));
    Err(Box::new(
        archive_unlock::unlock_page(state, access, None, is_head).await,
    ))
}

enum ExtractFailure {
    PasswordRequired,
    Error(archive::ArchiveError),
}

async fn extract_archive_once(
    state: &AppState,
    request: &ArchiveRequest,
    password: Option<Zeroizing<String>>,
) -> Result<Arc<Extracted>, ExtractFailure> {
    let store = state.archives.clone();
    let request = request.clone();
    match tokio::task::spawn_blocking(move || {
        store.get_with_access(&request, password.as_ref().map(|p| p.as_str()))
    })
    .await
    {
        Ok(Ok(extracted)) => Ok(extracted),
        Ok(Err(error)) => match error.kind {
            archive::ArchiveErrorKind::PasswordRequired => Err(ExtractFailure::PasswordRequired),
            _ => Err(ExtractFailure::Error(error)),
        },
        Err(_) => Err(ExtractFailure::Error(archive::ArchiveError::new(
            "压缩包解压失败",
        ))),
    }
}

async fn archive_error_response(
    state: &AppState,
    root: &RequestRoot,
    error: &archive::ArchiveError,
    is_head: bool,
) -> Response {
    let status = if error.is_too_large() {
        StatusCode::PAYLOAD_TOO_LARGE
    } else {
        StatusCode::BAD_REQUEST
    };
    let copy = error.copy();
    error_page_titled(
        state,
        Some(root),
        status,
        copy.title,
        &copy.message,
        copy.advice,
        is_head,
    )
    .await
}

/// Where a walked virtual path ended up.
enum WalkKind {
    Dir,
    File,
    /// An archive that is allowed to be entered by the depth limit, but was
    /// requested as a file (`/a.zip/b.zip` without a trailing slash, a
    /// container download, or the static HTML origin).
    Container {
        size: u64,
    },
}

pub(super) struct ArchiveWalk {
    /// Outermost-to-innermost extractions. Keeping every `Arc` alive for the
    /// duration of the request prevents cache eviction from deleting a parent
    /// tree while a nested entry is still being served.
    layers: Vec<Arc<Extracted>>,
    archive_size: u64,
    /// Virtual URL prefix of the innermost archive (`outer.zip/inner.zip`).
    archive_rel: String,
    /// Real path in the innermost extraction cache.
    path: PathBuf,
    /// Virtual rel of the target (`outer.zip/inner.zip/docs/a.md`).
    rel: String,
    kind: WalkKind,
}

struct ArchiveView {
    download_href: String,
    size: u64,
    entries: usize,
    skipped: archive::SkippedEntries,
    /// How many archive layers the current virtual directory sits inside
    /// (outermost = 1). Used to show the depth-limit notice.
    depth: usize,
}

fn archive_view_for(
    root: &RequestRoot,
    archive_rel: &str,
    layers: &[Arc<Extracted>],
    size: u64,
) -> ArchiveView {
    let skipped = layers
        .iter()
        .fold(archive::SkippedEntries::default(), |acc, layer| {
            acc.merged(layer.skipped)
        });
    ArchiveView {
        download_href: root.urls.page_query(archive_rel, "download=1"),
        size,
        entries: layers.last().map_or(0, |layer| layer.entries),
        skipped,
        depth: layers.len(),
    }
}

#[allow(clippy::too_many_arguments)]
pub(super) async fn handle_archive(
    state: &AppState,
    root: &RequestRoot,
    request: &ArchiveRequest,
    rel: &str,
    raw_path: &str,
    uri: &Uri,
    query: &HashMap<String, String>,
    headers: &HeaderMap,
    is_head: bool,
) -> Response {
    let mut access = ArchiveAccess::from_request(state, root, headers, rel, uri.query());
    access.set_outer_archive(&request.archive_rel);
    archive_unlock::apply_entry_gate(&mut access, headers);
    let mut response = handle_archive_with_access(
        state,
        root,
        request,
        raw_path,
        uri,
        query,
        headers,
        is_head,
        &mut access,
    )
    .await;
    access.apply_cookie(&mut response);
    response
}

#[allow(clippy::too_many_arguments)]
async fn handle_archive_with_access(
    state: &AppState,
    root: &RequestRoot,
    request: &ArchiveRequest,
    raw_path: &str,
    uri: &Uri,
    query: &HashMap<String, String>,
    headers: &HeaderMap,
    is_head: bool,
    access: &mut ArchiveAccess,
) -> Response {
    let explicit_download = query.get("download").is_some_and(|value| value == "1");
    let entry = request.entry_rel.trim_matches('/');
    if entry.is_empty() {
        return handle_archive_root(state, root, request, raw_path, uri, query, is_head, access)
            .await;
    }

    let outer = match load_archive(state, root, request, is_head, access).await {
        Ok(extracted) => extracted,
        Err(response) => return *response,
    };
    let walk = match walk_archive(
        state, root, request, outer, raw_path, query, is_head, access,
    )
    .await
    {
        Ok(walk) => walk,
        Err(response) => return response,
    };
    match walk.kind {
        WalkKind::Container { size } => {
            if explicit_download {
                let info = classify(&walk.path).await;
                return serve_file(state, root, &walk.path, &info, size, true, is_head).await;
            }
            let location = root.urls.dir_query(&walk.rel, uri.query().unwrap_or(""));
            redirect(&location)
        }
        WalkKind::Dir => {
            serve_archive_directory(state, root, &walk, raw_path, uri, query, is_head).await
        }
        WalkKind::File => {
            let (size, mtime) = match tokio::fs::metadata(&walk.path).await {
                Ok(metadata) => (
                    metadata.len(),
                    metadata.modified().unwrap_or(SystemTime::UNIX_EPOCH),
                ),
                Err(_) => {
                    return error_page(
                        state,
                        Some(root),
                        StatusCode::NOT_FOUND,
                        "压缩包中没有这个条目",
                        is_head,
                    )
                    .await;
                }
            };
            if let Some(response) =
                archive_offline::handle_offline(state, root, &walk, query, is_head).await
            {
                return response;
            }
            handle_file(
                state,
                root,
                &walk.path,
                &walk.rel,
                size,
                mtime,
                headers,
                uri,
                query,
                is_head,
                Some(access),
            )
            .await
        }
    }
}

/// `/a.zip` - a real archive container (never a nested layer).
#[allow(clippy::too_many_arguments)]
async fn handle_archive_root(
    state: &AppState,
    root: &RequestRoot,
    request: &ArchiveRequest,
    raw_path: &str,
    uri: &Uri,
    query: &HashMap<String, String>,
    is_head: bool,
    access: &mut ArchiveAccess,
) -> Response {
    if query.get("download").is_some_and(|value| value == "1") {
        let info = classify(&request.path).await;
        return serve_file(
            state,
            root,
            &request.path,
            &info,
            request.size,
            true,
            is_head,
        )
        .await;
    }
    if !raw_path.ends_with('/') {
        let location = root
            .urls
            .dir_query(&request.archive_rel, uri.query().unwrap_or(""));
        return redirect(&location);
    }
    let extracted = match load_archive(state, root, request, is_head, access).await {
        Ok(extracted) => extracted,
        Err(response) => return *response,
    };
    if query.get("download").is_some_and(|value| value == "zip") {
        return directory_zip(
            state,
            root,
            &extracted.root,
            &request.archive_rel,
            query,
            is_head,
        )
        .await;
    }
    let layers = [extracted.clone()];
    let view = archive_view_for(root, &request.archive_rel, &layers, request.size);
    list_dir_with(
        state,
        root,
        &extracted.root,
        &request.archive_rel,
        is_head,
        Some(&view),
    )
    .await
}

/// Bad-walk outcomes share one error page.
#[derive(Clone, Copy)]
enum WalkFault {
    BadPath,
    NotFound,
    Forbidden,
}

impl WalkFault {
    fn status(self) -> StatusCode {
        match self {
            Self::BadPath => StatusCode::BAD_REQUEST,
            Self::NotFound => StatusCode::NOT_FOUND,
            Self::Forbidden => StatusCode::FORBIDDEN,
        }
    }

    fn message(self) -> &'static str {
        match self {
            Self::BadPath => "压缩包路径不正确",
            Self::NotFound => "压缩包中没有这个条目",
            Self::Forbidden => "无法打开这个地址",
        }
    }
}

async fn walk_fault(
    state: &AppState,
    root: &RequestRoot,
    fault: WalkFault,
    is_head: bool,
) -> Response {
    error_page(state, Some(root), fault.status(), fault.message(), is_head).await
}

/// Walk the segments after the outermost archive one layer at a time. An
/// archive file becomes the next layer only while `layers.len() < max_depth`;
/// at the limit (and for non-archive files) it is an ordinary entry, so a
/// deeper path through it is a plain 404. Extraction is lazy: no inner
/// archive is touched until its own path segment is requested.
#[allow(clippy::too_many_arguments)]
pub(super) async fn walk_archive(
    state: &AppState,
    root: &RequestRoot,
    request: &ArchiveRequest,
    outer: Arc<Extracted>,
    raw_path: &str,
    query: &HashMap<String, String>,
    is_head: bool,
    access: &mut ArchiveAccess,
) -> Result<ArchiveWalk, Response> {
    let entry = request.entry_rel.trim_matches('/');
    let entry_path = match archive::safe_entry_path(entry) {
        Ok(path) => path,
        Err(_) => {
            return Err(walk_fault(state, root, WalkFault::BadPath, is_head).await);
        }
    };
    let components: Vec<String> = entry_path
        .components()
        .map(|part| part.as_os_str().to_string_lossy().into_owned())
        .collect();
    let explicit_download = query.get("download").is_some_and(|value| value == "1");
    let trailing_slash = decoded_path_ends_with_slash(raw_path);
    let max_depth = state.archive_max_depth as usize;
    let mut layers = vec![outer];
    let mut archive_rel = request.archive_rel.clone();
    let mut archive_size = request.size;
    let mut current_root = layers[0].root.clone();
    let mut inside = PathBuf::new();
    let mut index = 0usize;

    loop {
        if index >= components.len() {
            // The target is the root directory of the innermost archive.
            return Ok(ArchiveWalk {
                layers,
                archive_size,
                archive_rel: archive_rel.clone(),
                path: current_root,
                rel: archive_rel,
                kind: WalkKind::Dir,
            });
        }
        inside.push(&components[index]);
        let target = current_root.join(&inside);
        let canonical = match tokio::fs::canonicalize(&target).await {
            Ok(path) => path,
            Err(_) => {
                return Err(walk_fault(state, root, WalkFault::NotFound, is_head).await);
            }
        };
        // Every walk target, including materialized in-archive links, must
        // stay under the canonical root of the current extraction layer.
        let current_root_canon = tokio::fs::canonicalize(&current_root)
            .await
            .unwrap_or_else(|_| current_root.clone());
        if !canonical.starts_with(&current_root_canon) {
            return Err(walk_fault(state, root, WalkFault::Forbidden, is_head).await);
        }
        let metadata = match tokio::fs::metadata(&canonical).await {
            Ok(metadata) => metadata,
            Err(_) => {
                return Err(walk_fault(state, root, WalkFault::NotFound, is_head).await);
            }
        };
        let inner_rel = format!(
            "{}/{}",
            archive_rel,
            inside.to_string_lossy().replace('\\', "/")
        );
        let last = index + 1 == components.len();
        if metadata.is_dir() {
            if last {
                return Ok(ArchiveWalk {
                    layers,
                    archive_size,
                    archive_rel,
                    path: canonical,
                    rel: inner_rel,
                    kind: WalkKind::Dir,
                });
            }
            index += 1;
            continue;
        }
        if !metadata.is_file() {
            return Err(walk_fault(state, root, WalkFault::NotFound, is_head).await);
        }
        let size = metadata.len();
        let mtime = metadata.modified().unwrap_or(SystemTime::UNIX_EPOCH);
        if let Some(kind) = archive::ArchiveKind::detect(&canonical)
            && layers.len() < max_depth
        {
            if last && (explicit_download || !trailing_slash) {
                return Ok(ArchiveWalk {
                    layers,
                    archive_size,
                    archive_rel: inner_rel.clone(),
                    path: canonical,
                    rel: inner_rel,
                    kind: WalkKind::Container { size },
                });
            }
            let next = ArchiveRequest {
                path: canonical,
                archive_rel: inner_rel.clone(),
                entry_rel: String::new(),
                kind,
                size,
                mtime,
            };
            let extracted = match load_archive(state, root, &next, is_head, access).await {
                Ok(extracted) => extracted,
                Err(response) => return Err(*response),
            };
            current_root = extracted.root.clone();
            layers.push(extracted);
            archive_rel = inner_rel;
            archive_size = size;
            inside = PathBuf::new();
            index += 1;
            continue;
        }
        // An archive past the depth limit, or an ordinary file. Nothing can
        // live below a file, and a file URL must not carry a trailing slash.
        if !last || trailing_slash {
            return Err(walk_fault(state, root, WalkFault::NotFound, is_head).await);
        }
        return Ok(ArchiveWalk {
            layers,
            archive_size,
            archive_rel,
            path: canonical,
            rel: inner_rel,
            kind: WalkKind::File,
        });
    }
}

async fn serve_archive_directory(
    state: &AppState,
    root: &RequestRoot,
    walk: &ArchiveWalk,
    raw_path: &str,
    uri: &Uri,
    query: &HashMap<String, String>,
    is_head: bool,
) -> Response {
    if !raw_path.ends_with('/') {
        let location = root.urls.dir_query(&walk.rel, uri.query().unwrap_or(""));
        return redirect(&location);
    }
    if query.get("download").is_some_and(|value| value == "zip") {
        return directory_zip(state, root, &walk.path, &walk.rel, query, is_head).await;
    }
    let view = archive_view_for(root, &walk.archive_rel, &walk.layers, walk.archive_size);
    list_dir_with(state, root, &walk.path, &walk.rel, is_head, Some(&view)).await
}

/// Parent directory URL for an empty-state action. `None` at the site root so
/// the root page never renders a link to itself.
fn directory_parent_href(root: &RequestRoot, rel: &str) -> Option<(String, bool)> {
    let rel = rel.trim_matches('/');
    if rel.is_empty() {
        return None;
    }
    let parent = rel.rsplit_once('/').map(|(parent, _)| parent).unwrap_or("");
    let href = if parent.is_empty() {
        root.urls.root_home().to_string()
    } else {
        root.urls.dir(parent)
    };
    Some((href, parent.is_empty()))
}

fn empty_state_html(
    root: &RequestRoot,
    rel: &str,
    filtered: usize,
    inside_archive: bool,
) -> String {
    let filtered_out = filtered > 0;
    let kind = if filtered_out { "filtered" } else { "empty" };
    let at_root_page = rel.trim_matches('/').is_empty();
    let parent_href = directory_parent_href(root, rel);
    let root_home = root.urls.root_home();
    // Four mutually exclusive presentations: true-empty root / shallow / deep,
    // and filtered. Root is an extra attribute so a filtered root keeps its
    // "no parent link" guarantee without a fifth state.
    let state = if filtered_out {
        "filtered"
    } else if at_root_page {
        "root"
    } else if parent_href.as_ref().is_some_and(|(_, at_root)| *at_root) {
        "shallow"
    } else {
        "deep"
    };
    // Formal, concise product copy: no colloquial phrasing and no internal
    // details (only entries whose metadata could not be read are filtered).
    let (title, description) = match state {
        "filtered" => ("目录内容未显示", "暂无可显示的内容。"),
        "root" => ("根目录为空", "暂无文件或子目录。添加后刷新页面即可查看。"),
        _ => ("此目录为空", "暂无文件或子目录。"),
    };
    let chip = if filtered_out {
        format!(
            "<div class=\"empty-chip-row\"><span class=\"empty-chip\">\
             {icon}<span>{filtered} 项未显示</span></span></div>",
            icon = icon("info")
        )
    } else {
        String::new()
    };
    let mut actions = String::new();
    if let Some((href, at_root)) = parent_href.as_ref() {
        let parent_scene = if inside_archive && href != root_home {
            "extract"
        } else {
            "generic"
        };
        actions.push_str(&format!(
            "<a class=\"action primary\" href=\"{href}\" data-empty-action=\"parent\" data-loading-scene=\"{parent_scene}\">\
             {icon}<span>返回上一级</span></a>",
            href = escape_html(href),
            icon = icon("arrow-left")
        ));
        // Same rule as single-root: root home has no actions; shallow empty
        // states only go up; deep ones also offer 返回首页 (both root-scoped).
        if !*at_root {
            actions.push_str(&format!(
                "<a class=\"action\" href=\"{home_href}\" data-empty-action=\"home\" data-loading-scene=\"generic\">\
                 {icon}<span>返回首页</span></a>",
                home_href = escape_html(root_home),
                icon = icon("home")
            ));
        }
    }
    let actions_html = if actions.is_empty() {
        String::new()
    } else {
        format!("<div class=\"page-actions\">{actions}</div>")
    };
    let root_attr = if at_root_page {
        " data-empty-root=\"1\""
    } else {
        ""
    };
    format!(
        "<section class=\"empty-state empty-a\" data-empty-kind=\"{kind}\" \
         data-empty-filtered=\"{filtered}\" data-empty-state=\"{state}\"{root_attr} \
         aria-labelledby=\"empty-title\">\
         <div class=\"empty-icon\" aria-hidden=\"true\">{folder}</div>{chip}\
         <h1 id=\"empty-title\">{title}</h1><p class=\"empty-desc\">{description}</p>{actions_html}</section>",
        folder = icon("folder")
    )
}

/// Directory island body: rows when present, otherwise the direction A empty
/// state. The empty state top-aligns under any archive island head, matching
/// the other main-island notice layouts.
fn dir_content_html(
    root: &RequestRoot,
    island_head: Option<&str>,
    rows: &str,
    rel: &str,
    filtered: usize,
    inside_archive: bool,
) -> String {
    let empty = rows.is_empty();
    let sections = if empty {
        empty_state_html(root, rel, filtered, inside_archive)
    } else {
        format!(
            "{DIR_TOOLBAR_HTML}<div class=\"dir-list\">{DIR_HEAD_HTML}{rows}</div>{DIR_SHEET_HTML}"
        )
    };
    format!(
        "<div class=\"content-card\">{island_head}{sections}</div>",
        island_head = island_head.unwrap_or_default(),
    )
}

/// Mobile ≤720 sorting toolbar: current sort on the left, disabled 排序 button
/// on the right until the `dirrows` island enables it. The default summary
/// matches the server order and the desktop header's initial `aria-sort`.
const DIR_TOOLBAR_HTML: &str = "<div class=\"dir-toolbar\" data-dir-toolbar role=\"region\" aria-label=\"目录排序\">\
     <span class=\"dir-sort-summary\"><span class=\"dir-sort-caption\">当前排序：</span>\
     <span class=\"dir-sort-value\" data-dir-sort-value>名称 · 升序</span></span>\
     <button class=\"dir-sort-open\" type=\"button\" aria-haspopup=\"dialog\" aria-controls=\"dir-sort-sheet\" \
     aria-expanded=\"false\" disabled><span class=\"icon material-symbols-rounded\" data-icon=\"swap_vert\" \
     aria-hidden=\"true\"></span><span>排序</span></button></div>";

/// Bottom sorting sheet skeleton (hidden until the `dirrows` island opens it).
/// Radios reflect the default 名称 · 升序 state; the island keeps the same
/// `{key, dir}` state as the desktop header and updates these attributes live.
const DIR_SHEET_HTML: &str = "<div class=\"dir-sheet-scrim\" data-dir-scrim hidden></div>\
     <section class=\"dir-sheet\" id=\"dir-sort-sheet\" role=\"dialog\" aria-modal=\"true\" \
     aria-labelledby=\"dir-sort-title\" hidden>\
     <div class=\"dir-sheet-handle\" aria-hidden=\"true\"></div>\
     <div class=\"dir-sheet-head\"><h2 id=\"dir-sort-title\" tabindex=\"-1\">排序</h2>\
     <button class=\"dir-sheet-close\" type=\"button\" aria-label=\"关闭排序\">\
     <span class=\"icon material-symbols-rounded\" data-icon=\"close\" aria-hidden=\"true\"></span></button></div>\
     <div class=\"dir-sheet-body\">\
     <div class=\"dir-section-label\" id=\"dir-field-label\">排序依据</div>\
     <div class=\"dir-field-options\" role=\"radiogroup\" aria-labelledby=\"dir-field-label\">\
     <button class=\"dir-radio-row\" type=\"button\" role=\"radio\" aria-checked=\"true\" data-sort-field=\"name\">\
     <span class=\"dir-radio-dot\" aria-hidden=\"true\"></span><span>名称</span></button>\
     <button class=\"dir-radio-row\" type=\"button\" role=\"radio\" aria-checked=\"false\" data-sort-field=\"size\">\
     <span class=\"dir-radio-dot\" aria-hidden=\"true\"></span><span>大小</span></button>\
     <button class=\"dir-radio-row\" type=\"button\" role=\"radio\" aria-checked=\"false\" data-sort-field=\"time\">\
     <span class=\"dir-radio-dot\" aria-hidden=\"true\"></span><span>修改时间</span></button></div>\
     <div class=\"dir-section-label\" id=\"dir-dir-label\">排列顺序</div>\
     <div class=\"dir-dir-options\" role=\"radiogroup\" aria-labelledby=\"dir-dir-label\">\
     <button class=\"dir-segment\" type=\"button\" role=\"radio\" aria-checked=\"true\" data-sort-dir=\"asc\">升序</button>\
     <button class=\"dir-segment\" type=\"button\" role=\"radio\" aria-checked=\"false\" data-sort-dir=\"desc\">降序</button></div>\
     <p class=\"dir-sort-hint\" id=\"dir-sort-hint\">名称：A → Z</p></div>\
     <div class=\"dir-sheet-foot\"><button class=\"dir-sheet-done\" type=\"button\">完成</button></div></section>";

const DIR_HEAD_HTML: &str = "<div class=\"dir-head\" role=\"row\">\
     <span class=\"head-icon\" aria-hidden=\"true\"></span>\
     <span class=\"head-col head-name\" role=\"columnheader\" aria-sort=\"ascending\">\
     <button class=\"dir-sort\" type=\"button\" data-sort=\"name\" title=\"按名称排序\" disabled>\
     名称<span class=\"sort-mark\" aria-hidden=\"true\"></span></button></span>\
     <span class=\"head-col head-size\" role=\"columnheader\" aria-sort=\"none\">\
     <button class=\"dir-sort\" type=\"button\" data-sort=\"size\" title=\"按大小排序\" disabled>\
     大小<span class=\"sort-mark\" aria-hidden=\"true\"></span></button></span>\
     <span class=\"head-col head-time\" role=\"columnheader\" aria-sort=\"none\">\
     <button class=\"dir-sort\" type=\"button\" data-sort=\"time\" title=\"按修改时间排序\" disabled>\
     修改时间<span class=\"sort-mark\" aria-hidden=\"true\"></span></button></span>\
     <span class=\"head-col head-actions\" role=\"columnheader\">操作</span>\
     </div>";

mod archive_notices;
mod archive_offline;
mod rows;

pub(super) async fn list_dir(
    state: &AppState,
    root: &RequestRoot,
    path: &Path,
    rel: &str,
    is_head: bool,
) -> Response {
    list_dir_with(state, root, path, rel, is_head, None).await
}

async fn list_dir_with(
    state: &AppState,
    root: &RequestRoot,
    path: &Path,
    rel: &str,
    is_head: bool,
    archive: Option<&ArchiveView>,
) -> Response {
    // Directory requests arrive with a trailing slash; normalize it so hrefs
    // do not become `/sub//c.md` and the parent of `/sub/` is `/`, not `/sub/`.
    let rel = rel.trim_end_matches('/');
    let mut dir = match tokio::fs::read_dir(path).await {
        Ok(dir) => dir,
        Err(error) => {
            eprintln!("list_dir: 无法读取目录 {}: {error}", path.display());
            return error_page(
                state,
                Some(root),
                StatusCode::FORBIDDEN,
                "目录加载失败，请稍后重试",
                is_head,
            )
            .await;
        }
    };
    // Directory entries use non-following metadata everywhere: archive virtual
    // directories list link entries as links, matching real directories.
    // Every readable entry is listed; only entries whose metadata cannot be
    // read are counted as filtered. There is no default ignore list.
    let mut entries = Vec::new();
    let mut filtered = 0usize;
    loop {
        let entry = match dir.next_entry().await {
            Ok(Some(entry)) => entry,
            Ok(None) => break,
            Err(error) => {
                eprintln!("list_dir: 目录迭代失败 {}: {error}", path.display());
                break;
            }
        };
        let name = entry.file_name().to_string_lossy().to_string();
        let metadata = match entry.metadata().await {
            Ok(meta) => meta,
            Err(error) => {
                eprintln!("list_dir: 无法读取条目 {}: {error}", entry.path().display());
                filtered += 1;
                continue;
            }
        };
        let is_dir = metadata.is_dir();
        entries.push((is_dir, name, metadata));
    }
    entries.sort_by(|a, b| {
        b.0.cmp(&a.0)
            .then_with(|| a.1.to_lowercase().cmp(&b.1.to_lowercase()))
    });

    // Folder zips are always available: real directories and archive virtual
    // directories use the same zipped-subtree route; the caller has already
    // canonicalized the target inside the root or the extraction cache.
    // At the deepest allowed layer any archive file in this directory is an
    // ordinary download, not a container. Detect that before draining entries
    // into rows so the page can explain the limit.
    let archive_at_limit = archive
        .is_some_and(|view| view.depth >= state.archive_max_depth as usize)
        && entries.iter().any(|(is_dir, name, _)| {
            !*is_dir && archive::ArchiveKind::detect(Path::new(name)).is_some()
        });
    let inside_archive = archive.is_some();
    let rows =
        rows::dir_rows_html(root, path, rel, &entries, archive_at_limit, inside_archive).await;
    let dir_name = if rel.is_empty() {
        root.display_name.clone()
    } else {
        rel.rsplit('/').next().unwrap_or(rel).to_string()
    };
    let crumbs = page_crumbs(root, rel, PageKind::Dir);
    let gap_crumb = gap_crumb_html(&crumbs);
    let notice =
        archive_notices::archive_notices_html(archive, archive_at_limit, state.archive_max_depth);
    // The archive download is the only directory-level action; it sits on the
    // left of the main island head like every other file action. Notices share
    // that row as a top-right marker without pushing the columns below.
    let island_head = archive.as_ref().and_then(|view| {
        let meta = [
            PageMeta::with_icon("database", format_size(view.size)),
            PageMeta::with_icon("format_list_numbered", format!("{} 个条目", view.entries)),
        ];
        island_head_html(
            &[
                PageAction::link(view.download_href.clone(), "下载压缩包", "download")
                    .aria("下载压缩包"),
            ],
            &meta,
            false,
            false,
            &notice,
        )
    });
    let body = dir_content_html(
        root,
        island_head.as_deref(),
        &rows,
        rel,
        filtered,
        inside_archive,
    );
    html_page(
        state,
        Some(root),
        StatusCode::OK,
        Page {
            title: dir_name,
            rel: rel.to_string(),
            kind: PageKind::Dir,
            body,
            archive_unlock: false,
            topbar_title: None,
            gap_crumb,
            island_head,
        },
        is_head,
    )
    .await
}
