//! SET-11: root-list editor form contract, validation matrix, structured
//! errors, multi-root runtime/pending state and save/restart behavior.

use std::path::{Path, PathBuf};

use axum::http::StatusCode;
use tempfile::TempDir;

use super::harness::{CLEAN, Harness, Options, Reply, id_value, input_value, read_dir_names};

fn roots_baseline(html: &str) -> serde_json::Value {
    serde_json::from_str(&id_value(html, "settings-roots-baseline")).unwrap()
}

fn assert_error(reply: &Reply, field: &str, message: &str) {
    assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{}", reply.body);
    let payload = reply.json();
    assert_eq!(payload["ok"], false, "{}", reply.body);
    assert_eq!(payload["field"], field, "{}", reply.body);
    assert_eq!(payload["dialog"], "confirm", "{}", reply.body);
    let error = payload["error"].as_str().unwrap_or("");
    assert!(
        error.contains(message),
        "expected {message:?} in {error:?} ({})",
        reply.body
    );
}

fn assert_exact_error(reply: &Reply, field: &str, message: &str) {
    assert_error(reply, field, message);
    assert_eq!(reply.json()["error"], message);
}

fn make_dirs(base: &Path, names: &[&str]) -> Vec<PathBuf> {
    names
        .iter()
        .map(|name| {
            let path = base.join(name);
            std::fs::create_dir_all(&path).unwrap();
            std::fs::canonicalize(&path).unwrap()
        })
        .collect()
}

fn multi_root_options(docs: &Path, design: &Path) -> Options {
    Options {
        roots: vec![
            ("文档".to_string(), docs.to_path_buf()),
            ("设计".to_string(), design.to_path_buf()),
        ],
        ..Options::default()
    }
}

fn running_root_pairs(h: &Harness) -> Vec<(String, String)> {
    h.runtime
        .snapshot()
        .lock()
        .unwrap()
        .running()
        .roots()
        .iter()
        .map(|entry| {
            (
                entry.name.as_str().to_string(),
                entry.path.to_string_lossy().to_string(),
            )
        })
        .collect()
}

fn effective_root_pairs(h: &Harness) -> Vec<(String, String)> {
    h.runtime
        .snapshot()
        .lock()
        .unwrap()
        .effective()
        .roots
        .iter()
        .map(|entry| {
            (
                entry.name.as_str().to_string(),
                entry.path.to_string_lossy().to_string(),
            )
        })
        .collect()
}

fn stored_root_pairs(h: &Harness) -> Vec<(String, String)> {
    h.stored()
        .roots
        .as_ref()
        .map(|map| map.entries().to_vec())
        .unwrap_or_default()
}

