//! Layer 0: neutral foundations. Must not depend on domain/runtime/http/composition.

pub(crate) mod admission;
pub(crate) mod assets;
pub(crate) mod base64;
pub(crate) mod cancel;
pub(crate) mod config_dir;
pub(crate) mod copy;
pub(crate) mod encoding;
pub(crate) mod export_rules;
pub(crate) mod file_icons;
pub(crate) mod file_types;
pub(crate) mod format_family;
pub(crate) mod fsutil;
pub(crate) mod html_escape;
pub(crate) mod limits;
pub(crate) mod net_addr;
pub(crate) mod path_policy;
pub(crate) mod roots;
pub(crate) mod routes;
pub(crate) mod theme;
pub(crate) mod util;
