//! ARC-05: encrypted archives, password prompt, unlock endpoint and sessions.

use super::support::*;

use std::fs;
use std::path::Path;

use axum::body::Body;
use axum::http::{HeaderMap, Method, Request, StatusCode};
use mirador::test_support::archive::{ArchiveErrorKind, ArchiveStore, ArchiveUnlocks};
use mirador::test_support::limits::ArchiveLimits;

fn cookie_of(headers: &HeaderMap) -> String {
    header_values(headers, "set-cookie")
        .first()
        .map(|value| value.split(';').next().unwrap_or("").to_string())
        .unwrap_or_default()
}

fn is_hex_id(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|byte| byte.is_ascii_hexdigit())
}

fn input_tag<'a>(html: &'a str, id: &str) -> &'a str {
    let needle = format!("id=\"{id}\"");
    let at = html
        .find(&needle)
        .unwrap_or_else(|| panic!("missing input {id}"));
    let start = html[..at].rfind('<').unwrap();
    let end = html[at..].find('>').unwrap() + at;
    &html[start..=end]
}

fn islands(html: &str) -> Vec<&str> {
    let marker = "data-islands=\"";
    let start = html
        .find(marker)
        .unwrap_or_else(|| panic!("missing data-islands in {html}"))
        + marker.len();
    let end = html[start..].find('"').unwrap() + start;
    html[start..end].split_whitespace().collect()
}

#[test]
fn unlock_sessions_hold_grants_one_shot_passes_and_cap_at_32() {
    let unlocks = ArchiveUnlocks::new();
    let first = Path::new("/tmp/secret.zip");
    let second = Path::new("/tmp/other.zip");
    let id = unlocks.grant(None, first, "pass");
    assert!(is_hex_id(&id), "session id is 32 random bytes hex: {id}");

    let session = unlocks.open(&id).unwrap();
    assert_eq!(
        session.password_for(first).as_deref().map(String::as_str),
        Some("pass")
    );
    assert!(session.password_for(second).is_none());
    assert!(session.has_grants());
    assert!(!session.take_unlock_pass());
    session.set_unlock_pass();
    assert!(session.take_unlock_pass(), "unlock pass is consumed once");
    assert!(!session.take_unlock_pass());

    // Granting into an existing session adds a layer password and keeps its id.
    let same = unlocks.grant(Some(&id), second, "other-pass");
    assert_eq!(same, id);
    let session = unlocks.open(&id).unwrap();
    assert_eq!(
        session.password_for(first).as_deref().map(String::as_str),
        Some("pass")
    );
    assert_eq!(
        session.password_for(second).as_deref().map(String::as_str),
        Some("other-pass")
    );

    // Unknown session ids create a fresh session instead of reviving the id.
    let fresh = unlocks.grant(Some("deadbeef"), first, "x");
    assert_ne!(fresh, "deadbeef");
    assert!(is_hex_id(&fresh));
    assert!(unlocks.open("deadbeef").is_none());

    unlocks.revoke(&id);
    assert!(unlocks.open(&id).is_none());

    // At most 32 sessions live; the oldest unused session is evicted.
    let unlocks = ArchiveUnlocks::new();
    let mut ids = Vec::new();
    for index in 0..33 {
        let archive = format!("/tmp/session-{index}.zip");
        ids.push(unlocks.grant(None, Path::new(&archive), "p"));
    }
    assert!(unlocks.open(&ids[0]).is_none(), "oldest session is evicted");
    for id in &ids[1..] {
        assert!(unlocks.open(id).is_some(), "{id} stays");
    }
    // A recently opened session survives the next eviction round.
    assert!(unlocks.open(&ids[1]).is_some());
    let extra = unlocks.grant(None, Path::new("/tmp/session-extra.zip"), "p");
    assert!(
        unlocks.open(&ids[1]).is_some(),
        "touched session was not evicted"
    );
    assert!(unlocks.open(&extra).is_some());
    let live = ids.iter().filter(|id| unlocks.open(id).is_some()).count();
    assert_eq!(live, 31, "32 sessions total including the new one");
}

