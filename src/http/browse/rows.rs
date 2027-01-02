use std::path::Path;
use std::time::SystemTime;

use crate::core::file_icons;
use crate::core::html_escape::escape_html;

use crate::http::file_service::file_link_scene;
use crate::http::format::{format_mtime, format_size};
use crate::http::html_files as html_plugin;
use crate::http::media_files as media_plugin;
use crate::http::page_icon::icon;
use crate::http::url::RequestRoot;

fn mtime_parts(metadata: &std::fs::Metadata) -> (u64, String) {
    let mtime = metadata.modified().unwrap_or(SystemTime::UNIX_EPOCH);
    let mtime_secs = mtime
        .duration_since(SystemTime::UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0);
    (mtime_secs, format_mtime(mtime))
}

fn dir_row_html(
    root: &RequestRoot,
    rel: &str,
    name: &str,
    metadata: &std::fs::Metadata,
    inside_archive: bool,
) -> String {
    let href_raw = root.urls.child(rel, name, true);
    let href = escape_html(&href_raw);
    let (mtime_secs, time_label) = mtime_parts(metadata);
    let loading_scene = if inside_archive { "extract" } else { "generic" };
    let zip_link = format!(
        "<a class=\"dl zip\" href=\"{href}?download=zip\" \
         aria-label=\"打包下载 {name}\" data-tip=\"下载\" data-zip=\"1\">{download}\
         <span class=\"dl-label\">下载</span></a>",
        name = escape_html(name),
        download = icon("download")
    );
    format!(
        "<div class=\"dir-row\" data-kind=\"dir\" data-name=\"{name}\" data-mtime=\"{mtime_secs}\">\
         <span class=\"file-icon folder\">{icon}</span>\
         <a class=\"nm\" href=\"{href}\" title=\"{name}\" data-loading-scene=\"{loading_scene}\">{name}</a>\
         <span class=\"meta-size\">—</span>\
         <span class=\"meta-time\">{time_label}</span>\
         <span class=\"row-actions\">{zip_link}</span></div>",
        icon = icon("folder"),
        loading_scene = loading_scene,
        name = escape_html(name),
        time_label = time_label,
        zip_link = zip_link
    )
}

fn file_row_html(
    root: &RequestRoot,
    rel: &str,
    name: &str,
    metadata: &std::fs::Metadata,
    link_scene: Option<&str>,
) -> String {
    let href_raw = root.urls.child(rel, name, false);
    let href = escape_html(&href_raw);
    let (mtime_secs, time_label) = mtime_parts(metadata);
    let size_bytes = metadata.len();
    let size_label = format_size(size_bytes);
    let html = html_plugin::is_html_path(Path::new(name));
    let loading_attr = link_scene
        .map(|scene| format!(" data-loading-scene=\"{scene}\""))
        .unwrap_or_default();
    let source_link = if html {
        format!(
            "<a class=\"dl\" href=\"{href}?raw=1\" title=\"查看 {name} 源码\" \
             aria-label=\"查看 {name} 源码\" data-loading-scene=\"preview\">{code}\
             <span class=\"dl-label\">源码</span></a>",
            name = escape_html(name),
            code = icon("code")
        )
    } else {
        String::new()
    };
    let media = media_plugin::media_open_kind(Path::new(name));
    let media_attrs = media
        .map(|kind| {
            format!(
                " data-media=\"{kind}\" data-media-src=\"{src}\" data-media-name=\"{label}\"",
                kind = kind,
                src = escape_html(&href_raw),
                label = escape_html(name),
            )
        })
        .unwrap_or_default();
    let file_icon = match file_icons::file_icon_for(name) {
        Some((_, svg)) => format!("<span class=\"file-icon\">{svg}</span>"),
        None => format!("<span class=\"file-icon\">{}</span>", icon("file")),
    };
    format!(
        "<div class=\"dir-row\" data-file=\"{file}\" data-kind=\"file\" \
         data-size=\"{size_bytes}\" data-mtime=\"{mtime_secs}\"{media_attrs}>\
         {file_icon}\
         <a class=\"nm\" href=\"{href}\" title=\"{name}\"{loading_attr}>{name}</a>\
         <span class=\"meta-size\">{size}</span>\
         <span class=\"meta-time\">{time}</span>\
         <span class=\"row-actions\">{source_link}\
         <a class=\"dl\" href=\"{href}?download=1\" data-tip=\"下载\" \
         aria-label=\"下载 {name}\">{download}<span class=\"dl-label\">下载</span></a>\
         <span class=\"row-more more-menu\" hidden><button class=\"dl more-btn\" type=\"button\" \
         aria-label=\"更多操作\" data-tip=\"更多\">{more}</button>\
         <div class=\"more-panel\" hidden><div class=\"page-actions\"></div></div></span>\
         </span></div>",
        file = escape_html(name),
        loading_attr = loading_attr,
        size_bytes = size_bytes,
        mtime_secs = mtime_secs,
        media_attrs = media_attrs,
        file_icon = file_icon,
        name = escape_html(name),
        size = size_label,
        time = time_label,
        source_link = source_link,
        download = icon("download"),
        more = icon("more")
    )
}

async fn file_row_for_entry(
    root: &RequestRoot,
    dir_path: &Path,
    rel: &str,
    name: &str,
    metadata: &std::fs::Metadata,
    archive_at_limit: bool,
    inside_archive: bool,
) -> String {
    // FIFOs and other non-regular entries must not be opened just to classify
    // their preview type; their row still renders, without a loading scene.
    if !metadata.is_file() {
        return file_row_html(root, rel, name, metadata, None);
    }
    let scene = file_link_scene(&dir_path.join(name), !archive_at_limit).await;
    let scene = if inside_archive {
        scene.map(|_| "extract")
    } else {
        scene
    };
    file_row_html(root, rel, name, metadata, scene)
}

pub(crate) async fn dir_rows_html(
    root: &RequestRoot,
    path: &Path,
    rel: &str,
    entries: &[(bool, String, std::fs::Metadata)],
    archive_at_limit: bool,
    inside_archive: bool,
) -> String {
    let mut rows = String::new();
    for (is_dir, name, metadata) in entries {
        if *is_dir {
            rows.push_str(&dir_row_html(root, rel, name, metadata, inside_archive));
        } else {
            let row = file_row_for_entry(
                root,
                path,
                rel,
                name,
                metadata,
                archive_at_limit,
                inside_archive,
            )
            .await;
            rows.push_str(&row);
        }
    }
    rows
}