#[tokio::test]
async fn editor_renders_rows_columns_delete_add_and_root_baselines() {
    // Single root: one row, delete disabled, no runtime chip.
    let h = Harness::new();
    let cookie = h.login().await;
    let html = h.page_html(&cookie).await;
    assert!(html.contains("data-roots-editor"));
    assert!(html.contains("data-roots-list"));
    assert!(html.contains(
        "<div class=\"settings-root-columns\" aria-hidden=\"true\"><span>名称</span><span>目录路径</span><span></span></div>"
    ));
    assert!(html.contains("placeholder=\"名称\""));
    assert!(html.contains("placeholder=\"目录路径\""));
    assert!(!html.contains("name=\"root\""));
    assert!(html.contains("name=\"root_name_0\""));
    assert!(html.contains("name=\"root_path_0\""));
    assert_eq!(input_value(&html, "root_name_0"), "default");
    assert_eq!(input_value(&html, "root_path_0"), h.root.to_string_lossy());
    assert!(
        html.contains(
            "data-root-delete aria-label=\"删除根目录 default\" title=\"删除根目录\" disabled>"
        ),
        "{html}"
    );
    assert!(html.contains("data-icon=\"delete\""));
    assert!(html.contains("data-root-add data-label=\"添加根目录\""));
    assert!(html.contains("data-icon=\"add\""));
    assert!(html.contains("<span>添加根目录</span>"));
    assert_eq!(
        roots_baseline(&html),
        serde_json::json!([{ "name": "default", "path": h.root.to_string_lossy() }])
    );
    let flat: serde_json::Value =
        serde_json::from_str(&id_value(&html, "settings-unit-baseline")).unwrap();
    assert!(flat.get("root").is_none());
    assert!(!html.contains("settings-root-chip"));
    assert!(html.contains("aria-label=\"复制根目录路径\" title=\"复制根目录路径\""));

    // Multi root: rows keep stored order; delete enabled; runtime chips with
    // one `根目录` label and per-root copy labels.
    let temp = TempDir::new().unwrap();
    let [docs, design] =
        <[PathBuf; 2]>::try_from(make_dirs(temp.path(), &["docs", "design"])).unwrap();
    let h = Harness::with(multi_root_options(&docs, &design));
    let cookie = h.login().await;
    let html = h.page_html(&cookie).await;
    assert_eq!(input_value(&html, "root_name_0"), "文档");
    assert_eq!(input_value(&html, "root_path_0"), docs.to_string_lossy());
    assert_eq!(input_value(&html, "root_name_1"), "设计");
    assert_eq!(input_value(&html, "root_path_1"), design.to_string_lossy());
    assert!(html.contains("aria-label=\"删除根目录 文档\" title=\"删除根目录\">"));
    assert!(html.contains("aria-label=\"删除根目录 设计\" title=\"删除根目录\">"));
    assert!(!html.contains("aria-label=\"删除根目录 文档\" title=\"删除根目录\" disabled"));
    assert_eq!(
        roots_baseline(&html),
        serde_json::json!([
            { "name": "文档", "path": docs.to_string_lossy() },
            { "name": "设计", "path": design.to_string_lossy() }
        ])
    );
    assert_eq!(html.matches("<dt>根目录</dt>").count(), 1);
    assert_eq!(html.matches("<dt aria-hidden=\"true\"></dt>").count(), 1);
    assert_eq!(html.matches("class=\"settings-root-chip\"").count(), 2);
    assert!(html.contains("<span class=\"settings-root-chip\">文档</span>"));
    assert!(html.contains("<span class=\"settings-root-chip\">设计</span>"));
    assert!(html.contains("id=\"settings-running-root\""));
    assert!(html.contains("id=\"settings-running-root-1\""));
    assert!(html.contains("aria-label=\"复制「文档」的根目录路径\" title=\"复制根目录路径\""));
    assert!(html.contains("aria-label=\"复制「设计」的根目录路径\" title=\"复制根目录路径\""));
    assert!(html.contains(&format!("title=\"{}\"", docs.display())));
    assert!(html.contains(&format!("title=\"{}\"", design.display())));
    assert!(!html.contains("aria-label=\"复制根目录路径\" title=\"复制根目录路径\""));
}

