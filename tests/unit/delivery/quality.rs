//! DLV-04..DLV-05: engineering gates and test infrastructure.

use std::collections::BTreeSet;
use std::fs;
use std::path::PathBuf;

fn repo(rel: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(rel)
}

fn text(rel: &str) -> String {
    fs::read_to_string(repo(rel)).unwrap_or_else(|error| panic!("read {rel}: {error}"))
}

mod dlv_04_engineering_gates {
    use super::*;

    #[test]
    fn local_run_all_and_ci_wire_every_required_gate() {
        let run_all = text("tests/run-all.sh");
        for command in [
            "npm --prefix web run typecheck",
            "cargo fmt --all --check",
            "cargo clippy --all-targets --locked --features test-support -- -D warnings",
            "cargo test --locked --features test-support",
            "node tests/check-feature-map.mjs",
            "node tests/check-doc-links.mjs",
            "node tests/check-doc-drift.mjs",
            "node tests/check-doc-consistency.mjs",
            "node tests/check-source-contracts.mjs",
            "node tests/check-architecture.mjs",
            "node tests/check-css-baseline.mjs",
            "node tests/check-js-baseline.mjs",
            "node tests/check-code-standards.mjs",
            "cargo audit",
            "cargo deny check advisories licenses bans sources",
            "node tests/run-feature.mjs",
            "node tests/perf-source.mjs",
            "smoke-artifact.sh",
        ] {
            assert!(run_all.contains(command), "run-all missing: {command}");
        }
        assert!(!run_all.contains("trust-tty"));
        assert!(!run_all.contains("visual-walkthrough"));
        assert!(!run_all.contains("run-all.sh\" 的旧命令") && !run_all.contains("docs/reference"));
        assert!(run_all.contains(".logs/run-all.log"));
        assert!(run_all.contains("MIRADOR_RUN_ALL_LOG"));
        assert!(!run_all.contains("code-size-baseline.json"));
        assert!(!run_all.contains("--allow-growth"));
        assert!(!run_all.contains("MIRADOR_DEV_SKIP_GATES"));
        assert!(run_all.contains("node tools/graph/arch-index/selftest.mjs"));
        assert!(!run_all.contains("arch-guard"));
        let gitignore = text(".gitignore");
        assert!(gitignore.contains("/.logs/"));
        assert!(!gitignore.contains("/docs/testing/evidence/"));
        let ci = text(".github/workflows/ci.yml");
        for command in [
            "npm run typecheck",
            "cargo fmt --all --check",
            "cargo clippy --all-targets --locked --features test-support -- -D warnings",
            "cargo test --locked --features test-support",
            "node tests/check-feature-map.mjs",
            "node tests/check-doc-links.mjs",
            "node tests/check-doc-drift.mjs",
            "node tests/check-doc-consistency.mjs",
            "node tests/check-source-contracts.mjs",
            "node tests/check-architecture.mjs",
            "node tests/check-css-baseline.mjs",
            "node tests/check-js-baseline.mjs",
            "node tests/check-code-standards.mjs",
            "node tests/run-feature.mjs",
            "node tests/perf-source.mjs",
            "tests/smoke-artifact.sh",
            "cargo audit",
            "cargo deny check advisories licenses bans sources",
        ] {
            assert!(ci.contains(command), "ci.yml missing: {command}");
        }
        assert!(!ci.contains("tests/features/"));
        assert!(!ci.contains("trust-tty.sh"));
        assert!(!ci.contains("visual-walkthrough.mjs"));
        assert!(!ci.contains("docs/reference"));
        assert!(!ci.contains("code-size-baseline.json"));
        assert!(!ci.contains("--allow-growth"));
        assert!(ci.contains("node tools/graph/arch-index/selftest.mjs"));
        assert!(!ci.contains("arch-guard"));
    }

