// ---------------------------------------------------------------------------
// PLG-03 系统工具探测、外部 manifest 与插件目录
// ---------------------------------------------------------------------------

use super::*;

#[test]
fn system_tool_allowlist_commands_and_order() {
    assert_eq!(
        PluginHost::formatter_tool_commands(),
        vec![
            ("biome", "Web/JSON/文档/配置 · Biome"),
            ("rustfmt", "Rust · rustfmt"),
            ("gofmt", "Go · gofmt"),
            ("ruff", "Python · Ruff"),
            ("clang-format", "C/C++/Java/C#/Proto · clang-format"),
            ("shfmt", "Shell · shfmt"),
            ("fish_indent", "Fish · fish_indent"),
            ("stylua", "Lua · StyLua"),
            ("tombi", "TOML · Tombi"),
        ]
    );
    for command in [
        "biome",
        "rustfmt",
        "gofmt",
        "ruff",
        "clang-format",
        "shfmt",
        "fish_indent",
        "stylua",
        "tombi",
    ] {
        assert!(is_supported_system_tool(command), "{command}");
    }
    for rejected in [
        "biome-json",
        "black",
        "taplo",
        "ktfmt",
        "google-java-format",
        "RUSTFMT",
        "shfmt ",
        "",
    ] {
        assert!(!is_supported_system_tool(rejected), "{rejected:?}");
    }
}

#[cfg(unix)]
fn install_all_system_tools(env: &ControlEnv) {
    for command in [
        "biome",
        "rustfmt",
        "gofmt",
        "ruff",
        "clang-format",
        "shfmt",
        "fish_indent",
        "stylua",
        "tombi",
    ] {
        write_script(&env.bin, command, &script("/bin/cat"));
    }
}

#[cfg(unix)]
#[test]
fn probed_system_tools_publish_records_in_command_order() {
    let env = ControlEnv::new();
    install_all_system_tools(&env);
    let host = PluginHost::load_with_env(&env.host_env(), &BTreeMap::new());
    assert!(host.missing_system_tools.is_empty());
    let system_records: Vec<&str> = host
        .records
        .iter()
        .filter(|record| record.descriptor.id.starts_with("format-system-"))
        .map(|record| record.descriptor.id.as_str())
        .collect();
    assert_eq!(
        system_records,
        vec![
            "format-system-biome",
            "format-system-rustfmt",
            "format-system-gofmt",
            "format-system-ruff",
            "format-system-clang-format",
            "format-system-shfmt",
            "format-system-fish_indent",
            "format-system-stylua",
            "format-system-tombi",
        ]
    );
    for record in &host.records {
        if record.descriptor.id.starts_with("format-system-") {
            assert_eq!(
                record.status,
                PluginStatus::Active,
                "{}",
                record.descriptor.id
            );
            assert!(record.effective_path.is_some(), "{}", record.descriptor.id);
        }
    }
}