#[tokio::test]
async fn save_only_persists_ordered_roots_without_pending_card() {
    let temp = TempDir::new().unwrap();
    let [docs, design] =
        <[PathBuf; 2]>::try_from(make_dirs(temp.path(), &["docs", "design"])).unwrap();
    let h = Harness::with(multi_root_options(&docs, &design));
    let cookie = h.login().await;

    // Reorder only: saved order 设计,文档; running stays 文档,设计, no pending card.
    let mut form = h.valid_form();
    form.set("port", "8000");
    form.remove_roots();
    form.set_root_row(0, "设计", &design);
    form.set_root_row(1, "文档", &docs);
    let saved = h.post(&cookie, &form, true, &[]).await;
    assert_eq!(saved.status, StatusCode::OK, "{}", saved.body);
    assert_eq!(
        stored_root_pairs(&h),
        vec![
            ("设计".to_string(), design.to_string_lossy().to_string()),
            ("文档".to_string(), docs.to_string_lossy().to_string()),
        ]
    );
    assert_eq!(
        running_root_pairs(&h),
        vec![
            ("文档".to_string(), docs.to_string_lossy().to_string()),
            ("设计".to_string(), design.to_string_lossy().to_string()),
        ]
    );
    assert_eq!(effective_root_pairs(&h), stored_root_pairs(&h));
    let html = h.page_html(&cookie).await;
    assert!(!html.contains("已保存待重启"));
    assert!(!html.contains("settings-saved-root"));
    // The running status card reports the roots the live instance serves
    // (文档,设计) even after the save-only reorder; the form echoes the new order.
    assert!(html.contains("id=\"settings-running-status\">运行中<"));
    let running_doc = html
        .find("<span class=\"settings-root-chip\">文档</span>")
        .unwrap();
    let running_design = html
        .find("<span class=\"settings-root-chip\">设计</span>")
        .unwrap();
    assert!(running_doc < running_design, "{html}");
    let running_first = html.find("id=\"settings-running-root\"").unwrap();
    let running_second = html.find("id=\"settings-running-root-1\"").unwrap();
    assert!(
        running_doc < running_first
            && running_first < running_design
            && running_design < running_second,
        "{html}"
    );
    assert_eq!(html.matches("<dt>根目录</dt>").count(), 1);
    assert_eq!(input_value(&html, "root_name_0"), "设计");
    assert_eq!(input_value(&html, "root_name_1"), "文档");

    // Saving the running order back changes only the saved config.
    let mut form = h.valid_form();
    form.set("port", "8000");
    form.remove_roots();
    form.set_root_row(0, "文档", &docs);
    form.set_root_row(1, "设计", &design);
    let saved = h.post(&cookie, &form, true, &[]).await;
    assert_eq!(saved.status, StatusCode::OK, "{}", saved.body);
    let html = h.page_html(&cookie).await;
    assert!(!html.contains("已保存待重启"), "{html}");
    assert!(!html.contains("settings-saved-root"));

    // Rename only: the form echoes the new saved name, while the running
    // status card keeps the live serving root names until restart.
    let mut form = h.valid_form();
    form.set("port", "8000");
    form.remove_roots();
    form.set_root_row(0, "文档", &docs);
    form.set_root_row(1, "设计稿", &design);
    let saved = h.post(&cookie, &form, true, &[]).await;
    assert_eq!(saved.status, StatusCode::OK, "{}", saved.body);
    let html = h.page_html(&cookie).await;
    assert!(!html.contains("已保存待重启"));
    assert!(!html.contains("settings-saved-root"));
    assert!(html.contains("<span class=\"settings-root-chip\">设计</span>"));
    assert!(!html.contains("<span class=\"settings-root-chip\">设计稿</span>"));
    assert_eq!(input_value(&html, "root_name_1"), "设计稿");
    assert_eq!(
        running_root_pairs(&h),
        vec![
            ("文档".to_string(), docs.to_string_lossy().to_string()),
            ("设计".to_string(), design.to_string_lossy().to_string()),
        ]
    );
    assert_eq!(stored_root_pairs(&h)[1].0, "设计稿");

    // Single-root rename only: the form echoes the saved name and the running
    // path row stays; no pending card is rendered.
    let single = Harness::new();
    let cookie = single.login().await;
    let mut form = single.valid_form();
    form.set("port", "8000");
    form.set_root("文档", &single.root);
    let saved = single.post(&cookie, &form, true, &[]).await;
    assert_eq!(saved.status, StatusCode::OK, "{}", saved.body);
    assert_eq!(stored_root_pairs(&single)[0].0, "文档");
    assert_eq!(running_root_pairs(&single)[0].0, "default");
    let html = single.page_html(&cookie).await;
    assert!(!html.contains("已保存待重启"));
    assert!(!html.contains("settings-saved-root"));
    assert!(html.contains(&format!(
        "id=\"settings-running-root\" title=\"{}\"",
        single.root.display()
    )));
    assert!(!html.contains("settings-root-chip"));
    assert_eq!(input_value(&html, "root_name_0"), "文档");
    let mut form = single.valid_form();
    form.set("port", "8000");
    form.set_root("default", &single.root);
    let saved = single.post(&cookie, &form, true, &[]).await;
    assert_eq!(saved.status, StatusCode::OK, "{}", saved.body);
    assert!(!single.page_html(&cookie).await.contains("已保存待重启"));
}