#[test]
fn encrypted_fixture_kinds_need_the_right_password_and_keep_budget_checks() {
    let root = fixture_root("ARC-05");
    let store = ArchiveStore::isolated();

    for (name, password, expected) in [
        ("encrypted.zip", "secret", "secret payload\n"),
        ("encrypted-aes.zip", "aes-pass", "AES ZIP 秘密"),
        ("encrypted.7z", "7z-pass", "# 7z 加密 Markdown"),
        ("encrypted-data.7z", "7z-data-pass", "7z 数据加密机密文本"),
        ("partial-encrypted.zip", "partial-pass", "部分加密机密文本"),
    ] {
        let request = archive_request(&root.join(name));
        let required = store.get(&request).unwrap_err();
        assert_eq!(required.kind, ArchiveErrorKind::PasswordRequired, "{name}");
        assert!(
            !required.message.contains(password),
            "{name}: error leaks password"
        );
        let wrong = store
            .get_with_password(&request, "definitely-wrong")
            .unwrap_err();
        assert_eq!(wrong.kind, ArchiveErrorKind::BadPassword, "{name}: {wrong}");
        assert!(wrong.message.contains("密码不正确"), "{name}: {wrong}");
        assert!(!wrong.message.contains("definitely-wrong"));
        let extracted = store.get_with_password(&request, password).unwrap();
        let joined = || {
            let mut text = String::new();
            for entry in walk_files(&extracted.root) {
                if let Ok(content) = fs::read_to_string(&entry) {
                    text.push_str(&content);
                }
            }
            text
        };
        let all_text = joined();
        assert!(all_text.contains(expected), "{name}: {all_text}");
        assert!(
            !extracted.root.to_string_lossy().contains(password),
            "{name}: password leaked into extraction path"
        );
        let again = store.get_with_password(&request, password).unwrap();
        assert!(
            std::sync::Arc::ptr_eq(&extracted, &again),
            "{name}: cache hit"
        );
        assert_eq!(
            store.get(&request).unwrap_err().kind,
            ArchiveErrorKind::PasswordRequired,
            "{name}: unauthenticated request still prompts"
        );
    }

    // Partial encryption: plain entries are hidden until the password verifies,
    // then both plain and encrypted entries are readable.
    let partial = store
        .get_with_password(
            &archive_request(&root.join("partial-encrypted.zip")),
            "partial-pass",
        )
        .unwrap();
    assert_eq!(
        fs::read_to_string(partial.root.join("locked.txt")).unwrap(),
        "部分加密机密文本\n"
    );
    assert_eq!(
        fs::read_to_string(partial.root.join("plain.txt")).unwrap(),
        "公开说明：此条目未加密\n"
    );
    assert!(partial.root.join("docs/plain.md").is_file());

    // AES contents: Markdown, image, HTML, text and nested doc dir.
    let aes = store
        .get_with_password(
            &archive_request(&root.join("encrypted-aes.zip")),
            "aes-pass",
        )
        .unwrap();
    for rel in [
        "secret.md",
        "pic.png",
        "docs/page.html",
        "docs/style.css",
        "docs/note.txt",
    ] {
        assert!(aes.root.join(rel).is_file(), "missing {rel}");
    }
    assert!(
        fs::read_to_string(aes.root.join("secret.md"))
            .unwrap()
            .contains("AES ZIP 秘密")
    );

    // Corrupt/multi-disk never masquerade as password prompts or bad passwords.
    for (name, title) in [
        ("encrypted-multidisk.zip", "暂不支持分卷压缩包"),
        ("encrypted-corrupt.zip", "压缩包已损坏或不完整"),
    ] {
        let request = archive_request(&root.join(name));
        for error in [
            store.get(&request).unwrap_err(),
            store.get_with_password(&request, "aes-pass").unwrap_err(),
        ] {
            assert_eq!(error.kind, ArchiveErrorKind::Other, "{name}: {error}");
            assert_ne!(error.kind, ArchiveErrorKind::PasswordRequired);
            assert_ne!(error.kind, ArchiveErrorKind::BadPassword);
            assert_eq!(error.copy().title, title, "{name}");
        }
    }

    // Budget checks still apply to encrypted archives and report TooLarge, not
    // a password failure; the container size check runs before any password.
    let aes_request = archive_request(&root.join("encrypted-aes.zip"));
    let error = ArchiveStore::with_limits_isolated(ArchiveLimits {
        max_entries: 1,
        ..Default::default()
    })
    .get_with_password(&aes_request, "aes-pass")
    .unwrap_err();
    assert_eq!(error.kind, ArchiveErrorKind::TooLarge, "{error}");
    assert!(error.message.contains("压缩包条目超过 1 个"), "{error}");
    let error = ArchiveStore::with_limits_isolated(ArchiveLimits {
        max_extracted_bytes: 10,
        ..Default::default()
    })
    .get_with_password(&aes_request, "aes-pass")
    .unwrap_err();
    assert_eq!(error.kind, ArchiveErrorKind::TooLarge, "{error}");
    let error = ArchiveStore::with_limits_isolated(ArchiveLimits {
        max_bytes: 1,
        ..Default::default()
    })
    .get_with_password(&aes_request, "wrong")
    .unwrap_err();
    assert_eq!(error.kind, ArchiveErrorKind::TooLarge, "{error}");
    assert!(error.message.contains("压缩包超过 1 字节 上限"), "{error}");
}

fn walk_files(root: &Path) -> Vec<std::path::PathBuf> {
    let mut out = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                stack.push(path);
            } else {
                out.push(path);
            }
        }
    }
    out
}

