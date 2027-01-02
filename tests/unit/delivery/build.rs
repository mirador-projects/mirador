//! DLV-01..DLV-03: build pipeline, toolchain pins, browser baseline gates.

use std::fs;
use std::path::PathBuf;

fn repo(rel: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(rel)
}

fn text(rel: &str) -> String {
    fs::read_to_string(repo(rel)).unwrap_or_else(|error| panic!("read {rel}: {error}"))
}

const PREBUILT_ASSETS: [&str; 10] = [
    "app.js",
    "app.css",
    "tablelayout.js",
    "hlworker.js",
    "formatworker-core.js",
    "formatworker-java.js",
    "web-tree-sitter.wasm",
    "tree-sitter-java_orchard.wasm",
    "markdown.css",
    "highlight.css",
];

mod dlv_01_build_and_assets {
    use super::*;

    #[test]
    fn build_script_covers_every_embedded_asset_and_prebuilt_branch() {
        let build = text("build.rs");
        for asset in PREBUILT_ASSETS {
            assert!(
                build.contains(asset),
                "build.rs missing asset {asset} in required/prebuilt lists"
            );
        }
        assert!(build.contains("MIRADOR_WEB_PREBUILT"));
        assert!(build.contains("MIRADOR_WEB_OUTDIR"));
        assert!(build.contains("web/node_modules"));
        assert!(build.contains("npm"));
        assert!(build.contains("run\", \"build:web\"") || build.contains("build:web"));
        assert!(build.contains("is_file()"));
        assert!(build.contains("metadata.len() == 0"));
        assert!(
            build.contains("cargo:rerun-if-changed="),
            "build.rs must emit rerun-if-changed directives"
        );
        assert!(
            build.contains("cargo:rerun-if-env-changed={name}"),
            "build.rs must track the prebuilt/outdir environment variables"
        );
        for tracked in [
            "web/src",
            "theme.json",
            "web/build.mjs",
            "web/package.json",
            "web/package-lock.json",
            "web/tsconfig.json",
            "assets/highlight.min.js",
            "assets/markdown.css",
            "assets/highlight.css",
        ] {
            assert!(
                build.contains(tracked),
                "build.rs must track changed inputs: {tracked}"
            );
        }
        assert!(
            build.contains("npm ci"),
            "build.rs must tell the user to run npm ci when node_modules is missing"
        );
        let assets = text("src/core/assets.rs");
        for asset in PREBUILT_ASSETS {
            let embedded = format!("\"OUT_DIR\"), \"/{asset}\"");
            assert!(
                assets.contains(&embedded) || assets.contains(&format!("OUT_DIR\"), \"/{asset}")),
                "src/core/assets.rs does not include {asset}"
            );
        }
        assert!(assets.contains("include_bytes!"));
        assert!(assets.contains("include_str!"));
    }

    #[test]
    fn esbuild_pipeline_targets_chrome111_and_builds_workers_and_wasm() {
        let build = text("web/build.mjs");
        assert!(build.contains("target: ['chrome111']"));
        assert!(build.contains("formatworker-${name}"));
        assert!(build.contains("worker-core.ts"));
        assert!(build.contains("worker-java.ts"));
        assert!(build.contains("web-tree-sitter.wasm"));
        assert!(build.contains("tree-sitter-java_orchard.wasm"));
        assert!(build.contains("hlworker.js"));
        assert!(build.contains("table-layout-entry.ts"));
        assert!(build.contains("entryNames: 'tablelayout'"));
        assert!(build.contains("markdown.css"));
        assert!(build.contains("highlight.css"));
        assert!(build.contains("prettier/standalone.mjs"));
        assert!(build.contains("legalComments: 'none'"));
        let package = text("web/package.json");
        assert!(package.contains("\"build:web\": \"node build.mjs\""));
        assert!(package.contains("\"typecheck\": \"tsc --noEmit\""));
    }