#[tokio::test]
async fn row_ids_sort_numerically_and_ignore_counts_or_field_order() {
    let h = Harness::new();
    let cookie = h.login().await;
    let [first, second] =
        <[PathBuf; 2]>::try_from(make_dirs(&h.base_dir, &["first-root", "second-root"])).unwrap();
    let mut form = h.valid_form();
    form.remove_roots();
    // Deliberately out of order and with a stale row count marker.
    form.set("root_rows", "0");
    form.set("root_name_10", "后");
    form.set("root_path_10", second.to_string_lossy());
    form.set("root_name_2", "前");
    form.set("root_path_2", first.to_string_lossy());
    let saved = h.post(&cookie, &form, true, &[]).await;
    assert_eq!(saved.status, StatusCode::OK, "{}", saved.body);
    assert_eq!(
        stored_root_pairs(&h)
            .into_iter()
            .map(|(name, _)| name)
            .collect::<Vec<_>>(),
        vec!["前", "后"]
    );
    let toml = h.read_settings();
    let roots_at = toml.find("[roots]").unwrap();
    let front_at = toml[roots_at..].find("前").unwrap();
    let back_at = toml[roots_at..].find("后").unwrap();
    assert!(front_at < back_at, "{toml}");

    // Error re-render keeps ids (and therefore order) exactly as submitted.
    let mut bad = h.valid_form();
    bad.remove_roots();
    bad.set_root_row(0, "甲", &h.root);
    bad.set_root_row(5, "乙", h.base_dir.join("missing-row-5"));
    let reply = h.post(&cookie, &bad, false, &[]).await;
    assert_eq!(reply.status, StatusCode::BAD_REQUEST);
    let a = reply.body.find("name=\"root_name_0\"").unwrap();
    let b = reply.body.find("name=\"root_name_5\"").unwrap();
    assert!(a < b, "{}", reply.body);
    assert!(reply.body.contains("data-root-id=\"5\""));
    assert!(
        reply
            .body
            .contains("id=\"settings-error-root_path_5\" role=\"alert\"")
    );
    assert!(reply.body.contains("aria-invalid=\"true\""));
    assert!(reply.body.contains(
        "data-open-confirm=\"1\" data-confirm-action=\"save\" data-confirm-field=\"root_path_5\""
    ));
}