#[cfg(unix)]
#[test]
fn system_provider_specs_publish_extensions_labels_priority_and_candidates() {
    let env = ControlEnv::new();
    install_all_system_tools(&env);
    let host = PluginHost::load_with_env(&env.host_env(), &BTreeMap::new());
    let system_providers: Vec<&str> = host
        .providers
        .iter()
        .filter(|provider| provider.plugin_id.starts_with("format-system-"))
        .map(|provider| provider.id.as_str())
        .collect();
    assert_eq!(
        system_providers,
        vec![
            "system-biome",
            "system-biome-json",
            "system-rustfmt",
            "system-gofmt",
            "system-ruff",
            "system-clang-format",
            "system-shfmt",
            "system-fish_indent",
            "system-stylua",
            "system-tombi",
        ]
    );
    let biome = host.provider_by_id("system-biome").unwrap();
    assert_eq!(
        biome.extensions,
        vec![
            "js", "mjs", "cjs", "jsx", "ts", "tsx", "css", "scss", "md", "markdown", "yaml", "yml",
            "graphql", "gql"
        ]
    );
    assert_eq!(biome.plugin_id, "format-system-biome");
    assert_eq!(biome.label, "Web/JSON/文档/配置 · Biome");
    assert_eq!(biome.priority, 300);
    let biome_json = host.provider_by_id("system-biome-json").unwrap();
    assert_eq!(biome_json.extensions, vec!["json", "jsonc"]);
    assert_eq!(biome_json.label, "JSON · Biome");
    let rustfmt = host.provider_by_id("system-rustfmt").unwrap();
    assert_eq!(rustfmt.extensions, vec!["rs"]);
    let clang = host.provider_by_id("system-clang-format").unwrap();
    assert_eq!(
        clang.extensions,
        vec![
            "c", "h", "cc", "cpp", "cxx", "hpp", "hh", "java", "cs", "proto"
        ]
    );
    for (id, extensions) in [
        ("system-gofmt", vec!["go"]),
        ("system-ruff", vec!["py"]),
        ("system-shfmt", vec!["sh", "bash"]),
        ("system-fish_indent", vec!["fish"]),
        ("system-stylua", vec!["lua"]),
        ("system-tombi", vec!["toml"]),
    ] {
        let p = host.provider_by_id(id).unwrap();
        assert_eq!(p.extensions, extensions, "{id}");
    }
    assert!(host.format_provider(Path::new("deploy.sh")).is_some());
    assert!(host.format_provider(Path::new("sample.go")).is_some());
    assert_eq!(host.providers.len(), 19 + 10);
}

#[cfg(unix)]
#[test]
fn system_provider_specs_pin_arguments_tool_env_and_fallback() {
    let env = ControlEnv::new();
    install_all_system_tools(&env);
    let host = PluginHost::load_with_env(&env.host_env(), &BTreeMap::new());
    let biome = host.provider_by_id("system-biome").unwrap();
    match &biome.engine {
        FormatEngine::System {
            args,
            fallback_args,
            env,
            timeout_ms,
            ..
        } => {
            assert!(args.contains(&"--stdin-file-path".to_string()));
            assert!(args.contains(&"{filename}".to_string()));
            assert!(args.contains(&"--indent-width=2".to_string()));
            assert!(fallback_args.is_empty());
            assert!(env.is_empty());
            assert_eq!(*timeout_ms, None, "system tools use the scaled budget");
        }
        other => panic!("unexpected engine {other:?}"),
    }
    let biome_json = host.provider_by_id("system-biome-json").unwrap();
    match &biome_json.engine {
        FormatEngine::System { args, .. } => {
            assert!(args.contains(&"--expand=always".to_string()));
            assert_eq!(args.last().map(String::as_str), Some("{filename}"));
        }
        other => panic!("unexpected engine {other:?}"),
    }
    let rustfmt = host.provider_by_id("system-rustfmt").unwrap();
    match &rustfmt.engine {
        FormatEngine::System {
            args,
            fallback_args,
            env,
            ..
        } => {
            assert_eq!(
                args,
                &vec![
                    "--emit".to_string(),
                    "stdout".to_string(),
                    "--edition".to_string(),
                    "2024".to_string()
                ]
            );
            assert_eq!(
                fallback_args,
                &vec![vec![
                    "--emit".to_string(),
                    "stdout".to_string(),
                    "--edition".to_string(),
                    "2021".to_string()
                ]]
            );
            assert!(env.is_empty());
        }
        other => panic!("unexpected engine {other:?}"),
    }
    let clang = host.provider_by_id("system-clang-format").unwrap();
    match &clang.engine {
        FormatEngine::System { args, .. } => {
            assert!(args.contains(&"--style=LLVM".to_string()));
            assert!(args.contains(&"--assume-filename={filename}".to_string()));
        }
        other => panic!("unexpected engine {other:?}"),
    }
    match &host.provider_by_id("system-tombi").unwrap().engine {
        FormatEngine::System { args, env, .. } => {
            assert_eq!(args, &vec!["format".to_string(), "-".to_string()]);
            assert_eq!(
                env,
                &vec![("TOMBI_OFFLINE".to_string(), "true".to_string())]
            );
        }
        other => panic!("unexpected engine {other:?}"),
    }
    match &host.provider_by_id("system-ruff").unwrap().engine {
        FormatEngine::System { args, .. } => {
            assert_eq!(
                args,
                &vec![
                    "format".to_string(),
                    "--stdin-filename".to_string(),
                    "{filename}".to_string(),
                    "-".to_string()
                ]
            );
        }
        other => panic!("unexpected engine {other:?}"),
    }
}