    #[test]
    fn runtime_asset_routes_require_internal_marker_and_serve_embedded_bytes() {
        let routes = text("src/http/asset_routes.rs");
        assert!(routes.contains("__mirador=asset") || routes.contains("internal_marker"));
        assert!(routes.contains("app.js"));
        assert!(routes.contains("app.css"));
        assert!(routes.contains("hlworker.js"));
        assert!(routes.contains("formatworker-core.js"));
        assert!(routes.contains("formatworker-java.js"));
        assert!(routes.contains("web-tree-sitter.wasm"));
        assert!(routes.contains("tree-sitter-java_orchard.wasm"));
        assert!(routes.contains("material-symbols-rounded"));
        assert!(!text("src/http/page/mod.rs").contains("https://fonts.googleapis"));
        assert!(!text("web/src/app.ts").contains("https://fonts.googleapis"));
    }
}

mod dlv_02_toolchain_and_ci {
    use super::*;

    fn rust_toolchain() -> toml::Value {
        toml::from_str(&text("rust-toolchain.toml")).expect("valid rust-toolchain.toml")
    }

    #[test]
    fn rust_and_node_versions_are_pinned_consistently_across_ci() {
        let toolchain = rust_toolchain();
        assert_eq!(toolchain["toolchain"]["channel"].as_str(), Some("1.101.0"));
        let components = toolchain["toolchain"]["components"]
            .as_array()
            .expect("components array");
        assert!(
            components
                .iter()
                .any(|value| value.as_str() == Some("rustfmt"))
        );
        assert!(
            components
                .iter()
                .any(|value| value.as_str() == Some("clippy"))
        );

        let cargo = toml::from_str::<toml::Value>(&text("Cargo.toml")).expect("valid Cargo.toml");
        assert_eq!(cargo["package"]["rust-version"].as_str(), Some("1.93"));
        assert_eq!(cargo["package"]["edition"].as_str(), Some("2024"));

        assert_eq!(text(".node-version").trim(), "22.23.5");

        let ci = text(".github/workflows/ci.yml");
        assert!(ci.contains("toolchain: 1.101.0"));
        assert!(ci.contains("toolchain: 1.93.0"));
        assert!(ci.contains("node-version-file: .node-version"));
        assert!(ci.contains("cargo +1.93.0 check --locked --all-targets --features test-support"));
        assert!(ci.contains(
            "cargo clippy --all-targets --locked --features test-support -- -D warnings"
        ));
        assert!(ci.contains("cargo test --locked --features test-support"));
        assert!(ci.contains("cargo build --release --locked"));
        assert!(!ci.contains("cargo build --release --locked --features test-support"));
        assert!(ci.contains("ubuntu-24.04"));
        assert!(ci.contains("windows-latest"));
        assert!(ci.contains("Feature traceability"));
        assert!(ci.contains("Source contracts"));
        assert!(ci.contains("Feature integration suites"));
        assert!(ci.contains("cargo audit"));
        assert!(ci.contains("cargo deny check advisories licenses bans sources"));

        let release = text(".github/workflows/release.yml");
        assert!(release.contains("toolchain: 1.101.0"));
        assert!(release.contains("node-version-file: .node-version"));
        for target in [
            "aarch64-apple-darwin",
            "x86_64-unknown-linux-musl",
            "aarch64-unknown-linux-musl",
            "x86_64-pc-windows-msvc",
        ] {
            assert!(release.contains(target), "release missing target {target}");
        }
        assert!(release.contains("smoke-artifact.sh"));
        assert!(release.contains("SHA256SUMS"));
        assert!(release.contains("generate_release_notes: true"));
        assert!(!release.contains("docs/releases/"));
        let run_all = text("tests/run-all.sh");
        assert!(run_all.contains("cargo audit"));
        assert!(run_all.contains("cargo deny check advisories licenses bans sources"));
        assert!(run_all.contains("smoke-artifact.sh"));
        assert!(run_all.contains("node tests/check-source-contracts.mjs"));
    }