#[tokio::test]
async fn root_name_validation_matrix_and_duplicates_use_structured_fields() {
    let h = Harness::new();
    let cookie = h.login().await;
    let before = h.read_settings();
    let too_long_ascii = "a".repeat(25);
    let too_long_cjk = format!("{}档", "归档".repeat(12));
    let cases: Vec<(&str, String, &str)> = vec![
        ("empty", String::new(), "根名不能为空。"),
        ("blank", "   ".to_string(), "根名不能为空。"),
        ("dot", ".".to_string(), "根名不能是 . 或 ..。"),
        ("dotdot", "..".to_string(), "根名不能是 . 或 ..。"),
        ("too long ascii", too_long_ascii, "根名不能超过 24 个字符。"),
        ("too long cjk", too_long_cjk, "根名不能超过 24 个字符。"),
        (
            "slash",
            "a/b".to_string(),
            "根名不能包含 /、\\、: 或控制字符。",
        ),
        (
            "backslash",
            "a\\b".to_string(),
            "根名不能包含 /、\\、: 或控制字符。",
        ),
        (
            "colon",
            "a:b".to_string(),
            "根名不能包含 /、\\、: 或控制字符。",
        ),
        (
            "control",
            "a\u{7}b".to_string(),
            "根名不能包含 /、\\、: 或控制字符。",
        ),
        (
            "newline",
            "a\nb".to_string(),
            "根名不能包含 /、\\、: 或控制字符。",
        ),
        (
            "emoji",
            "😀".to_string(),
            "根名只能包含中文、字母、数字、空格与 - _ .。",
        ),
        (
            "at sign",
            "a@b".to_string(),
            "根名只能包含中文、字母、数字、空格与 - _ .。",
        ),
        (
            "reserved assets",
            "_assets".to_string(),
            "根名「_assets」是保留名称，请换一个名称。",
        ),
        (
            "reserved format",
            "_format".to_string(),
            "根名「_format」是保留名称，请换一个名称。",
        ),
        (
            "reserved nav",
            "_nav".to_string(),
            "根名「_nav」是保留名称，请换一个名称。",
        ),
        (
            "reserved archive",
            "_archive".to_string(),
            "根名「_archive」是保留名称，请换一个名称。",
        ),
        (
            "reserved search",
            "_search".to_string(),
            "根名「_search」是保留名称，请换一个名称。",
        ),
    ];
    for (label, name, message) in cases {
        let mut form = h.valid_form();
        form.set_root(&name, &h.root);
        let reply = h.post(&cookie, &form, true, &[]).await;
        assert_exact_error(&reply, "root_name_0", message);
        assert_eq!(h.read_settings(), before, "{label}: failed save wrote");
    }

    // Valid names: CJK, letters, digits, spaces, `- _ .`, `default`, 24 code
    // points (ASCII/CJK), and trim on both ends.
    let name24_ascii = "a".repeat(24);
    let name24_cjk = "归档".repeat(12);
    for (raw, stored) in [
        ("文档", "文档"),
        ("docs-2026", "docs-2026"),
        ("a b_c.d", "a b_c.d"),
        ("default", "default"),
        (name24_ascii.as_str(), name24_ascii.as_str()),
        (name24_cjk.as_str(), name24_cjk.as_str()),
        ("  文档  ", "文档"),
    ] {
        let mut form = h.valid_form();
        form.set_root(raw, &h.root);
        let reply = h.post(&cookie, &form, true, &[]).await;
        assert_eq!(reply.status, StatusCode::OK, "{raw}: {}", reply.body);
        assert_eq!(stored_root_pairs(&h)[0].0, stored, "{raw}");
    }

    // Duplicate names (trimmed) report the later row's name field.
    let mut form = h.valid_form();
    form.remove_roots();
    form.set_root_row(0, "文档", &h.root);
    form.set_root_row(1, " 文档 ", &h.root);
    let reply = h.post(&cookie, &form, true, &[]).await;
    assert_exact_error(&reply, "root_name_1", "根名「文档」重复，请换一个名称。");

    // Same directory under different names is allowed.
    let mut form = h.valid_form();
    form.remove_roots();
    form.set_root_row(0, "文档", &h.root);
    form.set_root_row(1, "设计", &h.root);
    let reply = h.post(&cookie, &form, true, &[]).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(
        stored_root_pairs(&h)
            .into_iter()
            .map(|(name, _)| name)
            .collect::<Vec<_>>(),
        vec!["文档", "设计"]
    );

    // Row order wins: an earlier row's path error is reported before a later
    // row's duplicate name.
    let missing = h.base_dir.join("missing-dup-path");
    let mut form = h.valid_form();
    form.remove_roots();
    form.set_root_row(0, "文档", &missing);
    form.set_root_row(1, "文档", &h.root);
    let reply = h.post(&cookie, &form, true, &[]).await;
    assert_exact_error(
        &reply,
        "root_path_0",
        &format!("根目录不存在或无法访问：{}", missing.display()),
    );
}

