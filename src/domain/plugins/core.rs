use crate::domain::plugin::types::{Plugin, PluginKind, descriptor};
use crate::domain::plugins::builtin_plugin;

pub(crate) fn plugins() -> Vec<Box<dyn Plugin>> {
    vec![
        builtin_plugin(descriptor(
            "core-runtime",
            "核心运行时",
            PluginKind::Core,
            &[],
            &[
                "core.runtime",
                "routes",
                "assets",
                "page.shell",
                "page.actions",
                "page.islands",
            ],
            "提供网页访问、页面外壳与静态资源。",
        )),
        builtin_plugin(descriptor(
            "core-fs",
            "只读文件系统",
            PluginKind::Core,
            &["routes"],
            &["core.fs", "core.encoding", "core.mime"],
            "只读浏览根目录：目录列表、文件读取和下载、编码检测与类型识别。",
        )),
        builtin_plugin(descriptor(
            "core-security",
            "安全边界",
            PluginKind::Core,
            &["core.runtime"],
            &["core.csp", "core.path"],
            "CSP、nonce 与路径边界的校验。",
        )),
        builtin_plugin(descriptor(
            "core-navigation",
            "面包屑与返回首页",
            PluginKind::Core,
            &["core.fs"],
            &["core.navigation"],
            "提供面包屑与返回首页。",
        )),
        builtin_plugin(descriptor(
            "core-settings",
            "设置与配置",
            PluginKind::Core,
            &["core.runtime"],
            &["core.settings"],
            "命令行参数、配置保存、TLS 与重启。",
        )),
        builtin_plugin(descriptor(
            "core-shell",
            "响应式外壳",
            PluginKind::Core,
            &[
                "core.runtime",
                "core.fs",
                "core.navigation",
                "core.settings",
            ],
            &["core.layout", "core.shell"],
            "响应式布局、返回顶部与滚动条。",
        )),
    ]
}