    #[test]
    fn ci_docs_only_filter_uses_shared_classifier_for_docs_and_fixtures() {
        let ci = text(".github/workflows/ci.yml");
        assert!(ci.contains("bash scripts/ci-docs-only.sh"));
        assert!(ci.contains("git -c core.quotepath=false diff --name-only"));
        assert!(ci.contains("docs_only=true"));
        assert!(ci.contains("if [ \"$DOCS_ONLY\" = \"true\" ]"));
        assert!(ci.contains("if: needs.changes.outputs.docs_only != 'true'"));
        assert!(ci.contains("if: needs.changes.outputs.docs_only == 'true'"));
        let script = text("scripts/ci-docs-only.sh");
        assert!(script.contains("docs/*|tests/fixtures/*|*.md"));
        assert!(script.contains("*) exit 1"));
    }

    #[test]
    fn release_verifies_tag_against_cargo_version_and_checksums() {
        let release = text(".github/workflows/release.yml");
        assert!(release.contains("Verify tag matches package version"));
        assert!(release.contains("Cargo.toml"));
        assert!(release.contains("sha256sum -c SHA256SUMS"));
        assert!(release.contains("if-no-files-found: error"));
        assert!(release.contains("MIRADOR_WEB_PREBUILT: web/dist"));
        assert!(release.contains("cross build --release --locked"));
    }
}

mod dlv_03_baseline_gates {
    use super::*;

    #[test]
    fn baseline_probe_points_at_the_delivery_fixture_and_profiles() {
        let probe = text("tests/baseline-probe.mjs");
        assert!(probe.contains("tests/fixtures/delivery/build/DLV-03/root/probe.html"));
        assert!(!probe.contains("tests/fixtures/baseline"));
        assert!(
            !repo("tests/fixtures/baseline").exists(),
            "the old baseline fixture path must stay removed"
        );
        for profile in ["'111'", "'109'", "'105'"] {
            assert!(
                probe.contains(profile),
                "baseline probe missing profile {profile}"
            );
        }
        assert!(probe.contains("color-mix supported (111)"));
        assert!(probe.contains("color-mix absent below 111"));
        assert!(probe.contains("dvh absent below 108"));
        assert!(probe.contains("baseline-probe: PASS (profile"));
    }

    #[test]
    fn css_and_js_baseline_gates_are_wired_locally_and_in_ci() {
        let css = text("tests/check-css-baseline.mjs");
        assert!(css.contains("color-mix"));
        assert!(css.contains("data-theme"));
        assert!(css.contains("content-visibility"));
        assert!(css.contains("theme.json"));
        let js = text("tests/check-js-baseline.mjs");
        assert!(js.contains("const TARGET = `chrome${BASELINE}`"));
        assert!(js.contains("const BASELINE = 111"));
        assert!(js.contains("web/src"));
        for haystack in [text("tests/run-all.sh"), text(".github/workflows/ci.yml")] {
            assert!(haystack.contains("check-css-baseline.mjs"));
            assert!(haystack.contains("check-js-baseline.mjs"));
        }
        let run_all = text("tests/run-all.sh");
        assert!(run_all.contains("baseline-probe.mjs --profile=111"));
        let ci = text(".github/workflows/ci.yml");
        assert!(ci.contains("baseline-probe.mjs --profile=111"));
        assert!(ci.contains("baseline-probe.mjs --profile=109"));
        assert!(ci.contains("baseline-probe.mjs --profile=105"));
        assert!(ci.contains("chromium/1048"));
        assert!(ci.contains("chromium/1041"));
        assert!(ci.contains("chromium/1019"));
    }

    #[test]
    fn css_build_target_and_probe_cover_the_required_fallbacks() {
        let build = text("web/build.mjs");
        assert!(build.contains("target: ['chrome111']"));
        let probe = text("tests/fixtures/delivery/build/DLV-03/root/probe.html");
        for marker in ["color-mix", "dvh", "container", "has", "overflow"] {
            assert!(probe.contains(marker), "probe.html missing {marker}");
        }
        let css = text("tests/check-css-baseline.mjs");
        assert!(css.contains("@supports"));
        assert!(css.contains("overflow") || css.contains("color-mix"));
    }
}
