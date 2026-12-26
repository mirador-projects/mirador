//! 主题 / 色板 manifest 的服务端入口。
//!
//! 色板 id、标签、默认色板、主题模式与 storage key 只在仓库根的 `theme.json`
//! 维护一份；`web/src/theme.ts` 直接 import 同一文件，本模块通过 `include_str!`
//! 读取并校验。CSS 的色板 token 仍手写（生成会带来巨大 diff），由本模块与
//! `tests/check-css-baseline.mjs` 共同校验它覆盖 manifest 的全部色板。

use std::sync::LazyLock;

use serde::Deserialize;

use crate::html_escape::escape_html;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    default_palette: String,
    default_mode: String,
    export_default_theme: String,
    modes: Vec<String>,
    palettes: Vec<Palette>,
    storage: StorageKeys,
}

/// 一个色板条目（来自共享 manifest）。
#[derive(Debug, Deserialize)]
pub struct Palette {
    pub id: String,
    pub label: String,
}

#[derive(Debug, Deserialize)]
struct StorageKeys {
    theme: String,
    palette: String,
}

static MANIFEST: LazyLock<Manifest> = LazyLock::new(|| {
    let manifest: Manifest =
        serde_json::from_str(include_str!("../theme.json")).expect("theme.json 必须是合法 JSON");
    manifest.validate();
    manifest
});

impl Manifest {
    fn validate(&self) {
        assert!(!self.palettes.is_empty(), "theme.json 至少需要一个色板");
        assert!(
            self.palettes
                .iter()
                .any(|palette| palette.id == self.default_palette),
            "theme.json 的 defaultPalette 必须存在于 palettes"
        );
        for (index, palette) in self.palettes.iter().enumerate() {
            assert!(
                !palette.id.is_empty()
                    && palette
                        .id
                        .chars()
                        .all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == '-'),
                "theme.json 的色板 id 只能包含小写字母、数字和连字符: {}",
                palette.id
            );
            assert!(
                !palette.label.is_empty(),
                "theme.json 的色板 label 不能为空"
            );
            assert!(
                !self.palettes[..index]
                    .iter()
                    .any(|earlier| earlier.id == palette.id),
                "theme.json 的色板 id 不能重复: {}",
                palette.id
            );
        }
        assert!(
            self.modes.iter().any(|mode| mode == "system")
                && self.modes.iter().any(|mode| mode == "light")
                && self.modes.iter().any(|mode| mode == "dark"),
            "theme.json 的 modes 必须包含 system/light/dark"
        );
        assert!(
            self.modes.contains(&self.default_mode),
            "theme.json 的 defaultMode 必须存在于 modes"
        );
        assert!(
            self.export_default_theme == "light" || self.export_default_theme == "dark",
            "theme.json 的 exportDefaultTheme 只能是 light 或 dark"
        );
        assert!(
            self.storage
                .theme
                .chars()
                .all(|ch| ch.is_ascii_lowercase() || ch == '-')
                && self
                    .storage
                    .palette
                    .chars()
                    .all(|ch| ch.is_ascii_lowercase() || ch == '-'),
            "theme.json 的 storage key 只能包含小写字母和连字符"
        );
        assert!(
            self.modes
                .iter()
                .all(|mode| matches!(mode.as_str(), "system" | "light" | "dark")),
            "theme.json 的 modes 只能包含 system/light/dark"
        );
    }
}

fn manifest() -> &'static Manifest {
    &MANIFEST
}

/// 共享 manifest 中的全部色板（按页面展示顺序）。
pub fn palettes() -> &'static [Palette] {
    &manifest().palettes
}

/// 默认色板 id。
pub fn default_palette() -> &'static str {
    &manifest().default_palette
}

/// 离线包 / 导出在调用方未指定主题时使用的浅色或深色。
pub fn export_default_theme() -> &'static str {
    &manifest().export_default_theme
}

/// 色板 id 是否属于 manifest。
pub fn is_palette(value: &str) -> bool {
    manifest()
        .palettes
        .iter()
        .any(|palette| palette.id == value)
}

/// 把请求中的色板 id 归一化为 manifest 内的值；非法值回退默认色板。
pub fn normalize_palette(value: &str) -> &'static str {
    manifest()
        .palettes
        .iter()
        .find(|palette| palette.id == value)
        .map(|palette| palette.id.as_str())
        .unwrap_or(&manifest().default_palette)
}

/// 把请求中的导出主题（light/dark）归一化；非法值回退 manifest 默认导出主题。
pub fn normalize_export_theme(value: &str) -> &'static str {
    if value == "dark" {
        "dark"
    } else if value == "light" {
        "light"
    } else {
        export_default_theme()
    }
}

/// 首帧主题启动脚本：在 `<head>` 内以响应 nonce 执行，先于样式表设置
/// `data-theme` / `data-theme-mode` / `data-palette`，避免主题闪烁。
/// 白名单、storage key 与默认色板全部由 manifest 生成。
pub fn theme_boot_script(nonce: &str) -> String {
    let manifest = manifest();
    let explicit_modes = manifest
        .modes
        .iter()
        .filter(|mode| mode.as_str() != "system")
        .map(|mode| format!("t==='{mode}'"))
        .collect::<Vec<_>>()
        .join("||");
    let palette_whitelist = manifest
        .palettes
        .iter()
        .map(|palette| format!("p==='{}'", palette.id))
        .collect::<Vec<_>>()
        .join("||");
    format!(
        "<script nonce=\"{nonce}\">(function(){{var d=document.documentElement;\
         d.classList.remove('no-js');d.classList.add('js');try{{\
         var t=localStorage.getItem('{theme_key}');\
         if({explicit_modes}){{d.dataset.theme=t;d.dataset.themeMode=t;}}\
         else if(t==='system'){{d.dataset.themeMode='system';}}\
         var p=localStorage.getItem('{palette_key}');\
         if({palette_whitelist}){{d.dataset.palette=p;}}\
         else{{d.dataset.palette='{default_palette}';}}\
         }}catch(e){{}}}})();</script>",
        theme_key = manifest.storage.theme,
        palette_key = manifest.storage.palette,
        default_palette = manifest.default_palette,
    )
}

/// 外观浮层中的色板单选项；顺序、标签与默认选中项来自 manifest。
pub fn palette_options_html() -> String {
    let manifest = manifest();
    manifest
        .palettes
        .iter()
        .map(|palette| {
            let checked = if palette.id == manifest.default_palette {
                "true"
            } else {
                "false"
            };
            format!(
                "<button class=\"appearance-opt palette-opt\" type=\"button\" role=\"radio\" \
                 aria-checked=\"{checked}\" data-palette-opt=\"{id}\">\
                 <span class=\"palette-dot\" aria-hidden=\"true\"></span>{label}</button>",
                id = escape_html(&palette.id),
                label = escape_html(&palette.label),
            )
        })
        .collect()
}
