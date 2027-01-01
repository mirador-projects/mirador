//! Test-support facade: stable, explicit re-exports of internal APIs used by
//! the integration/unit tests under tests/. Compiled only with the
//! test-support feature; production exposes only the composition entry.

pub mod archive;
pub mod assets;
pub mod cli;
pub mod cli_settings;
pub mod encoding;
pub mod file_icons;
pub mod file_types;
pub mod fsutil;
pub mod instance;
pub mod instances_cli;
pub mod limits;
pub mod navigation;
pub mod net_addr;
pub mod offline;
pub mod path_policy;
pub mod plugin;
pub mod render;
pub mod roots;
pub mod server;
pub mod settings;
pub mod settings_link;
pub mod theme;
