//! Layer 4: composition root. The only layer allowed to depend on everything.

pub(crate) mod app;
pub(crate) mod boot;
mod entry;
pub(crate) mod plugins;

/// Process entry point (called by `src/main.rs`).
pub async fn run() -> anyhow::Result<()> {
    entry::run().await
}