    #[test]
    fn gate_scripts_and_audit_policy_exist_and_cover_their_jobs() {
        for script in [
            "tests/check-doc-links.mjs",
            "tests/check-doc-drift.mjs",
            "tests/check-doc-consistency.mjs",
            "tests/check-css-baseline.mjs",
            "tests/check-js-baseline.mjs",
            "tests/check-code-standards.mjs",
            "tests/check-feature-map.mjs",
            "tests/check-source-contracts.mjs",
            "tests/check-architecture.mjs",
            "tests/perf-source.mjs",
            "tests/smoke-artifact.sh",
            "tests/baseline-probe.mjs",
            "deny.toml",
        ] {
            assert!(repo(script).is_file(), "missing gate asset {script}");
        }
        let deny = text("deny.toml");
        for section in ["[advisories]", "[licenses]", "[bans]", "[sources]"] {
            assert!(deny.contains(section), "deny.toml missing {section}");
        }
        let code = text("tests/check-code-standards.mjs");
        assert!(code.contains("tests/**"));
        // Strict size gates: fixed thresholds, no baseline file, no update or
        // growth switches.
        assert!(code.contains("FILE_THRESHOLD = 1000"));
        assert!(code.contains("TEST_FILE_THRESHOLD = 1500"));
        assert!(code.contains("FUNCTION_THRESHOLD = 150"));
        assert!(code.contains("没有基线"));
        assert!(!code.contains("code-size-baseline.json"));
        assert!(!code.contains("--update"));
        assert!(!code.contains("--allow-growth"));
        let doc_consistency = text("tests/check-doc-consistency.mjs");
        assert!(doc_consistency.contains("doc consistency: ok"));
        let dev_fast = text("scripts/dev-fast.sh");
        assert!(dev_fast.contains("node tests/check-doc-consistency.mjs"));
        assert!(!dev_fast.contains("MIRADOR_DEV_SKIP_GATES"));
        assert!(dev_fast.contains("--features test-support"));
        assert!(
            !repo("tools/graph/arch-guard").exists(),
            "removed graph write guard must stay removed"
        );
        assert!(repo("tools/graph/arch-index/selftest.mjs").is_file());
        assert!(!dev_fast.contains("arch-guard"));
        let architecture = text("tests/check-architecture.mjs");
        assert!(architecture.contains("architecture OK"));
        assert!(text("tests/run-all.sh").contains("node tests/check-architecture.mjs"));
        assert!(text(".github/workflows/ci.yml").contains("node tests/check-architecture.mjs"));
        assert!(dev_fast.contains("node tests/check-architecture.mjs"));
        let doc_links = text("tests/check-doc-links.mjs");
        assert!(doc_links.contains("SKIP_DIRS"));
        assert!(!doc_links.contains("docs/archive/"));
        let doc_drift = text("tests/check-doc-drift.mjs");
        assert!(doc_drift.contains("doc-drift"));
        assert!(doc_drift.contains("doc drift: ok"));
        let feature_map = text("tests/check-feature-map.mjs");
        assert!(feature_map.contains("feature-taxonomy.json"));
        assert!(feature_map.contains("--write"));
        assert!(feature_map.contains("feature map OK"));
        let contracts = text("tests/check-source-contracts.mjs");
        assert!(contracts.contains("source contracts OK"));
        assert!(contracts.contains("process.exitCode = 1"));
    }

    #[test]
    fn code_size_baseline_is_gone_and_old_test_assets_are_gone() {
        // Code-size limits are strict: no baseline file exists in the tree.
        assert!(
            !repo("tests/code-size-baseline.json").exists(),
            "strict code-size gates have no baseline file"
        );
        let code = text("tests/check-code-standards.mjs");
        for forbidden in ["code-size-baseline.json", "--update", "--allow-growth"] {
            assert!(
                !code.contains(forbidden),
                "strict code-size gate must not reference {forbidden}"
            );
        }
        for old in [
            "tests/features",
            "tests/golden",
            "tests/fixtures/baseline",
            "tests/unit_search.rs",
            "tests/unit/search",
            "tests/integration/search",
            "tests/fixtures/search",
            "tests/render_compat.rs",
            "tests/archive_folder_zip.rs",
            "tests/archive_special_entries.rs",
            "tests/directory_empty.rs",
            "tests/golden.rs",
            "tests/plugin_formats.rs",
            "tests/visual-walkthrough.mjs",
            "tests/format-probe.mjs",
            "tests/format-stress.mjs",
            "tests/trust-tty.sh",
            "tests/instances-tty.exp",
        ] {
            assert!(
                !repo(old).exists(),
                "old test asset should have been removed: {old}"
            );
        }
    }
}

mod dlv_05_test_infrastructure {
    use super::*;