#[tokio::test]
async fn path_errors_empty_rows_and_zero_roots_render_row_and_group_errors() {
    let h = Harness::new();
    let cookie = h.login().await;
    let before = h.read_settings();

    let missing = h.base_dir.join("missing-root-path");
    let mut form = h.valid_form();
    form.set_root("default", &missing);
    let reply = h.post(&cookie, &form, true, &[]).await;
    assert_exact_error(
        &reply,
        "root_path_0",
        &format!("根目录不存在或无法访问：{}", missing.display()),
    );

    let file = h.base_dir.join("root-is-a-file.txt");
    std::fs::write(&file, "file").unwrap();
    let mut form = h.valid_form();
    form.set_root("default", &file);
    let reply = h.post(&cookie, &form, true, &[]).await;
    assert_exact_error(
        &reply,
        "root_path_0",
        &format!("根目录不是目录：{}", file.display()),
    );

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let locked = h.base_dir.join("locked-root");
        std::fs::create_dir_all(&locked).unwrap();
        std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o000)).unwrap();
        let unreadable = std::fs::read_dir(&locked).is_err();
        if unreadable {
            let mut form = h.valid_form();
            form.set_root("default", &locked);
            let reply = h.post(&cookie, &form, true, &[]).await;
            assert_exact_error(
                &reply,
                "root_path_0",
                &format!("根目录无法读取（权限不足）：{}", locked.display()),
            );
        }
        let _ = std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o755));
    }

    // Fully empty new row: the name error wins, the row is never skipped.
    let mut form = h.valid_form();
    form.remove_roots();
    form.set_root_row(0, "", "");
    let reply = h.post(&cookie, &form, true, &[]).await;
    assert_exact_error(&reply, "root_name_0", "根名不能为空。");

    let mut form = h.valid_form();
    form.set_root("默认", "");
    let reply = h.post(&cookie, &form, true, &[]).await;
    assert_exact_error(&reply, "root_path_0", "根目录不能为空");

    let mut form = h.valid_form();
    form.set_root("", &h.root);
    let reply = h.post(&cookie, &form, true, &[]).await;
    assert_exact_error(&reply, "root_name_0", "根名不能为空。");

    // Unpaired halves still form an (invalid) row on the submitted id.
    let mut form = h.valid_form();
    form.remove_roots();
    form.set("root_name_2", "只有名称");
    let reply = h.post(&cookie, &form, true, &[]).await;
    assert_exact_error(&reply, "root_path_2", "根目录不能为空");
    let mut form = h.valid_form();
    form.remove_roots();
    form.set("root_path_3", h.root.to_string_lossy());
    let reply = h.post(&cookie, &form, true, &[]).await;
    assert_exact_error(&reply, "root_name_3", "根名不能为空。");

    // Zero rows: group-level `root_rows` error, JSON + HTML re-render.
    let mut form = h.valid_form();
    form.remove_roots();
    form.set("max_preview_value", "33");
    let reply = h.post(&cookie, &form, true, &[]).await;
    assert_eq!(reply.status, StatusCode::BAD_REQUEST, "{}", reply.body);
    assert_eq!(reply.json()["field"], "root_rows");
    assert_eq!(reply.json()["error"], "至少保留一个根目录。");
    assert_eq!(reply.json()["dialog"], "confirm");
    let reply = h.post(&cookie, &form, false, &[]).await;
    assert_eq!(reply.status, StatusCode::BAD_REQUEST);
    assert!(reply.body.contains(
        "data-open-confirm=\"1\" data-confirm-action=\"save\" data-confirm-field=\"root_rows\""
    ));
    assert!(
        reply
            .body
            .contains("data-roots-editor aria-invalid=\"true\"")
    );
    assert!(
        reply
            .body
            .contains("id=\"settings-error-root_rows\" role=\"alert\">至少保留一个根目录。</p>")
    );
    assert!(!reply.body.contains("data-root-row"));
    assert!(reply.body.contains("data-root-add"));
    assert!(reply.body.contains("value=\"33\""));
    assert!(!reply.body.contains("settings-error-root_name_"));

    // A row path error re-render marks the input under its row.
    let mut form = h.valid_form();
    form.set_root("default", "/definitely/missing-root");
    let reply = h.post(&cookie, &form, false, &[]).await;
    assert_eq!(reply.status, StatusCode::BAD_REQUEST);
    assert!(reply.body.contains("data-confirm-field=\"root_path_0\""));
    assert!(reply.body.contains(
        "name=\"root_path_0\" value=\"/definitely/missing-root\" placeholder=\"目录路径\" aria-label=\"根目录路径\" data-label=\"根目录\" autocomplete=\"off\" spellcheck=\"false\" aria-invalid=\"true\""
    ));
    assert!(reply.body.contains(
        "id=\"settings-error-root_path_0\" role=\"alert\">根目录不存在或无法访问：/definitely/missing-root</p>"
    ));
    assert!(
        reply
            .body
            .contains("name=\"root_name_0\" value=\"default\" placeholder=\"名称\"")
    );
    assert_eq!(h.read_settings(), before);
}

