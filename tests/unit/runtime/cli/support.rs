#![allow(dead_code)]

use std::path::{Path, PathBuf};

use clap::Parser;
use mirador::cli::{Cli, Commands, RootCli};

pub fn try_cli(args: &[&str]) -> Result<Cli, clap::Error> {
    let mut argv = vec!["mirador"];
    argv.extend_from_slice(args);
    Cli::try_parse_from(argv)
}

pub fn parse_cli(args: &[&str]) -> Cli {
    try_cli(args).unwrap_or_else(|error| panic!("cli parse failed for {args:?}: {error}"))
}

pub fn try_root_cli(args: &[&str]) -> Result<RootCli, clap::Error> {
    let mut argv = vec!["mirador"];
    argv.extend_from_slice(args);
    RootCli::try_parse_from(argv)
}

pub fn root_cli(args: &[&str]) -> RootCli {
    try_root_cli(args).unwrap_or_else(|error| panic!("root parse failed for {args:?}: {error}"))
}

pub fn run_options(args: &[&str]) -> Cli {
    match root_cli(args).command {
        Some(Commands::Run { options, .. }) => *options,
        other => panic!("expected run command, got {other:?}"),
    }
}

pub fn raw_args(args: &[&str]) -> Vec<String> {
    let mut out = vec!["mirador".to_string()];
    out.extend(args.iter().map(|arg| (*arg).to_string()));
    out
}

pub fn touch(path: &Path, text: &str) {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).unwrap();
    }
    std::fs::write(path, text).unwrap();
}

pub fn minimal_root(dir: &Path) -> PathBuf {
    let root = dir.join("root");
    std::fs::create_dir_all(&root).unwrap();
    touch(&root.join("hello.md"), "# Hello\n");
    root
}