    #[test]
    fn taxonomy_is_the_single_feature_tree() {
        let taxonomy: serde_json::Value =
            serde_json::from_str(&text("tests/feature-taxonomy.json")).expect("taxonomy json");
        let categories = taxonomy["categories"].as_array().expect("categories");
        let mut ids = BTreeSet::new();
        let mut subcategory_count = 0usize;
        for category in categories {
            assert!(category["slug"].as_str().is_some());
            assert!(category["title"].as_str().is_some());
            for subcategory in category["subcategories"].as_array().expect("subcategories") {
                subcategory_count += 1;
                assert!(subcategory["slug"].as_str().is_some());
                assert!(subcategory["title"].as_str().is_some());
                for feature in subcategory["features"].as_array().expect("features") {
                    let id = feature["id"].as_str().expect("feature id");
                    assert!(id.contains('-'), "feature id should carry a prefix: {id}");
                    assert!(ids.insert(id.to_string()), "duplicate feature id {id}");
                    assert!(feature["title"].as_str().is_some());
                }
            }
        }
        assert_eq!(categories.len(), 13);
        assert_eq!(subcategory_count, 22);
        assert_eq!(ids.len(), 97);
        assert!(
            !categories
                .iter()
                .any(|category| category["slug"].as_str() == Some("search")),
            "search category must stay removed"
        );
        assert!(
            !ids.iter().any(|id| id.starts_with("SCH-")),
            "search feature points must stay removed"
        );
        assert!(ids.contains("RUN-10"));
        assert!(ids.contains("RUN-11"));
        assert!(ids.contains("DLV-05"));
    }

    #[test]
    fn runner_contract_covers_discovery_filtering_fixture_isolation_and_results() {
        let runner = text("tests/run-feature.mjs");
        for marker in [
            "export const features",
            "MIRADOR_FEATURE_CHILD",
            "MIRADOR_FEATURE_MODULE",
            "MIRADOR_FEATURE_IDS",
            "__MIRADOR_FEATURE_RESULTS__",
            "copyFixture(fixtureDir",
            "feature.browser !== false",
            "--jobs",
            "--list",
            "fixtureDirFor",
            "checkFixture",
            "zero assertions",
        ] {
            assert!(runner.contains(marker), "runner missing {marker}");
        }
        // The harness is split by responsibility under tests/support/harness/
        // behind a compatibility facade; aggregate the support sources so the
        // infrastructure contract follows the implementation modules.
        let mut harness = text("tests/support/harness.mjs");
        harness.push_str(&text("tests/support/runtime-contract.mjs"));
        harness.push_str(&text("tests/support/layout.mjs"));
        for module in [
            "common", "checker", "http", "proc", "runtime", "settings", "browser", "pty", "tls",
        ] {
            harness.push_str(&text(&format!("tests/support/harness/{module}.mjs")));
        }
        for marker in [
            "export async function copyFixture",
            "export async function withServer",
            "export async function withPage",
            "export function runPty",
            "export function runExpect",
            "export function createSelfSignedCert",
            "export async function launchBrowser",
            "export async function startServer",
            "export function createChecker",
            "Browser.setDownloadBehavior",
            "mirador-chrome-downloads-",
            "MIRADOR_KEEP_DOWNLOADS",
        ] {
            assert!(harness.contains(marker), "harness missing {marker}");
        }
        let readme = text("tests/README.md");
        for marker in [
            "feature-taxonomy.json",
            "docs/features/README.md",
            "tests/run-feature.mjs",
            "check-feature-map.mjs",
            "withServer",
            "browser: false",
        ] {
            assert!(readme.contains(marker), "tests/README missing {marker}");
        }
    }

    #[test]
    fn feature_map_gate_checks_every_artifact_and_generates_catalog() {
        let checker = text("tests/check-feature-map.mjs");
        for marker in [
            "missing spec",
            "branch matrix needs at least 2 data rows",
            "missing integration scenario",
            "must contain mod",
            "docs/features/README.md",
            "expectedCatalog",
        ] {
            assert!(
                checker.contains(marker),
                "feature map checker missing {marker}"
            );
        }
    }

    #[test]
    fn performance_budget_covers_large_source_cases_and_cleans_temp_files() {
        let perf = text("tests/perf-source.mjs");
        for marker in [
            "100 KB text",
            "1 MB text",
            "10 MB text",
            "1 MB Rust",
            "budget: 1500",
            "budget: 3000",
            "mkdtemp",
            "rm(",
            "performance budgets passed",
            "target/release/mirador",
        ] {
            assert!(perf.contains(marker), "perf-source missing {marker}");
        }
        let run_all = text("tests/run-all.sh");
        assert!(run_all.contains("node tests/perf-source.mjs"));
        let ci = text(".github/workflows/ci.yml");
        assert!(ci.contains("node tests/perf-source.mjs"));
    }
}
