use super::*;

// ---------------------------------------------------------------------------
// PLG-09 内容保持门、保守兜底与失败恢复
// ---------------------------------------------------------------------------

#[test]
fn content_gate_scans_families_and_compares_canonical_tokens() {
    let content = source_text("web/src/format/content.ts");
    for needle in [
        "export function contentFamily",
        "export function rawSpans",
        "export function canonicalContent",
        "export function preservesContent",
        "export interface RawSpan",
        "'comment' | 'literal'",
        "return canonicalContent(left, parser) === canonicalContent(right, parser);",
        "if (source === candidate) return true;",
        "'\\u0000R' + raw.length + ':' + raw",
        "case 'clike':",
        "case 'java':",
        "case 'json5':",
        "case 'jsonc':",
        "case 'css':",
        "case 'html':",
        "case 'xml':",
        "case 'yaml':",
        "case 'properties':",
        "case 'ini':",
        "case 'markdown':",
        "case 'graphql':",
        "case 'shell':",
        "readCStyleRaw",
        "readCssRaw",
        "readMarkupRaw",
        "readYamlRaw",
        "readMarkdownRaw",
        "readPropertyRaw",
        "yamlBlockScalarSpans",
        "fencedBlockEnd",
        "RAW_TEXT_ELEMENTS",
        "detectJsStyle",
        "export function detectsJsStyle",
    ] {
        if needle == "export function detectsJsStyle" {
            assert!(
                content.contains("export function detectJsStyle"),
                "missing detectJsStyle"
            );
            continue;
        }
        assert!(content.contains(needle), "content.ts missing {needle:?}");
    }
    // The YAML block scalar / fenced code / HTML raw-text handling is
    // literal-bearing, not plain whitespace.
    assert!(content.contains("kind: 'literal'"));
    assert!(content.contains("export interface JsStyle"));
}

#[test]
fn conservative_layout_only_changes_whitespace_and_falls_back_to_source() {
    let conservative = source_text("web/src/format/conservative.ts");
    for needle in [
        "export function conservativeFormat",
        "if (result === code) return code;",
        "return preservesContent(code, result, parser) ? result : code;",
        "function reflowCode",
        "function reflowCss",
        "function reflowMarkup",
        "function reflowYaml",
        "function reflowKeyValue",
        "function reflowMarkdown",
        "case 'clike':",
        "case 'java':",
        "case 'json':",
        "case 'html':",
        "case 'xml':",
        "case 'yaml':",
        "case 'properties':",
        "case 'ini':",
        "case 'markdown':",
        "case 'shell':",
        "全部沿用原文，绝不补分号、改引号或折注释",
        "结果返回前仍会过一遍",
    ] {
        assert!(
            conservative.contains(needle),
            "conservative.ts missing {needle:?}"
        );
    }
    // Shell/default families deliberately return the source unchanged.
    let tail = conservative
        .split("case 'shell':")
        .nth(1)
        .expect("shell case");
    assert!(tail.contains("default:") && tail.contains("result = code;"));
}

#[test]
fn prettier_style_options_keep_original_style_first() {
    let options = source_text("web/src/format/prettier-options.ts");
    for needle in [
        "export function prettierOptionCandidates",
        "export function singleQuotePreferred",
        "const WIDE_PRINT_WIDTH = 1_000_000;",
        "printWidth: 100,",
        "tabWidth: 2,",
        "endOfLine: 'lf',",
        "embeddedLanguageFormatting: 'off',",
        "semi: style.semi,",
        "singleQuote: style.singleQuote,",
        "jsxSingleQuote: style.jsxSingleQuote,",
        "trailingComma: style.trailingComma,",
        "arrowParens: style.arrowParens,",
        "quoteProps: 'preserve',",
        "semi: !style.semi",
        "singleQuote: !style.singleQuote, jsxSingleQuote: !style.jsxSingleQuote",
        "trailingComma: style.trailingComma === 'none' ? 'es5' : 'none'",
        "case 'json':",
        "case 'java':",
        "case 'css':",
        "case 'html':",
        "embeddedLanguageFormatting: 'auto'",
        "xmlWhitespaceSensitivity: 'ignore'",
        "xmlWhitespaceSensitivity: 'strict'",
        "printWidth: WIDE_PRINT_WIDTH",
    ] {
        assert!(
            options.contains(needle),
            "prettier-options.ts missing {needle:?}"
        );
    }
}

#[test]
fn workers_and_source_island_apply_the_gate_and_degrade_through_candidates() {
    for (name, worker) in [
        (
            "worker-core.ts",
            source_text("web/src/format/worker-core.ts"),
        ),
        (
            "worker-java.ts",
            source_text("web/src/format/worker-java.ts"),
        ),
    ] {
        for needle in [
            "preservesContent(code, candidate, parser)",
            "conservativeFormat(code, parser)",
            "prettierOptionCandidates(code, parser)",
            "formatted = true",
            "if (!formatted) throw new Error('prettier could not format this source');",
            "runFormatWorker",
        ] {
            assert!(worker.contains(needle), "{name} missing {needle:?}");
        }
    }
    let source = source_text("web/src/islands/source.ts");
    for needle in [
        "for (const candidate of this.candidates)",
        "firstFailure ??= result.failure",
        "if (preservesContent(text, result.text, candidate.language))",
        "contentRejected = candidate",
        "if (contentRejected != null)",
        "conservativeFormat(text, contentRejected.language)",
        "const canConservative = conservative !== text;",
        "canConservative",
        "data-format-failure=\"conservative\"",
        "data-format-failure=\"keep\"",
        "dialog.querySelector(\"#format-failure-desc\")!.textContent = failure.message;",
        "firstFailure ??",
        "this.formatted = result.text",
        "if (this.formatted != null)",
    ] {
        assert!(source.contains(needle), "source.ts missing {needle:?}");
    }
    // A failed candidate is never shown: the only paths into `show` are
    // an accepted candidate, the conservative result, or a cached result.
    assert!(source.contains("preservesContent(text, result.text, candidate.language)"));
    assert!(!source.contains("this.show(result.text);\n          }\n          this.formatted"));
    // Failure dialog copy stays product language, not raw stderr.
    for needle in [
        "格式化未完成",
        "format-failure-title",
        "data-format-failure=\"keep\"",
        "data-format-failure=\"conservative\"",
    ] {
        assert!(source.contains(needle), "source.ts missing {needle:?}");
    }
}

#[test]
fn failure_dialog_focus_and_retry_contract() {
    let source = source_text("web/src/islands/source.ts");
    let dialog = source
        .split("private showFailure(failure: FormatFailureInfo): void {")
        .nth(1)
        .expect("showFailure");
    assert!(dialog.contains("dialog.className = \"format-failure-dialog\";"));
    assert!(dialog.contains("dialog.id = \"format-failure-dialog\";"));
    assert!(dialog.contains("dialog.showModal()"));
    assert!(dialog.contains("canConservative"));
    assert!(dialog.contains("[data-format-failure=\"conservative\"]"));
    assert!(dialog.contains("[data-format-failure=\"keep\"]"));
    assert!(dialog.contains("if (this.button.isConnected) this.button.focus();"));
    assert!(dialog.contains("dialog.querySelector('[data-format-failure=\"keep\"]')?.addEventListener(\"click\", () => {"));
    assert!(dialog.contains("dialog.close();"));
    // Retry: the controller keeps no cached result after a failure, so the
    // next click runs the candidate chain again from scratch.
    assert!(source.contains("this.formatted = result.text;"));
    assert!(!source.contains("this.formatted = null;\n          this.showFailure"));
}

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
