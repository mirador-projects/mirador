use super::*;

// ---------------------------------------------------------------------------
// PLG-06 源码页格式化入口与临时格式化 UI
//
// 源码页的 data-format-* 属性、lite 分支、切换/缓存/锚点/查找/分块/弹窗行为
// 由 PLG-06 集成场景与 `tests/check-source-contracts.mjs` 的 PLG-06 跨层契约
// 覆盖；这里保留服务端候选链行为（系统、Prettier 与外部 manifest 候选并存，
// 无匹配 provider 时保持静默）。
// ---------------------------------------------------------------------------

#[test]
fn format_candidates_include_system_manifests_and_prettier() {
    let env = ControlEnv::new();
    let mut host = default_host(&env);
    host.providers.push(sys_provider(
        "system-biome",
        "format-system-biome",
        &["md", "json"],
        Path::new("/bin/true"),
        &[],
        &[],
        &[],
        5000,
        300,
    ));
    host.providers.push(sys_provider(
        "plugin-markdown",
        "plugin.md",
        &["md"],
        Path::new("/bin/true"),
        &[],
        &[],
        &[],
        5000,
        100,
    ));
    host.providers.push(sys_provider(
        "plugin-xhtml",
        "plugin.xhtml",
        &["xhtml"],
        Path::new("/bin/true"),
        &[],
        &[],
        &[],
        5000,
        100,
    ));
    host.providers.push(sys_provider(
        "system-rustfmt",
        "format-system-rustfmt",
        &["rs"],
        Path::new("/bin/true"),
        &["--emit", "stdout", "--edition", "2024"],
        &[&["--emit", "stdout", "--edition", "2021"]],
        &[],
        5000,
        300,
    ));
    assert_eq!(
        chain(&host, "notes.md"),
        vec!["system-biome", "plugin-markdown", "prettier-markdown"]
    );
    assert_eq!(
        host.format_provider(Path::new("notes.md"))
            .map(|p| p.id.as_str()),
        Some("system-biome")
    );
    // An external manifest precedes built-in Prettier even without a system
    // tool, and a file with no external provider keeps Prettier alone.
    assert_eq!(
        chain(&host, "page.xhtml"),
        vec!["plugin-xhtml", "prettier-html"]
    );
    assert_eq!(chain(&host, "Sample.java"), vec!["prettier-java"]);
    // A Rust source page (demo.rs) gets the system rustfmt provider only.
    assert_eq!(chain(&host, "demo.rs"), vec!["system-rustfmt"]);
    let demo = host
        .format_provider(Path::new("demo.rs"))
        .expect("demo.rs provider");
    assert_eq!((demo.id.as_str(), demo.priority), ("system-rustfmt", 300));
    // Providers without a match stay silent: plain text and shell files.
    assert!(host.format_provider(Path::new("plain.txt")).is_none());
    assert!(host.format_provider(Path::new("deploy.sh")).is_none());
}