#[tokio::test]
async fn prompt_page_marks_up_the_dialog_without_leaking_entries_or_password() {
    let root = fixture_root("ARC-05");
    let router = app(state(&root));

    let (status, headers, html) = get_doc(&router, "/encrypted-aes.zip/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        header(&headers, "cache-control").contains("no-store"),
        "{}",
        header(&headers, "cache-control")
    );
    for needle in [
        "<dialog class=\"archive-lock-dialog\" id=\"archive-unlock-dialog\"",
        "open data-archive-unlock=\"1\"",
        "data-archive-endpoint=\"/_archive?__mirador=archive\"",
        "data-archive-path=\"encrypted-aes.zip/\"",
        "data-archive-cancel=\"/\"",
        "<form class=\"archive-lock-form\" id=\"archive-unlock-form\" method=\"post\" action=\"/_archive?__mirador=archive\">",
        "<input type=\"hidden\" name=\"path\" value=\"encrypted-aes.zip/\">",
        "<input type=\"hidden\" name=\"query\" value=\"\">",
        "id=\"archive-unlock-layer\">encrypted-aes.zip<",
        "id=\"archive-unlock-submit\" type=\"submit\">解锁预览",
        "id=\"archive-unlock-cancel\" href=\"/\"",
        "data-archive-unlock=\"1\"",
    ] {
        assert!(html.contains(needle), "missing {needle}");
    }
    let input = input_tag(&html, "archive-unlock-password");
    for attr in [
        "name=\"password\"",
        "type=\"password\"",
        "maxlength=\"512\"",
        "autocomplete=\"off\"",
        "aria-required=\"true\"",
        "autofocus",
    ] {
        assert!(
            input.contains(attr),
            "password input missing {attr}: {input}"
        );
    }
    assert!(
        !input
            .split_whitespace()
            .any(|part| part == "required" || part.starts_with("required=")),
        "password field relies on JS validation, not the required attribute: {input}"
    );
    assert!(input.contains("aria-required=\"true\""), "{input}");
    // The prompt page mounts the archive island only; document, directory and
    // source islands (and the global media service) never become page islands.
    let prompt_islands = islands(&html);
    assert!(
        prompt_islands.contains(&"archive"),
        "archive island is mounted for the dialog: {prompt_islands:?}"
    );
    for island in [
        "toc",
        "code",
        "linetarget",
        "source",
        "minimap",
        "dirrows",
        "dirzip",
        "media",
    ] {
        assert!(
            !prompt_islands.contains(&island),
            "prompt must not mount {island}: {prompt_islands:?}"
        );
    }
    assert!(html.contains("archive-lock-hint"), "{html}");
    assert!(
        html.contains("aria-describedby=\"archive-unlock-error\""),
        "{html}"
    );

    // Neither entries nor content nor the password leak before unlocking.
    for leaked in ["secret.md", "AES ZIP 秘密", "docs/page.html", "aes-pass"] {
        assert!(!html.contains(leaked), "prompt leaked {leaked}");
    }

    // Plain archives are zero-touch: no prompt, no cookie.
    let (status, headers, html) = get_doc(&router, "/sample.zip/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(!html.contains("archive-unlock-dialog"), "{html}");
    assert!(!html.contains("data-archive-unlock"), "{html}");
    assert_eq!(
        header_values(&headers, "set-cookie").len(),
        0,
        "plain archive sets no unlock cookie"
    );
    assert!(
        html.contains("secret.txt") || html.contains("docs/"),
        "{html}"
    );

    // No-JS native form markup: wrong password re-renders the prompt in place.
    let (status, headers, html) = post_form(
        &router,
        "/_archive?__mirador=archive",
        &form_body("encrypted.zip/", "wrong-pass"),
        false,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(header(&headers, "content-type").starts_with("text/html"));
    assert!(html.contains("archive-unlock-dialog"), "{html}");
    assert!(html.contains("密码不正确"), "{html}");
    assert!(!html.contains("secret.txt"), "{html}");
    assert!(!html.contains("wrong-pass"), "{html}");
    assert!(!html.contains("secret payload"), "{html}");
    let (status, headers, _) = post_form(
        &router,
        "/_archive?__mirador=archive",
        &form_body("encrypted.zip/", "secret"),
        false,
    )
    .await;
    assert_eq!(status, StatusCode::SEE_OTHER);
    assert_eq!(header(&headers, "location"), "/encrypted.zip/");
    let cookie = cookie_of(&headers);
    assert!(cookie.starts_with("mirador_archive_unlock="), "{cookie}");
    assert!(is_hex_id(cookie.split_once('=').unwrap().1));

    // The no-JS success response carries the same HttpOnly/SameSite cookie.
    let set_cookie = header_values(&headers, "set-cookie").join("\n");
    assert!(
        set_cookie.contains("Path=/; HttpOnly; SameSite=Lax"),
        "{set_cookie}"
    );
    assert!(
        !set_cookie.contains("Secure"),
        "plain HTTP cookie: {set_cookie}"
    );
    assert!(
        !set_cookie.contains("secret"),
        "cookie leaks password: {set_cookie}"
    );
}

#[tokio::test]
async fn unlock_endpoint_json_contract_validation_and_route_order() {
    let root = fixture_root("ARC-05");
    let router = app(state(&root));
    let endpoint = "/_archive?__mirador=archive";

    // Success contract for ZipCrypto.
    let (status, headers, body) = post_form(
        &router,
        endpoint,
        &form_body("encrypted.zip/", "secret"),
        true,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(header(&headers, "content-type").starts_with("application/json"));
    let value: serde_json::Value = serde_json::from_str(&body).unwrap();
    assert_eq!(value["status"], "ready", "{body}");
    assert_eq!(value["redirect"], "/encrypted.zip/", "{body}");
    let cookie = cookie_of(&headers);
    let cookie_value = cookie.split_once('=').unwrap().1;
    assert!(is_hex_id(cookie_value), "opaque session id: {cookie_value}");
    let set_cookie = header_values(&headers, "set-cookie").join("\n");
    assert!(set_cookie.contains("HttpOnly"), "{set_cookie}");
    assert!(set_cookie.contains("SameSite=Lax"), "{set_cookie}");
    assert!(set_cookie.contains("Path=/"), "{set_cookie}");
    assert!(!set_cookie.contains("Secure"), "{set_cookie}");
    assert!(!set_cookie.contains("secret"), "{set_cookie}");
    assert!(
        !body.contains("secret"),
        "response body leaks password: {body}"
    );

    // Wrong password: 401 envelope with layer/archive, no cookie, no content.
    let (status, headers, body) = post_form(
        &router,
        endpoint,
        &form_body("encrypted-aes.zip/", "not-the-password"),
        true,
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(header_values(&headers, "set-cookie").len(), 0);
    let value: serde_json::Value = serde_json::from_str(&body).unwrap();
    assert_eq!(value["status"], "error");
    assert_eq!(value["title"], "密码不正确");
    assert_eq!(value["message"], "密码不正确，或加密数据已损坏。");
    assert!(value["advice"].as_str().unwrap().contains("重新输入密码"));
    assert_eq!(value["layer"], "encrypted-aes.zip");
    assert_eq!(value["archive"], "encrypted-aes.zip");
    for leaked in ["secret.md", "AES ZIP 秘密", "not-the-password"] {
        assert!(
            !body.contains(leaked),
            "wrong-password body leaks {leaked}: {body}"
        );
    }

    // Empty and over-long passwords are validation errors (400), not 401s.
    let (status, _, body) = post_form(
        &router,
        endpoint,
        &form_body("encrypted-aes.zip/", ""),
        true,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let value: serde_json::Value = serde_json::from_str(&body).unwrap();
    assert_eq!(value["status"], "error");
    assert_eq!(value["message"], "请输入密码");
    let long = "x".repeat(1025);
    let (status, _, body) = post_form(
        &router,
        endpoint,
        &form_body("encrypted-aes.zip/", &long),
        true,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let value: serde_json::Value = serde_json::from_str(&body).unwrap();
    assert_eq!(value["message"], "密码过长");
    let limit = "x".repeat(1024);
    let (status, _, body) = post_form(
        &router,
        endpoint,
        &form_body("encrypted-aes.zip/", &limit),
        true,
    )
    .await;
    assert_eq!(
        status,
        StatusCode::UNAUTHORIZED,
        "1024 bytes reaches the verifier"
    );
    let value: serde_json::Value = serde_json::from_str(&body).unwrap();
    assert_eq!(value["title"], "密码不正确");

    // Target validation and normalization.
    for (target, expected_status, message) in [
        (
            "../escape.zip/",
            StatusCode::BAD_REQUEST,
            "压缩包路径不正确",
        ),
        (
            "encrypted-aes.zip/../sample.zip/",
            StatusCode::BAD_REQUEST,
            "压缩包路径不正确",
        ),
        ("", StatusCode::BAD_REQUEST, "压缩包路径不正确"),
        (
            "encrypted-aes.zip\\x",
            StatusCode::BAD_REQUEST,
            "压缩包路径不正确",
        ),
        (
            "missing.zip/",
            StatusCode::NOT_FOUND,
            "压缩包不存在或已移动",
        ),
        ("plain.md", StatusCode::NOT_FOUND, "压缩包不存在或已移动"),
    ] {
        let (status, _, body) =
            post_form(&router, endpoint, &form_body(target, "aes-pass"), true).await;
        assert_eq!(status, expected_status, "{target}: {body}");
        let value: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(value["status"], "error", "{target}: {body}");
        assert_eq!(value["message"], message, "{target}: {body}");
    }
    // A path with a leading slash is normalized to the same relative target.
    let (status, headers, body) = post_form(
        &router,
        endpoint,
        &form_body("/encrypted.zip/", "secret"),
        true,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&body).unwrap()["redirect"],
        "/encrypted.zip/"
    );
    assert!(cookie_of(&headers).starts_with("mirador_archive_unlock="));

    // Query validation: control characters / non-ASCII are rejected.
    let bad_query = "path=encrypted-aes.zip%2F&query=a%3D1%0D%0AX%3A%20y&password=x";
    let (status, _, body) = post_form(&router, endpoint, bad_query, true).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&body).unwrap()["message"],
        "地址格式不正确"
    );

    // Body limit (64 KiB), invalid UTF-8, and missing body.
    let oversized = format!(
        "path=encrypted-aes.zip%2F&query=&password={}",
        "x".repeat(70 * 1024)
    );
    let (status, _, body) = post_form(&router, endpoint, &oversized, true).await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE, "{body}");
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&body).unwrap()["message"],
        "请求体过大"
    );
    let raw_request = Request::builder()
        .method(Method::POST)
        .uri(endpoint)
        .header("content-type", "application/x-www-form-urlencoded")
        .header("accept", "application/json")
        .body(Body::from(vec![0xffu8, 0xfe]))
        .unwrap();
    let (status, _, body) = send(router.clone(), raw_request).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&String::from_utf8_lossy(&body)).unwrap()["message"],
        "请求格式不正确"
    );
    let (status, _, body) = post_form(&router, endpoint, "", true).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&body).unwrap()["message"],
        "压缩包路径不正确"
    );

    // Format/too-large errors keep the JSON envelope and never echo raw errors.
    for (target, expected_status, title, raw) in [
        (
            "encrypted-multidisk.zip/",
            StatusCode::BAD_REQUEST,
            "暂不支持分卷压缩包",
            "Multi-disk",
        ),
        (
            "encrypted-corrupt.zip/",
            StatusCode::BAD_REQUEST,
            "压缩包已损坏或不完整",
            "EOCD",
        ),
        (
            "high-dict.tar.xz/",
            StatusCode::BAD_REQUEST,
            "压缩包超出资源限制",
            "mem_limit",
        ),
        (
            "garbage.7z/",
            StatusCode::BAD_REQUEST,
            "无法预览压缩包",
            "BadSignature",
        ),
    ] {
        let (status, headers, body) =
            post_form(&router, endpoint, &form_body(target, "candidate"), true).await;
        assert_eq!(status, expected_status, "{target}: {body}");
        assert_eq!(header_values(&headers, "set-cookie").len(), 0, "{target}");
        let value: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(value["status"], "error", "{target}: {body}");
        assert_eq!(value["title"], title, "{target}: {body}");
        assert!(!body.contains(raw), "{target} leaks raw {raw}: {body}");
    }

    // Plain archive unlock posts succeed without creating a session or cookie.
    let (status, headers, body) = post_form(
        &router,
        endpoint,
        &form_body("sample.zip/", "ignored"),
        true,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let value: serde_json::Value = serde_json::from_str(&body).unwrap();
    assert_eq!(value["status"], "ready");
    assert_eq!(value["redirect"], "/sample.zip/");
    assert_eq!(header_values(&headers, "set-cookie").len(), 0);

    // Marker/method ordering: GET with marker 405 text; no/wrong marker falls
    // back to the ordinary file route (404 GET, 405 POST HTML).
    let (status, headers, body) = get_text(&router, endpoint).await;
    assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED);
    assert!(header(&headers, "content-type").starts_with("text/plain"));
    assert_eq!(body, "这个操作暂时不支持");
    let (status, headers, _) = get_text(&router, "/_archive").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert!(header(&headers, "content-type").starts_with("text/html"));
    for uri in ["/_archive", "/_archive?__mirador=wrong"] {
        let (status, _, body) = call(router.clone(), Method::POST, uri).await;
        assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED, "{uri}");
        assert!(
            String::from_utf8_lossy(&body).contains("这个操作暂时不支持"),
            "{uri}"
        );
    }
}

