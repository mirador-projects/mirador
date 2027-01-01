//! MD-02: tables, strikethrough, tasks, footnotes, alerts, description lists,
//! emoji/sup/sub/highlight/insert/spoiler and math placeholders.

use mirador::test_support::render::render_markdown;

fn r(src: &str) -> String {
    render_markdown(src, "docs/a.md")
}

#[test]
fn table_alignment_structure_and_inline_content() {
    let out = r("| l | c | r | n |\n|:--|:-:|--:|---|\n| 1 | 2 | 3 | 4 |\n");
    assert!(
        out.starts_with("<div class=\"table-scroll\"><table>\n"),
        "{out}"
    );
    assert!(out.ends_with("</table></div>\n"), "{out}");
    assert!(
        out.contains("<thead>\n<tr>\n<th style=\"text-align:left\">l</th>"),
        "{out}"
    );
    assert!(
        out.contains("<th style=\"text-align:center\">c</th>"),
        "{out}"
    );
    assert!(
        out.contains("<th style=\"text-align:right\">r</th>"),
        "{out}"
    );
    assert!(out.contains("<th>n</th>"), "{out}");
    assert!(
        out.contains("<td style=\"text-align:left\">1</td>"),
        "{out}"
    );
    assert!(
        out.contains("<td style=\"text-align:right\">3</td>"),
        "{out}"
    );
    assert!(!out.contains("align=\""), "{out}");

    let out = r(
        "| 行内 | 图 | 链接 |\n|------|----|------|\n| `code` | ![图](img.png) | [链接](guide.md) |\n",
    );
    assert!(out.contains("<td><code>code</code></td>"), "{out}");
    assert!(
        out.contains("<td><a class=\"zoom\" href=\"/docs/img.png\"><img src=\"/docs/img.png\" alt=\"图\" /></a></td>"),
        "{out}"
    );
    assert!(
        out.contains("<td><a href=\"/docs/guide.md\">链接</a></td>"),
        "{out}"
    );

    // GFM pipe escaping: `\|` stays inside a cell; a bare pipe inside a code
    // span still splits cells because cell splitting happens before inline parsing.
    let out = r("| a | b |\n|---|---|\n| x \\| y | `a|b` |\n");
    assert!(out.contains("<td>x | y</td>"), "{out}");
    assert!(out.contains("<td>`a</td>"), "{out}");
    assert!(!out.contains("<code>a|b</code>"), "{out}");

    assert!(r("a | b\n--|--\n1 | 2\n").contains("<table>"));
    let empty = r("| a | b |\n|---|---|\n|  | x |\n");
    assert!(empty.contains("<td></td>\n<td>x</td>"), "{empty}");

    // A rule before a table stays a rule; markdown tables get the scroll wrapper.
    let after_rule = r("---\n\n| a |\n|---|\n| 1 |\n");
    assert!(after_rule.contains("<hr />"), "{after_rule}");
    assert!(
        after_rule.contains("<div class=\"table-scroll\"><table>"),
        "{after_rule}"
    );

    // Raw HTML tables are not rewritten by the renderer.
    let raw = r("<table id=\"raw\"><tr><td>裸表</td></tr></table>\n");
    assert!(
        raw.contains("<table id=\"raw\"><tr><td>裸表</td></tr></table>"),
        "{raw}"
    );
    assert!(!raw.contains("table-scroll"), "{raw}");
}

#[test]
fn strikethrough_nests_and_uses_s_not_del() {
    let out = r("~~外层 *斜体* **粗体**~~\n");
    assert_eq!(
        out,
        "<p><s>外层 <em>斜体</em> <strong>粗体</strong></s></p>\n"
    );
    assert!(!out.contains("<del>"));

    let out = r("~~a ~~b~~ c~~\n");
    assert!(out.contains("<s>a <s>b</s> c</s>"), "{out}");

    // Single tildes belong to subscript; double tildes win as strikethrough.
    assert_eq!(r("~单波浪~\n"), "<p><sub>单波浪</sub></p>\n");
    assert_eq!(r("~~双波浪~~\n"), "<p><s>双波浪</s></p>\n");

    // Raw HTML <del> and <s> pass through untouched.
    assert!(r("<del>d</del> <s>s</s>\n").contains("<del>d</del> <s>s</s>"));
}

#[test]
fn task_lists_are_readonly_and_support_nesting_and_ordered_lists() {
    let out = r("- [x] 完成\n- [ ] 待办\n  - [x] 子任务\n");
    assert_eq!(out.matches("contains-task-list").count(), 2, "{out}");
    assert_eq!(out.matches("task-list-item-checkbox").count(), 3, "{out}");
    assert_eq!(out.matches("disabled=\"\"").count(), 3, "{out}");
    assert_eq!(out.matches("checked=\"\"").count(), 2, "{out}");
    assert!(out.contains("class=\"task-list-item\""), "{out}");
    assert!(!out.contains("[x] 完成"), "{out}");
    assert!(!out.contains("[ ] 待办"), "{out}");

    let ordered = r("1. [x] 有序任务\n");
    assert!(
        ordered.contains("<ol class=\"contains-task-list\">"),
        "{ordered}"
    );
    assert!(ordered.contains("checked=\"\" disabled=\"\""), "{ordered}");
}