#[cfg(unix)]
#[test]
fn configured_paths_outrank_path_and_invalid_paths_fall_back() {
    let env = ControlEnv::new();
    let path_biome = write_script(&env.bin, "biome", &script("printf 'PATH'; /bin/cat"));
    let custom_dir = env.config.join("custom");
    std::fs::create_dir_all(&custom_dir).unwrap();
    let custom_biome = write_script(&custom_dir, "biome", &script("printf 'CUSTOM'; /bin/cat"));
    let non_exec = env.config.join("custom").join("not-executable");
    std::fs::write(&non_exec, "#!/bin/sh\nprintf 'NO'\n").unwrap();
    write_plain(
        &env.config.join("plugins.toml"),
        &format!(
            "[formatter_paths]\nbiome = \"{}\"\nrustfmt = \"relative/rustfmt\"\ngofmt = \"{}\"\nunknown-tool = \"/bin/true\"\n",
            custom_biome.display(),
            non_exec.display()
        ),
    );
    let host = PluginHost::load_with_env(&env.host_env(), &BTreeMap::new());
    let biome_record = record(&host, "format-system-biome");
    assert_eq!(biome_record.status, PluginStatus::Active);
    assert_eq!(biome_record.effective_path, Some(custom_biome.clone()));
    assert!(
        host.diagnostics
            .iter()
            .any(|line| line.contains("未知的格式化器路径配置: unknown-tool")),
        "{:?}",
        host.diagnostics
    );
    // Relative configured path and non-executable absolute path both fall
    // back to PATH probing.
    assert_eq!(
        record(&host, "format-system-rustfmt").status,
        PluginStatus::Unavailable
    );
    let gofmt = record(&host, "format-system-gofmt");
    assert_eq!(gofmt.effective_path, None);
    assert_eq!(gofmt.status, PluginStatus::Unavailable);
    assert_eq!(
        host.provider_by_id("system-biome")
            .unwrap()
            .engine_program(),
        Some(custom_biome.clone())
    );

    // No PATH tool, and the configured absolute file is not executable:
    // stays unavailable and is listed as missing.
    std::fs::remove_file(env.bin.join("biome")).unwrap();
    write_plain(
        &env.config.join("plugins.toml"),
        &format!("[formatter_paths]\nbiome = \"{}\"\n", non_exec.display()),
    );
    let host = PluginHost::load_with_env(&env.host_env(), &BTreeMap::new());
    let biome_record = record(&host, "format-system-biome");
    assert_eq!(biome_record.status, PluginStatus::Unavailable);
    assert!(host.missing_system_tools.contains(&"biome".to_string()));
    let _ = path_biome;
}

#[cfg(unix)]
#[test]
fn configured_absolute_path_wins_even_when_path_has_the_tool() {
    let env = ControlEnv::new();
    let path_biome = write_script(&env.bin, "biome", &script("printf 'PATH'; /bin/cat"));
    let custom_biome = write_script(
        &env.config.join("tools"),
        "biome-custom",
        &script("printf 'CUSTOM'; /bin/cat"),
    );
    write_plain(
        &env.config.join("plugins.toml"),
        &format!(
            "[formatter_paths]\nbiome = \"{}\"\n",
            custom_biome.display()
        ),
    );
    let host = PluginHost::load_with_env(&env.host_env(), &BTreeMap::new());
    assert_eq!(
        record(&host, "format-system-biome").effective_path,
        Some(custom_biome)
    );
    assert_ne!(
        record(&host, "format-system-biome").effective_path,
        Some(path_biome)
    );
}