#[tokio::test]
async fn unlock_field_length_boundaries_and_native_empty_password() {
    let root = fixture_root("ARC-05");
    let router = app(state(&root));
    let endpoint = "/_archive?__mirador=archive";

    // `path` up to 8192 bytes passes field validation and then misses as a
    // normal target; 8193 bytes is rejected as a malformed archive path.
    let path_at_limit = format!("{}.zip/", "a".repeat(8187));
    assert_eq!(path_at_limit.len(), 8192);
    let (status, _, body) = post_form(
        &router,
        endpoint,
        &form_body(&path_at_limit, "secret"),
        true,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{body}");
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&body).unwrap()["message"],
        "压缩包不存在或已移动"
    );
    let path_over = format!("{}.zip/", "a".repeat(8188));
    assert_eq!(path_over.len(), 8193);
    let (status, _, body) =
        post_form(&router, endpoint, &form_body(&path_over, "secret"), true).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&body).unwrap()["message"],
        "压缩包路径不正确"
    );

    // `query` is limited to 4096 printable ASCII bytes; the exact limit reaches
    // unlock and is preserved in the redirect, one byte over or non-ASCII is
    // rejected as a bad address.
    let query_at_limit = format!("q={}", "a".repeat(4094));
    assert_eq!(query_at_limit.len(), 4096);
    let (status, _, body) = post_form(
        &router,
        endpoint,
        &form_body_with_query("encrypted.zip/", &query_at_limit, "secret"),
        true,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let value: serde_json::Value = serde_json::from_str(&body).unwrap();
    assert_eq!(value["status"], "ready", "{body}");
    assert_eq!(
        value["redirect"],
        format!("/encrypted.zip/?{query_at_limit}"),
        "{body}"
    );
    let query_over = format!("q={}", "a".repeat(4095));
    assert_eq!(query_over.len(), 4097);
    for bad_query in [query_over.as_str(), "q=中文"] {
        let (status, _, body) = post_form(
            &router,
            endpoint,
            &form_body_with_query("encrypted.zip/", bad_query, "secret"),
            true,
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{bad_query}: {body}");
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&body).unwrap()["message"],
            "地址格式不正确",
            "{bad_query}: {body}"
        );
    }

    // Native HTML form with an empty password re-renders the prompt in place
    // with the validation message, sets no cookie and leaks no entry content.
    let (status, headers, html) =
        post_form(&router, endpoint, &form_body("encrypted.zip/", ""), false).await;
    assert_eq!(status, StatusCode::OK, "{html}");
    assert!(header(&headers, "content-type").starts_with("text/html"));
    assert!(html.contains("archive-unlock-dialog"), "{html}");
    assert!(html.contains("请输入密码"), "{html}");
    assert!(!html.contains("secret payload"), "{html}");
    assert_eq!(header_values(&headers, "set-cookie").len(), 0);
}