#[tokio::test]
async fn legacy_root_field_is_a_single_default_root_and_new_rows_win() {
    let h = Harness::new();
    let cookie = h.login().await;
    let before = h.read_settings();

    let mut legacy = h.valid_form();
    legacy.remove_roots();
    legacy.set("root", h.root.to_string_lossy());
    let saved = h.post(&cookie, &legacy, true, &[]).await;
    assert_eq!(saved.status, StatusCode::OK, "{}", saved.body);
    assert_eq!(
        stored_root_pairs(&h),
        vec![("default".to_string(), h.root.to_string_lossy().to_string())]
    );

    // Legacy empty root reports the new row path field and re-renders the row.
    let mut legacy = h.valid_form();
    legacy.remove_roots();
    legacy.set("root", "");
    let reply = h.post(&cookie, &legacy, true, &[]).await;
    assert_exact_error(&reply, "root_path_0", "根目录不能为空");
    let plain = h.post(&cookie, &legacy, false, &[]).await;
    assert_eq!(plain.status, StatusCode::BAD_REQUEST);
    assert!(
        plain
            .body
            .contains("name=\"root_name_0\" value=\"default\"")
    );
    assert!(plain.body.contains("name=\"root_path_0\" value=\"\""));
    assert!(plain.body.contains("data-confirm-field=\"root_path_0\""));
    assert!(
        plain
            .body
            .contains("id=\"settings-error-root_path_0\" role=\"alert\">根目录不能为空</p>")
    );

    // Both legacy `root` and paired rows: the paired rows win entirely.
    let [alt] = <[PathBuf; 1]>::try_from(make_dirs(&h.base_dir, &["new-wins-root"])).unwrap();
    let mut both = h.valid_form();
    both.remove_roots();
    both.set("root", "/definitely/missing-legacy");
    both.set_root_row(0, "新名", &alt);
    let saved = h.post(&cookie, &both, true, &[]).await;
    assert_eq!(saved.status, StatusCode::OK, "{}", saved.body);
    assert_eq!(
        stored_root_pairs(&h),
        vec![("新名".to_string(), alt.to_string_lossy().to_string())]
    );

    let mut both = h.valid_form();
    both.remove_roots();
    both.set("root", h.root.to_string_lossy());
    both.set_root_row(0, "a/b", &h.root);
    let reply = h.post(&cookie, &both, true, &[]).await;
    assert_exact_error(&reply, "root_name_0", "根名不能包含 /、\\、: 或控制字符。");
    assert_ne!(h.read_settings(), before);
}