#[cfg(unix)]
#[test]
fn manifest_diagnostics_report_broken_entries_and_skip_them() {
    let env = ControlEnv::new();
    let plugins = env.plugins_dir();
    for tool in ["alpha", "zeta"] {
        write_script(&plugins.join("bin"), tool, &script("printf 'ok'\n/bin/cat"));
    }
    write_plain(
        &plugins.join("d.toml"),
        "api_version = 2\nid = \"future\"\nextensions = [\"future\"]\ncommand = \"bin/alpha\"\n",
    );
    write_plain(
        &plugins.join("e.toml"),
        "id = \"bad id!\"\nextensions = [\"bad\"]\ncommand = \"bin/alpha\"\n",
    );
    write_plain(
        &plugins.join("f.toml"),
        "id = \"noext\"\nextensions = []\ncommand = \"bin/alpha\"\n",
    );
    write_plain(&plugins.join("g.toml"), "not = [valid");
    write_plain(
        &plugins.join("h.toml"),
        "id = \"\"\nextensions = [\"empty\"]\ncommand = \"bin/alpha\"\n",
    );
    write_plain(
        &plugins.join("ignore.txt"),
        "id = \"ignored\"\nextensions = [\"x\"]\ncommand = \"x\"\n",
    );
    let host = PluginHost::load_with_env(&env.host_env(), &BTreeMap::new());

    let manifest_ids: Vec<&str> = host
        .records
        .iter()
        .filter(|record| record.descriptor.id.starts_with("plugin."))
        .map(|record| record.descriptor.id.as_str())
        .collect();
    assert!(manifest_ids.is_empty(), "{manifest_ids:?}");
    let diagnostics = host.diagnostics.join("\n");
    assert!(
        diagnostics.contains("插件 future 的 api_version=2 不受支持（当前 1）"),
        "{diagnostics}"
    );
    assert!(diagnostics.contains("的 id 非法"), "{diagnostics}");
    assert!(
        diagnostics.contains("插件 noext 未声明 extensions 或 file_names"),
        "{diagnostics}"
    );
    assert!(diagnostics.contains("解析失败"), "{diagnostics}");
    assert!(diagnostics.contains("h.toml"), "{diagnostics}");
    assert!(!diagnostics.contains("ignored"), "{diagnostics}");
}

#[cfg(unix)]
#[test]
fn manifest_entries_normalize_extensions_file_names_and_timeouts() {
    let env = ControlEnv::new();
    let plugins = env.plugins_dir();
    for tool in ["alpha", "zeta"] {
        write_script(&plugins.join("bin"), tool, &script("printf 'ok'\n/bin/cat"));
    }
    write_plain(
        &plugins.join("B.toml"),
        "id = \"zeta\"\nname = \"Zeta\"\nextensions = [\"Zed\", \".Weird\", \"  spaced  \", \"\"]\nfile_names = [\"Makefile\", \"  \", \"Nakefile\"]\ncommand = \"bin/zeta\"\ntimeout_ms = 10\n",
    );
    write_plain(
        &plugins.join("a.TOML"),
        "id = \"alpha\"\nextensions = [\"alpha\"]\ncommand = \"bin/alpha\"\ntimeout_ms = 999999\n",
    );
    let host = PluginHost::load_with_env(&env.host_env(), &BTreeMap::new());

    let manifest_ids: Vec<&str> = host
        .records
        .iter()
        .filter(|record| record.descriptor.id.starts_with("plugin."))
        .map(|record| record.descriptor.id.as_str())
        .collect();
    assert_eq!(manifest_ids, vec!["plugin.zeta", "plugin.alpha"]);
    let zeta = record(&host, "plugin.zeta");
    assert_eq!(zeta.status, PluginStatus::Active);
    assert_eq!(zeta.descriptor.name, "Zeta");
    assert_eq!(zeta.descriptor.description, "外部格式化插件");
    assert_eq!(zeta.descriptor.kind, PluginKind::External);
    assert_eq!(zeta.provider_ids, vec!["plugin-zeta".to_string()]);
    let zeta_provider = host.provider_by_id("plugin-zeta").unwrap();
    assert_eq!(zeta_provider.extensions, vec!["zed", "weird", "spaced"]);
    assert_eq!(zeta_provider.file_names, vec!["Makefile", "Nakefile"]);
    assert_eq!(zeta_provider.priority, 100);
    match &zeta_provider.engine {
        FormatEngine::System {
            timeout_ms,
            args,
            fallback_args,
            env,
            ..
        } => {
            assert_eq!(*timeout_ms, Some(100), "timeout_ms is clamped up to 100");
            assert!(args.is_empty());
            assert!(fallback_args.is_empty());
            assert!(env.is_empty());
        }
        other => panic!("unexpected engine {other:?}"),
    }
    let alpha = record(&host, "plugin.alpha");
    assert_eq!(alpha.descriptor.name, "alpha");
    assert_eq!(alpha.status, PluginStatus::Active);
    let alpha_provider = host.provider_by_id("plugin-alpha").unwrap();
    match &alpha_provider.engine {
        FormatEngine::System { timeout_ms, .. } => {
            assert_eq!(
                *timeout_ms,
                Some(60_000),
                "timeout_ms is clamped down to 60000"
            );
        }
        other => panic!("unexpected engine {other:?}"),
    }

    // Provider matching normalizes the extension/file name and is case-insensitive.
    assert!(zeta_provider.matches(Path::new("x.ZED")));
    assert!(zeta_provider.matches(Path::new("x.weird")));
    assert!(zeta_provider.matches(Path::new("Makefile")));
    assert!(zeta_provider.matches(Path::new("makefile")));
    assert!(!zeta_provider.matches(Path::new("x.txt")));
    assert!(!zeta_provider.matches(Path::new("Nakefile2")));
}