#[tokio::test]
async fn unlock_pass_referer_refresh_and_direct_reentry_control_reuse() {
    let root = fixture_root("ARC-05");
    let router = app(state(&root));
    let endpoint = "/_archive?__mirador=archive";
    let host = "127.0.0.1:8000";
    let base = "http://127.0.0.1:8000";

    let unlock = |target: &'static str| {
        let router = router.clone();
        async move {
            let (status, headers, body) =
                post_form(&router, endpoint, &form_body(target, "secret"), true).await;
            assert_eq!(status, StatusCode::OK, "{body}");
            cookie_of(&headers)
        }
    };

    // The request right after an unlock passes once without a Referer.
    let cookie = unlock("encrypted.zip/").await;
    let (status, headers, body) = get_with_headers(
        &router,
        "/encrypted.zip/",
        &[
            ("cookie", &cookie),
            ("sec-fetch-mode", "navigate"),
            ("sec-fetch-dest", "document"),
        ],
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{}", String::from_utf8_lossy(&body));
    let html = String::from_utf8(body).unwrap();
    assert!(html.contains("secret.txt"), "{html}");
    assert!(!html.contains("archive-unlock-dialog"), "{html}");
    assert_eq!(header_values(&headers, "set-cookie").len(), 0);

    // A direct re-entry (no Referer, no unlock pass) asks again and clears the cookie.
    let (status, headers, body) = get_with_headers(
        &router,
        "/encrypted.zip/",
        &[
            ("cookie", &cookie),
            ("sec-fetch-mode", "navigate"),
            ("sec-fetch-dest", "document"),
        ],
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let html = String::from_utf8(body).unwrap();
    assert!(html.contains("archive-unlock-dialog"), "{html}");
    assert!(!html.contains("secret.txt"), "{html}");
    let cleared = header_values(&headers, "set-cookie").join("\n");
    assert!(
        cleared.contains("Max-Age=0"),
        "direct re-entry clears the session: {cleared}"
    );
    assert!(cleared.contains("mirador_archive_unlock=;"), "{cleared}");

    // Referer inside the archive tree reuses the session (relative or same-origin).
    let cookie = unlock("encrypted.zip/").await;
    let (_, _, body) = get_with_headers(
        &router,
        "/encrypted.zip/",
        &[
            ("cookie", &cookie),
            ("host", host),
            ("sec-fetch-mode", "navigate"),
            ("sec-fetch-dest", "document"),
        ],
    )
    .await;
    assert!(
        String::from_utf8_lossy(&body).contains("secret.txt"),
        "unlock pass landing"
    );
    let (status, headers, body) = get_with_headers(
        &router,
        "/encrypted.zip/secret.txt",
        &[
            ("cookie", &cookie),
            ("host", host),
            ("referer", &format!("{base}/encrypted.zip/")),
            ("sec-fetch-mode", "navigate"),
            ("sec-fetch-dest", "document"),
        ],
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header_values(&headers, "set-cookie").len(), 0);
    assert!(String::from_utf8(body).unwrap().contains("secret payload"));

    // An external Referer (same path, different origin) does not reuse the session.
    let (_, headers, body) = get_with_headers(
        &router,
        "/encrypted.zip/",
        &[
            ("cookie", &cookie),
            ("host", host),
            ("referer", "https://evil.example/encrypted.zip/"),
            ("sec-fetch-mode", "navigate"),
            ("sec-fetch-dest", "document"),
        ],
    )
    .await;
    let html = String::from_utf8(body).unwrap();
    assert!(html.contains("archive-unlock-dialog"), "{html}");
    assert!(!html.contains("secret.txt"), "{html}");
    assert!(
        header_values(&headers, "set-cookie")
            .join("\n")
            .contains("Max-Age=0")
    );

    // A reload (Cache-Control: max-age=0) asks again even with an in-archive Referer.
    let cookie = unlock("encrypted.zip/").await;
    let (_, _, body) = get_with_headers(
        &router,
        "/encrypted.zip/",
        &[
            ("cookie", &cookie),
            ("sec-fetch-mode", "navigate"),
            ("sec-fetch-dest", "document"),
        ],
    )
    .await;
    assert!(String::from_utf8_lossy(&body).contains("secret.txt"));
    let (_, headers, body) = get_with_headers(
        &router,
        "/encrypted.zip/",
        &[
            ("cookie", &cookie),
            ("host", host),
            ("referer", &format!("{base}/encrypted.zip/")),
            ("cache-control", "max-age=0"),
            ("sec-fetch-mode", "navigate"),
            ("sec-fetch-dest", "document"),
        ],
    )
    .await;
    let html = String::from_utf8(body).unwrap();
    assert!(html.contains("archive-unlock-dialog"), "{html}");
    assert!(!html.contains("secret.txt"), "{html}");
    assert!(
        header_values(&headers, "set-cookie")
            .join("\n")
            .contains("Max-Age=0")
    );

    // Subresources ride the session; without a cookie an image URL returns the
    // prompt page instead of the image bytes.
    let (_, headers, _) = post_form(
        &router,
        endpoint,
        &form_body("encrypted-aes.zip/", "aes-pass"),
        true,
    )
    .await;
    let cookie = cookie_of(&headers);
    assert!(cookie.starts_with("mirador_archive_unlock="));
    let (_, _, _) = get_with_headers(
        &router,
        "/encrypted-aes.zip/",
        &[
            ("cookie", &cookie),
            ("sec-fetch-mode", "navigate"),
            ("sec-fetch-dest", "document"),
        ],
    )
    .await;
    let (status, headers, body) = get_with_headers(
        &router,
        "/encrypted-aes.zip/pic.png",
        &[("cookie", &cookie), ("sec-fetch-dest", "image")],
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-type"), "image/png");
    assert!(body.starts_with(b"\x89PNG"));
    let (status, headers, body) = get_with_headers(
        &router,
        "/encrypted-aes.zip/pic.png",
        &[("sec-fetch-dest", "image")],
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(header(&headers, "content-type").starts_with("text/html"));
    let html = String::from_utf8(body).unwrap();
    assert!(html.contains("archive-unlock-dialog"), "{html}");
    assert!(!html.contains("AES ZIP 秘密"), "{html}");

    // A metadata request (missing Sec-Fetch-Dest) is treated as a document and
    // cannot bypass the gate: after the unlock pass is spent, it asks again.
    let cookie = unlock("encrypted.zip/").await;
    let (_, _, body) = get_with_headers(
        &router,
        "/encrypted.zip/",
        &[
            ("cookie", &cookie),
            ("sec-fetch-mode", "navigate"),
            ("sec-fetch-dest", "document"),
        ],
    )
    .await;
    assert!(String::from_utf8_lossy(&body).contains("secret.txt"));
    let (_, headers, body) =
        get_with_headers(&router, "/encrypted.zip/", &[("cookie", &cookie)]).await;
    assert!(String::from_utf8_lossy(&body).contains("archive-unlock-dialog"));
    assert!(
        header_values(&headers, "set-cookie")
            .join("\n")
            .contains("Max-Age=0")
    );
}

#[tokio::test]
async fn nested_encrypted_layers_ask_separately_on_one_session_cookie() {
    let root = fixture_root("ARC-05");
    let router = app(state(&root));
    let endpoint = "/_archive?__mirador=archive";
    let host = "127.0.0.1:8000";
    let base = "http://127.0.0.1:8000";

    // Directed unlock of the inner layer with the outer password: the outer
    // layer is granted, the inner layer asks for its own password (status need).
    let (status, headers, body) = post_form(
        &router,
        endpoint,
        &form_body("double-encrypted.zip/inner.zip/", "outer-pass"),
        true,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let value: serde_json::Value = serde_json::from_str(&body).unwrap();
    assert_eq!(value["status"], "need", "{body}");
    assert_eq!(value["layer"], "inner.zip");
    assert_eq!(value["archive"], "double-encrypted.zip/inner.zip");
    assert_eq!(value["message"], "这个压缩包也已加密，请继续输入它的密码。");
    assert!(!body.contains("inner.md"), "{body}");
    let cookie = cookie_of(&headers);
    assert!(cookie.starts_with("mirador_archive_unlock="));
    assert!(!body.contains("outer-pass"));

    // Wrong password for the inner layer stays on that layer and leaks nothing.
    let wrong_inner = Request::builder()
        .method(Method::POST)
        .uri(endpoint)
        .header("content-type", "application/x-www-form-urlencoded")
        .header("accept", "application/json")
        .header("cookie", &cookie)
        .body(Body::from(form_body(
            "double-encrypted.zip/inner.zip/",
            "wrong-inner",
        )))
        .unwrap();
    let (status, _, body) = send(router.clone(), wrong_inner).await;
    let body = String::from_utf8(body).unwrap();
    let value: serde_json::Value = serde_json::from_str(&body).unwrap();
    assert_eq!(status, StatusCode::UNAUTHORIZED, "{body}");
    assert_eq!(value["layer"], "inner.zip");
    assert_eq!(value["archive"], "double-encrypted.zip/inner.zip");
    assert!(!body.contains("内层 ZIP 中的秘密"), "{body}");

    // Reuse the same cookie to unlock the inner layer: ready on the same session.
    let req = Request::builder()
        .method(Method::POST)
        .uri(endpoint)
        .header("content-type", "application/x-www-form-urlencoded")
        .header("accept", "application/json")
        .header("cookie", &cookie)
        .body(Body::from(form_body(
            "double-encrypted.zip/inner.zip/",
            "inner-pass",
        )))
        .unwrap();
    let (status, _, body) = send(router.clone(), req).await;
    assert_eq!(status, StatusCode::OK, "{}", String::from_utf8_lossy(&body));
    let value: serde_json::Value = serde_json::from_str(&String::from_utf8_lossy(&body)).unwrap();
    assert_eq!(value["status"], "ready");
    assert_eq!(value["redirect"], "/double-encrypted.zip/inner.zip/");

    // The landing request after unlocking passes once; the listing shows inner entries.
    let (_, _, body) = get_with_headers(
        &router,
        "/double-encrypted.zip/inner.zip/",
        &[
            ("cookie", &cookie),
            ("sec-fetch-mode", "navigate"),
            ("sec-fetch-dest", "document"),
        ],
    )
    .await;
    let html = String::from_utf8(body).unwrap();
    assert!(html.contains("inner.md"), "{html}");
    assert!(!html.contains("archive-unlock-dialog"), "{html}");

    // In-archive link navigation on the same session renders the inner markdown
    // with its relative image; the outer and inner grants both live in the session.
    let (status, _, body) = get_with_headers(
        &router,
        "/double-encrypted.zip/inner.zip/inner.md",
        &[
            ("cookie", &cookie),
            ("host", host),
            (
                "referer",
                &format!("{base}/double-encrypted.zip/inner.zip/"),
            ),
            ("sec-fetch-mode", "navigate"),
            ("sec-fetch-dest", "document"),
        ],
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let html = String::from_utf8(body).unwrap();
    assert!(html.contains("内层 ZIP 中的秘密"), "{html}");
    assert!(
        html.contains("src=\"/double-encrypted.zip/inner.zip/pic.png\""),
        "{html}"
    );
    let (status, headers, _) = get_with_headers(
        &router,
        "/double-encrypted.zip/inner.zip/pic.png",
        &[("cookie", &cookie), ("sec-fetch-dest", "image")],
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header(&headers, "content-type"), "image/png");

    // A refresh at the inner layer drops all grants and asks for the outer layer
    // first again; the prompt names the outermost archive.
    let (_, headers, body) = get_with_headers(
        &router,
        "/double-encrypted.zip/inner.zip/",
        &[
            ("cookie", &cookie),
            ("host", host),
            (
                "referer",
                &format!("{base}/double-encrypted.zip/inner.zip/"),
            ),
            ("cache-control", "max-age=0"),
            ("sec-fetch-mode", "navigate"),
            ("sec-fetch-dest", "document"),
        ],
    )
    .await;
    let html = String::from_utf8(body).unwrap();
    assert!(
        html.contains("id=\"archive-unlock-layer\">double-encrypted.zip<"),
        "{html}"
    );
    assert!(!html.contains("inner.md"), "{html}");
    assert!(
        header_values(&headers, "set-cookie")
            .join("\n")
            .contains("Max-Age=0")
    );

    // The third encrypted layer (inner.7z) asks separately with the same cookie.
    let (_, headers, _) = post_form(
        &router,
        endpoint,
        &form_body("double-encrypted.zip/", "outer-pass"),
        true,
    )
    .await;
    let cookie = cookie_of(&headers);
    let (_, _, body) = get_with_headers(
        &router,
        "/double-encrypted.zip/",
        &[
            ("cookie", &cookie),
            ("sec-fetch-mode", "navigate"),
            ("sec-fetch-dest", "document"),
        ],
    )
    .await;
    assert!(String::from_utf8_lossy(&body).contains("inner.7z"));
    let wrong_7z = Request::builder()
        .method(Method::POST)
        .uri(endpoint)
        .header("content-type", "application/x-www-form-urlencoded")
        .header("accept", "application/json")
        .header("cookie", &cookie)
        .body(Body::from(form_body(
            "double-encrypted.zip/inner.7z/",
            "inner-pass",
        )))
        .unwrap();
    let (status, _, body) = send(router.clone(), wrong_7z).await;
    let body = String::from_utf8(body).unwrap();
    assert_eq!(
        status,
        StatusCode::UNAUTHORIZED,
        "another layer's password is rejected: {body}"
    );
    let value: serde_json::Value = serde_json::from_str(&body).unwrap();
    assert_eq!(value["layer"], "inner.7z", "{body}");
    assert_eq!(value["archive"], "double-encrypted.zip/inner.7z", "{body}");
    assert!(!body.contains("inner7z.md"), "{body}");
}

#[tokio::test]
async fn tls_makes_the_unlock_cookie_secure() {
    let root = fixture_root("ARC-05");
    let endpoint = "/_archive?__mirador=archive";

    let plain = app(state(&root));
    let (_, headers, _) = post_form(
        &plain,
        endpoint,
        &form_body("encrypted.zip/", "secret"),
        true,
    )
    .await;
    let set_cookie = header_values(&headers, "set-cookie").join("\n");
    assert!(set_cookie.contains("HttpOnly") && set_cookie.contains("SameSite=Lax"));
    assert!(!set_cookie.contains("Secure"), "{set_cookie}");

    let tls = app(state(&root).with_tls(true));
    let (_, headers, _) =
        post_form(&tls, endpoint, &form_body("encrypted.zip/", "secret"), true).await;
    let set_cookie = header_values(&headers, "set-cookie").join("\n");
    assert!(
        set_cookie.contains("; Secure"),
        "TLS cookie is Secure: {set_cookie}"
    );
    assert!(set_cookie.contains("HttpOnly") && set_cookie.contains("SameSite=Lax"));
    let cookie = cookie_of(&headers);
    assert!(is_hex_id(cookie.split_once('=').unwrap().1));
}
