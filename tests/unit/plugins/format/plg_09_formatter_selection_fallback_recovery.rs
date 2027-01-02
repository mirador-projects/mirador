use super::*;

// ---------------------------------------------------------------------------
// PLG-09 格式化器选择、回退与失败恢复
//
// 22 家族契约、风格检测/选项候选/raw 片段、外部优先候选链与浏览器回退/失败
// 恢复行为由 PLG-09 集成（真实 TypeScript 纯函数 + 真实浏览器）覆盖；这里只
// 校验浏览器场景依赖的夹具原文，确保标准格式化样例、解析失败与假工具输入的
// 原文不会退化为空操作。
// ---------------------------------------------------------------------------

#[test]
fn deterministic_fixture_inputs_are_recognized() {
    // The browser scenario formats these exact files through the built-in
    // Prettier workers or a fake manifest formatter; pin the inputs so the
    // acceptance/fallback/failure assertions cannot silently become no-ops.
    // Standard formatting samples (Markdown markers, properties colon, CSS
    // missing semicolon, JS quotes and semicolons) must really contain the
    // rewrites the scenario expects, and the failure/recovery samples must
    // keep their invalid or tool-failing content.
    let root =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/plugins/format/PLG-09/root");
    for (name, needle) in [
        ("bad.json", "{ \"name\": \"x\", \n"),
        ("fail.css", ".a{color:red}\n"),
        ("fail.rs", "fn main() {\n    println!(\"fail\");\n}\n"),
        ("fail.sh", "echo fail\n"),
        (
            "fallback.js",
            "const items = [1, 2, 3];\nconsole.log(items);\n",
        ),
        ("recover.rs", "fn main() {\n    println!(\"recover\");\n}\n"),
        ("mut/semi.js", "const x = 1\n"),
        ("mut/quote.js", "const s = \"hi\";\n"),
        ("mut/comma.js", "const a = [1, 2];\n"),
        ("mut/paren.js", "const y = a + b;\n"),
        ("mut/comment.js", "// hello world\nconst x = 1;\n"),
        ("mut/literal.js", "const n = 1.0;\n"),
        ("mut/reorder.js", "const a = 1;\nconst b = 2;\n"),
        (
            "format/notes.md",
            "# Format Notes\n\nIntro with __bold__ and *emphasis*.\n\n* item one\n* item two\n\n~~~js\nfunction demo(){return 1}\n~~~\n\n| a | b |\n| - | - |\n| 1 | 2 |\n",
        ),
        (
            "format/app.env",
            "APP_NAME=mirador\nAPP_PORT: 8000\nAPP_DEBUG = false\n",
        ),
        ("format/styles.css", ".a{color:red;background:blue}\n"),
        ("format/quotes.js", "const a = 'one';\nconst b = \"two\";\n"),
        ("format/semi.js", "const x = 1\nconst y = 2;\n"),
    ] {
        let text = std::fs::read_to_string(root.join(name)).unwrap();
        assert_eq!(text, needle, "{name}");
    }
}