#[cfg(unix)]
#[test]
fn manifest_duplicate_ids_keep_the_first_manifest_in_path_order() {
    let env = ControlEnv::new();
    let plugins = env.plugins_dir();
    write_script(
        &plugins.join("bin"),
        "alpha",
        &script("printf 'ok'\n/bin/cat"),
    );
    write_plain(
        &plugins.join("a.TOML"),
        "id = \"alpha\"\nextensions = [\"alpha\"]\ncommand = \"bin/alpha\"\ntimeout_ms = 999999\n",
    );
    write_manifest(&plugins.join("c.toml"), "alpha", &["dup"], "bin/alpha");
    let host = PluginHost::load_with_env(&env.host_env(), &BTreeMap::new());

    let manifest_ids: Vec<&str> = host
        .records
        .iter()
        .filter(|record| record.descriptor.id.starts_with("plugin."))
        .map(|record| record.descriptor.id.as_str())
        .collect();
    assert_eq!(manifest_ids, vec!["plugin.alpha"]);
    let alpha_provider = host.provider_by_id("plugin-alpha").unwrap();
    assert_eq!(
        alpha_provider.extensions,
        vec!["alpha"],
        "the first manifest in path order wins"
    );
    let diagnostics = host.diagnostics.join("\n");
    assert!(
        diagnostics.contains("插件 id 重复，已忽略 alpha"),
        "{diagnostics}"
    );
}

#[cfg(unix)]
#[test]
fn manifest_command_resolution_prefers_manifest_dir_then_path() {
    let env = ControlEnv::new();
    let plugins = env.plugins_dir();
    let local = write_script(&plugins, "localtool", &script("printf 'LOCAL'\n/bin/cat"));
    write_script(&env.bin, "localtool", &script("printf 'PATH'\n/bin/cat"));
    let rel = write_script(
        &plugins.join("bin"),
        "reltool",
        &script("printf 'REL'\n/bin/cat"),
    );
    write_manifest(
        &plugins.join("local.toml"),
        "local",
        &["local"],
        "localtool",
    );
    write_manifest(&plugins.join("rel.toml"), "rel", &["rel"], "bin/reltool");
    let missing = plugins.join("missing.toml");
    write_manifest(&missing, "miss", &["miss"], "bin/not-there");
    let abs = write_script(
        &env.config.join("outside"),
        "absolute-tool",
        &script("printf 'ABS'\n/bin/cat"),
    );
    write_plain(
        &plugins.join("abs.toml"),
        &format!(
            "id = \"abs\"\nextensions = [\"abs\"]\ncommand = \"{}\"\n",
            abs.display()
        ),
    );
    let host = PluginHost::load_with_env(&env.host_env(), &BTreeMap::new());
    let local_provider = host.provider_by_id("plugin-local").unwrap();
    assert_eq!(local_provider.engine_program(), Some(local));
    let rel_provider = host.provider_by_id("plugin-rel").unwrap();
    assert_eq!(rel_provider.engine_program(), Some(rel));
    let abs_provider = host.provider_by_id("plugin-abs").unwrap();
    assert_eq!(abs_provider.engine_program(), Some(abs));
    let miss = record(&host, "plugin.miss");
    assert_eq!(miss.status, PluginStatus::Unavailable);
    assert_eq!(
        miss.reason.as_deref(),
        Some("找不到插件命令: bin/not-there")
    );
}