#[test]
fn footnotes_definitions_repeats_inline_and_backrefs() {
    let out = r("引用[^1] 与重复[^1] 与行内^[就地 *注释*]。\n\n[^1]: 脚注内容。\n");
    assert!(
        out.contains("<sup class=\"footnote-ref\"><a href=\"#fn-1\" id=\"fnref-1\" data-footnote-ref>1</a></sup>"),
        "{out}"
    );
    // A repeated reference gets a distinct id but points at the same definition.
    assert!(
        out.contains("<sup class=\"footnote-ref\"><a href=\"#fn-1\" id=\"fnref-1-2\" data-footnote-ref>1</a></sup>"),
        "{out}"
    );
    assert!(
        out.contains("<sup class=\"footnote-ref\"><a href=\"#fn-__inline_1\" id=\"fnref-__inline_1\" data-footnote-ref>2</a></sup>"),
        "{out}"
    );
    assert!(
        out.contains("<section class=\"footnotes\" data-footnotes>"),
        "{out}"
    );
    assert!(out.contains("<li id=\"fn-1\">"), "{out}");
    assert!(out.contains("<li id=\"fn-__inline_1\">"), "{out}");
    assert!(
        out.contains("脚注内容。 <a href=\"#fnref-1\" class=\"footnote-backref\""),
        "{out}"
    );
    assert!(
        out.contains("就地 <em>注释</em> <a href=\"#fnref-__inline_1\" class=\"footnote-backref\""),
        "{out}"
    );
    // The second back-reference for a repeated footnote carries the index suffix.
    assert!(
        out.contains("href=\"#fnref-1-2\" class=\"footnote-backref\""),
        "{out}"
    );

    // A reference inside a heading is preserved; the heading id ignores the marker.
    let heading = r("# h[^1]\n\n[^1]: note\n");
    assert!(
        heading.contains("<h1 id=\"h\">h<sup class=\"footnote-ref\">"),
        "{heading}"
    );
    assert!(heading.contains("id=\"fnref-1\""), "{heading}");
}

#[test]
fn alert_types_known_and_unknown() {
    for (kind, title) in [
        ("NOTE", "Note"),
        ("TIP", "Tip"),
        ("IMPORTANT", "Important"),
        ("WARNING", "Warning"),
        ("CAUTION", "Caution"),
    ] {
        let out = r(&format!("> [!{kind}]\n> body\n"));
        let class = kind.to_ascii_lowercase();
        assert!(
            out.contains(&format!(
                "<div class=\"markdown-alert markdown-alert-{class}\">"
            )),
            "{kind}: {out}"
        );
        assert!(
            out.contains(&format!("<p class=\"markdown-alert-title\">{title}</p>")),
            "{kind}: {out}"
        );
        assert!(out.contains("<p>body</p>"), "{kind}: {out}");
    }
    // Unknown alert types stay a plain blockquote with the marker as text.
    let unknown = r("> [!UNKNOWN]\n> 未知\n");
    assert_eq!(
        unknown,
        "<blockquote>\n<p>[!UNKNOWN]\n未知</p>\n</blockquote>\n"
    );
}

#[test]
fn description_lists_support_multiple_definitions() {
    let out = r("术语\n: 定义一\n\n: 定义二\n\n术语二\n: 定义三\n");
    assert_eq!(
        out,
        "<dl>\n<dt>术语</dt>\n<dd>定义一</dd>\n<dd>定义二</dd>\n<dt>术语二</dt>\n<dd>定义三</dd>\n</dl>\n"
    );
}

#[test]
fn emoji_shortcodes_known_and_unknown() {
    assert_eq!(
        r(":smile: :thumbsup: :heart: :+1: :wave: :unknown_xyz:\n"),
        "<p>😄 👍 ❤️ 👍 👋 :unknown_xyz:</p>\n"
    );
    // Shortcodes inside code spans/fences stay literal.
    assert!(r("`:smile:`\n").contains("<code>:smile:</code>"));
    assert!(r("```\n:smile:\n```\n").contains(":smile:"));
}