#[tokio::test]
async fn first_error_follows_form_order_and_rejects_bad_restart_before_writing() {
    let h = Harness::new();
    let cookie = h.login().await;
    let before = h.read_settings();

    // host / port come before the root list.
    let mut form = h.valid_form();
    form.set("host", "");
    form.set_root("default", "/definitely/missing-root");
    let reply = h.post(&cookie, &form, true, &[]).await;
    assert_exact_error(&reply, "host", "监听地址不能为空，也不能包含空白字符");
    let mut form = h.valid_form();
    form.set("port", "abc");
    form.set_root("default", "/definitely/missing-root");
    let reply = h.post(&cookie, &form, true, &[]).await;
    assert_exact_error(&reply, "port", "监听端口必须是 1–65535 的整数");

    // The root list comes before content/preview fields.
    let mut form = h.valid_form();
    form.set_root("default", "/definitely/missing-root");
    form.set("max_preview_value", "nope");
    let reply = h.post(&cookie, &form, true, &[]).await;
    assert_exact_error(
        &reply,
        "root_path_0",
        "根目录不存在或无法访问：/definitely/missing-root",
    );
    let mut form = h.valid_form();
    form.set("max_preview_value", "nope");
    let reply = h.post(&cookie, &form, true, &[]).await;
    assert_exact_error(
        &reply,
        "max_preview_value",
        "--max-preview 必须是 0 或正整数",
    );

    // Rows are checked in id order: row 1's invalid name precedes row 2's path.
    let missing_row2 = h.base_dir.join("missing-row-2");
    let mut form = h.valid_form();
    form.remove_roots();
    form.set_root_row(0, "甲", &h.root);
    form.set_root_row(1, "a/b", &h.root);
    form.set_root_row(2, "丙", &missing_row2);
    let reply = h.post(&cookie, &form, true, &[]).await;
    assert_exact_error(&reply, "root_name_1", "根名不能包含 /、\\、: 或控制字符。");
    let mut form = h.valid_form();
    form.remove_roots();
    form.set_root_row(0, "甲", &h.root);
    form.set_root_row(1, "乙", &missing_row2);
    let reply = h.post(&cookie, &form, true, &[]).await;
    assert_exact_error(
        &reply,
        "root_path_1",
        &format!("根目录不存在或无法访问：{}", missing_row2.display()),
    );

    // A failed restart validates roots first: no write, no restart request.
    std::fs::create_dir_all(h.base_dir.join("run")).unwrap();
    let count_restart_requests = || {
        read_dir_names(&h.base_dir.join("run"))
            .into_iter()
            .filter(|name| name.ends_with(".restart.toml"))
            .count()
    };
    let mut form = h.valid_form();
    form.set("action", "restart");
    form.set_root("default", "/definitely/missing-root");
    let reply = h.post(&cookie, &form, true, &[]).await;
    assert_exact_error(
        &reply,
        "root_path_0",
        "根目录不存在或无法访问：/definitely/missing-root",
    );
    assert_eq!(count_restart_requests(), 0);
    assert_eq!(h.read_settings(), before);
    assert!(h.link_path.exists());

    // A valid restart writes the ordered multi-root list and revokes the link.
    let [alt] = <[PathBuf; 1]>::try_from(make_dirs(&h.base_dir, &["restart-alt"])).unwrap();
    let mut form = h.valid_form();
    form.set("action", "restart");
    form.remove_roots();
    form.set_root_row(0, "主", &h.root);
    form.set_root_row(1, "文档", &alt);
    let reply = h.post(&cookie, &form, true, &[]).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.json()["action"], "restart");
    assert_eq!(reply.json()["redirect"], CLEAN);
    assert_eq!(
        stored_root_pairs(&h),
        vec![
            ("主".to_string(), h.root.to_string_lossy().to_string()),
            ("文档".to_string(), alt.to_string_lossy().to_string()),
        ]
    );
    assert_eq!(count_restart_requests(), 1);
    assert!(!h.link_path.exists());
}
