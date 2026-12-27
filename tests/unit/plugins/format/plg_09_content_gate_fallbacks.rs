use super::*;

// ---------------------------------------------------------------------------
// PLG-09 内容保持门、保守兜底与失败恢复
//
// 内容门、保守排版、Prettier 选项候选与 Worker/客户端候选降级行为由 PLG-09
// 集成用真实 TypeScript 纯函数与浏览器场景覆盖；家族名单、纯函数导出与失败
// 弹窗 hook 由 `tests/check-source-contracts.mjs` 的 PLG-09 跨层契约固定。
// Rust 单元只校验浏览器场景依赖的夹具原文，确保变异样例不会退化为空操作。
// ---------------------------------------------------------------------------

#[test]
fn deterministic_fixture_mutations_are_recognized_as_content_changes() {
    // The browser scenario drives the same mutations through a fake system
    // formatter; verify the fixture files actually contain the intended
    // source patterns so the scenarios cannot silently become no-ops.
    let root =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/plugins/format/PLG-09/root");
    for (name, needle) in [
        ("mut/semi.js", "const x = 1\n"),
        ("mut/quote.js", "const s = \"hi\";\n"),
        ("mut/comma.js", "const a = [1, 2];\n"),
        ("mut/paren.js", "const y = a + b;\n"),
        ("mut/comment.js", "// hello world\nconst x = 1;\n"),
        ("mut/literal.js", "const n = 1.0;\n"),
        ("mut/reorder.js", "const a = 1;\nconst b = 2;\n"),
        (
            "fallback.js",
            "const items = [1, 2, 3];\nconsole.log(items);\n",
        ),
        ("fail.rs", "fn main() {\n    println!(\"fail\");\n}\n"),
        ("fail.sh", "echo fail\n"),
    ] {
        let text = std::fs::read_to_string(root.join(name)).unwrap();
        assert_eq!(text, needle, "{name}");
    }
}