#[cfg(unix)]
#[tokio::test]
async fn manifest_execution_runs_resolved_command_with_manifest_args() {
    let env = ControlEnv::new();
    let plugins = env.plugins_dir();
    let tool = write_script(
        &plugins.join("bin"),
        "inspect",
        &script(
            "printf 'ARGS:'\nfor a in \"$@\"; do printf ' [%s]' \"$a\"; done\nprintf '\\nBODY:\\n'\n/bin/cat",
        ),
    );
    write_plain(
        &plugins.join("inspect.toml"),
        "id = \"inspect\"\nextensions = [\"inspect\"]\ncommand = \"bin/inspect\"\nargs = [\"--manifest\", \"only\"]\n",
    );
    let host = PluginHost::load_with_env(&env.host_env(), &BTreeMap::new());
    let provider = host.provider_by_id("plugin-inspect").unwrap().clone();
    let output = execute_format_provider(&host, &provider, "body\n", "nested/demo.inspect")
        .await
        .unwrap();
    assert!(output.contains("ARGS: [--manifest] [only]\n"), "{output}");
    assert!(output.ends_with("BODY:\nbody\n"), "{output}");
    assert_eq!(tool, plugins.join("bin").join("inspect"));
}

#[cfg(unix)]
#[tokio::test]
async fn tombi_env_and_rustfmt_edition_fallback_are_applied() {
    let env = ControlEnv::new();
    write_script(&env.bin, "tombi", &script("printf '%s' \"$TOMBI_OFFLINE\""));
    write_script(
        &env.bin,
        "rustfmt",
        &script(
            "for arg in \"$@\"; do\n  if [ \"$arg\" = \"2024\" ]; then\n    printf 'error: let chains are only allowed in Rust 2024 or later' >&2\n    exit 1\n  fi\ndone\nprintf 'FALLBACK:'\n/bin/cat",
        ),
    );
    let host = PluginHost::load_with_env(&env.host_env(), &BTreeMap::new());
    let tombi = host.provider_by_id("system-tombi").unwrap().clone();
    let out = execute_format_provider(&host, &tombi, "x = 1", "a.toml")
        .await
        .unwrap();
    assert_eq!(out, "true");
    let rustfmt = host.provider_by_id("system-rustfmt").unwrap().clone();
    let out = execute_format_provider(&host, &rustfmt, "fn main() {}\n", "a.rs")
        .await
        .unwrap();
    assert_eq!(out, "FALLBACK:fn main() {}\n");

    // Without the 2021 fallback the same tool fails as incompatible.
    let mut without_fallback = rustfmt.clone();
    if let FormatEngine::System { fallback_args, .. } = &mut without_fallback.engine {
        fallback_args.clear();
    }
    let failure = execute_format_provider(&host, &without_fallback, "fn main() {}\n", "a.rs")
        .await
        .unwrap_err();
    assert_eq!(failure.kind, "incompatible");
    assert!(!failure.message.contains("let chains"), "{failure:?}");
    assert!(!failure.hint.contains("let chains"), "{failure:?}");
}

#[cfg(unix)]
trait EngineProgram {
    fn engine_program(&self) -> Option<PathBuf>;
}

#[cfg(unix)]
impl EngineProgram for FormatProvider {
    fn engine_program(&self) -> Option<PathBuf> {
        match &self.engine {
            FormatEngine::System { program, .. } => Some(program.clone()),
            FormatEngine::Prettier { .. } => None,
        }
    }
}