#[test]
fn superscript_subscript_and_conflicts() {
    assert_eq!(
        r("x^2^ H~2~O a^b c~d~\n"),
        "<p>x<sup>2</sup> H<sub>2</sub>O a^b c<sub>d</sub></p>\n"
    );
    assert_eq!(
        r("x^2^3^ 与 y~a~b~\n"),
        "<p>x<sup>2</sup>3^ 与 y<sub>a</sub>b~</p>\n"
    );
    assert_eq!(r("~a~\n"), "<p><sub>a</sub></p>\n");
    assert_eq!(r("~~a~~\n"), "<p><s>a</s></p>\n");
    assert!(r("x^a *b*^\n").contains("x<sup>a <em>b</em></sup>"));
    assert!(r("H~a *b*~\n").contains("H<sub>a <em>b</em></sub>"));
    // Code spans are exempt.
    assert!(r("`x^2^`\n").contains("<code>x^2^</code>"));
    assert!(r("`H~2~O`\n").contains("<code>H~2~O</code>"));
}

#[test]
fn highlight_insert_and_spoiler() {
    assert_eq!(
        r("==高亮== ++插入++ ||剧透|| =单= +单+ |单|\n"),
        "<p><mark>高亮</mark> <ins>插入</ins> <span class=\"spoiler\">剧透</span> =单= +单+ |单|</p>\n"
    );
    assert_eq!(r("==a *b*==\n"), "<p><mark>a <em>b</em></mark></p>\n");
    assert_eq!(
        r("++a **b**++\n"),
        "<p><ins>a <strong>b</strong></ins></p>\n"
    );
    assert_eq!(
        r("||a `b` c||\n"),
        "<p><span class=\"spoiler\">a <code>b</code> c</span></p>\n"
    );
    // Code spans are exempt from all three inline extensions.
    assert!(r("`||a||`\n").contains("<code>||a||</code>"));
    assert!(r("`==a==`\n").contains("<code>==a==</code>"));
    assert!(r("`++a++`\n").contains("<code>++a++</code>"));
}

#[test]
fn math_placeholders_only() {
    assert_eq!(
        r("行内 $E=mc^2$ 与 $$a+b$$ 与 \\(c+d\\)。\n"),
        "<p>行内 <span data-math-style=\"inline\">E=mc^2</span> 与 <span data-math-style=\"display\">a+b</span> 与 <span data-math-style=\"inline\">c+d</span>。</p>\n"
    );
    assert_eq!(
        r("$$\na^2+b^2=c^2\n$$\n"),
        "<p><span data-math-style=\"display\">\na^2+b^2=c^2\n</span></p>\n"
    );
    // No MathJax/KaTeX markup or scripts are emitted; only placeholder spans.
    let out = r("$x$ $$y$$\n");
    assert!(!out.contains("<script"), "{out}");
    assert!(!out.contains("katex"), "{out}");
    assert_eq!(out.matches("data-math-style").count(), 2, "{out}");
}

#[test]
fn extensions_do_not_apply_inside_code() {
    let inline = r("`**粗** ~~删~~ ==高亮== :smile: $x$ ||剧透|| ^上^`\n");
    assert!(
        inline.contains("<code>**粗** ~~删~~ ==高亮== :smile: $x$ ||剧透|| ^上^</code>"),
        "{inline}"
    );
    let fenced = r(
        "```markdown\n| a | b |\n|---|---|\n| 1 | 2 |\n\n- [x] 任务\n~~删除~~ ==高亮== :smile: $x$ ||剧透|| ^上^\n```\n",
    );
    assert!(
        fenced.contains("<code class=\"language-markdown\">"),
        "{fenced}"
    );
    assert!(!fenced.contains("<table"), "{fenced}");
    assert!(!fenced.contains("task-list-item"), "{fenced}");
    assert!(!fenced.contains("<s>"), "{fenced}");
    assert!(!fenced.contains("<mark>"), "{fenced}");
    assert!(!fenced.contains("<ins>"), "{fenced}");
    assert!(!fenced.contains("spoiler"), "{fenced}");
    assert!(!fenced.contains("data-math-style"), "{fenced}");
    assert!(!fenced.contains("<sup>"), "{fenced}");
    assert!(
        fenced.contains("~~删除~~ ==高亮== :smile: $x$ ||剧透|| ^上^"),
        "{fenced}"
    );

    let indented = r("    ~~删除~~ ==高亮== :smile: $x$\n");
    assert!(!indented.contains("<s>"), "{indented}");
    assert!(!indented.contains("<mark>"), "{indented}");
    assert!(!indented.contains("data-math-style"), "{indented}");
    assert!(
        indented.contains("~~删除~~ ==高亮== :smile: $x$"),
        "{indented}"
    );
}

#[test]
fn extensions_work_next_to_cjk_punctuation() {
    assert_eq!(
        r("中文，**强调**；`代码`。==高亮==、++插入++！||剧透||？\n"),
        "<p>中文，<strong>强调</strong>；<code>代码</code>。<mark>高亮</mark>、<ins>插入</ins>！<span class=\"spoiler\">剧透</span>？</p>\n"
    );
}
