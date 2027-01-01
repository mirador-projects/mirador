//! Settings field explanations (#224): one `?` trigger and one dialog-style
//! panel per configuration entry.
//!
//! The copy is rendered on the server. `web/src/islands/settings-help.ts`
//! adds hover, focus, pinned-click, dismissal, focus return and
//! floating/inline positioning; it never fetches content.

use crate::core::html_escape::escape_html;
use crate::domain::settings::fields::HelpKey;

use crate::http::page_icon::icon;

/// User-facing copy for one field or plugin explanation.
#[derive(Clone, Default)]
pub(crate) struct HelpCopy {
    pub meaning: String,
    pub default: String,
    pub advice: String,
    pub note: String,
    /// Supported formats, shown on formatter cards whose compact layout does
    /// not display the full description.
    pub scope: String,
}

struct HelpEntry {
    key: HelpKey,
    title: &'static str,
    meaning: &'static str,
    default: &'static str,
    advice: &'static str,
    note: &'static str,
}

const FIELD_HELP: [HelpEntry; HelpKey::COUNT] = [
    HelpEntry {
        key: HelpKey::Host,
        title: "监听范围",
        meaning: "mirador 接受连接的网络地址。「仅本机」只允许本机访问；「对外开放」允许同一局域网的其他设备访问；「自定义地址」只监听填写的主机名或 IP。",
        default: "仅本机（127.0.0.1）",
        advice: "保持仅本机；确需局域网访问时再对外开放",
        note: "无登录认证；对外开放（0.0.0.0）时，局域网设备可读取所有根目录（含隐藏文件与 .git）。",
    },
    HelpEntry {
        key: HelpKey::Port,
        title: "监听端口",
        meaning: "mirador 主站点使用的端口；浏览、下载与导出都经过它。",
        default: "8000",
        advice: "被占用时用 --port 换一个端口",
        note: "取值范围 1–65535（小于 1024 通常需要管理员权限）；0 不是有效端口。",
    },
    HelpEntry {
        key: HelpKey::Root,
        title: "根目录",
        meaning: "mirador 对外提供的根目录。仅这些目录内的文件可被浏览与导出；有多个根时，先选择目录再进入。",
        default: "启动时所在目录（名称 default）",
        advice: "每个根使用单独的只读资料目录",
        note: "保存后写入运行单元配置；当前运行不改根目录。重启后按新的根目录列表生效；根数大于 1 时，首页先进入目录选择页。根名支持中文、字母、数字、空格与 - _ .，不能是 . 或 ..，不能包含 /、\\、: 或控制字符，不能使用 _assets、_format、_nav、_archive、_search 这些保留名称，也不能重名；长度不超过 24 个字符。",
    },
    HelpEntry {
        key: HelpKey::MaxPreview,
        title: "预览上限",
        meaning: "超过此大小的 Markdown 改为轻量源码，关闭语法高亮、页内查找与行锚点；压缩包内同样适用。",
        default: "20 MB",
        advice: "20–64 MB；优先流畅时保持默认",
        note: "0 表示不限制。该上限不会触发强制下载。",
    },
    HelpEntry {
        key: HelpKey::ArchiveMaxDepth,
        title: "压缩包最大嵌套深度",
        meaning: "嵌套压缩包最多展开几层。最外层算第 1 层，默认 2（一层嵌套），最多 5；到上限后按普通文件下载。",
        default: "2",
        advice: "1–3",
        note: "每层独立套用压缩包各项上限。",
    },
    HelpEntry {
        key: HelpKey::ExportMaxBytes,
        title: "导出资源上限",
        meaning: "导出单文件 HTML 时，内嵌的图片、样式、脚本与链接文档的总大小上限。",
        default: "50 MB",
        advice: "可提高到 200 MB",
        note: "0 表示不限制。超出后先列出未内嵌清单，确认后仍可继续，未内嵌项以链接保留。",
    },
    HelpEntry {
        key: HelpKey::ExportMaxPages,
        title: "导出最大页数",
        meaning: "单文件 HTML 导出时，最多内嵌的链接文档篇数，不含根文档。",
        default: "200",
        advice: "保持默认；知识库较大时可至 500",
        note: "0 表示不限制。仅影响单文件 HTML，离线包不受此限制。",
    },
    HelpEntry {
        key: HelpKey::ExportMaxDepth,
        title: "导出最大深度",
        meaning: "单文件 HTML 导出时，从根文档沿链接向内嵌的最大层数，根文档计为第 0 层。",
        default: "16",
        advice: "保持默认；目录层级较深时可至 32",
        note: "0 表示不限制。超限文档以链接保留。",
    },
    HelpEntry {
        key: HelpKey::ArchiveMaxBytes,
        title: "压缩包最大体积",
        meaning: "单个压缩包文件本身的大小上限。超过后不再解压预览，仅提供原文件下载。",
        default: "200 MB",
        advice: "可提高到 2 GB",
        note: "支持 B/K/M/G 单位。",
    },
    HelpEntry {
        key: HelpKey::ArchiveMaxExtractedBytes,
        title: "压缩包解压后总量上限",
        meaning: "单个压缩包解压后的总大小上限，用于限制解压后体积明显膨胀的压缩包。",
        default: "1 GB",
        advice: "可提高到 4 GB",
        note: "每层嵌套独立计算。",
    },
    HelpEntry {
        key: HelpKey::ArchiveMaxEntries,
        title: "压缩包最多条目数",
        meaning: "单个压缩包允许包含的最大条目数，条目包含文件与目录。",
        default: "20000",
        advice: "可提高到 100000",
        note: "超出后整包不展开。",
    },
    HelpEntry {
        key: HelpKey::ArchiveMaxEntryBytes,
        title: "压缩包单条目大小上限",
        meaning: "解压出的单个条目大小上限。超过上限的压缩包不会展开。",
        default: "100 MB",
        advice: "可提高到 500 MB",
        note: "",
    },
    HelpEntry {
        key: HelpKey::ArchiveCacheBytes,
        title: "压缩包解压缓存上限",
        meaning: "打开压缩包时会先解压到系统临时目录；占用超过此上限时自动清理最久未用的缓存，再次查看时重新解压；正常退出 mirador 后缓存会自动删除。",
        default: "4 GB",
        advice: "可提高到 16 GB",
        note: "修改上限后需保存并重启才生效，重启时也会清空当前缓存；缓存仍受临时目录磁盘空间限制。",
    },
    HelpEntry {
        key: HelpKey::FolderZipMaxBytes,
        title: "文件夹打包临时 zip 上限",
        meaning: "文件夹打包下载时生成的临时 zip 大小上限。超出后无法打包下载。",
        default: "256 MB",
        advice: "可提高到 1 GB",
        note: "",
    },
    HelpEntry {
        key: HelpKey::FormatMaxUploadBytes,
        title: "格式化器上传上限",
        meaning: "在设置页上传自带的格式化器可执行文件时，单个文件的大小上限。",
        default: "256 MB",
        advice: "一般保持默认",
        note: "仅影响格式化器上传。",
    },
    HelpEntry {
        key: HelpKey::FormatMaxOutputBytes,
        title: "格式化输出上限",
        meaning: "系统格式化器单次输出的最大大小。超出时本次格式化失败并保留原文。",
        default: "32 MB",
        advice: "32–64 MB",
        note: "",
    },
    HelpEntry {
        key: HelpKey::FormatMaxConcurrency,
        title: "格式化并发数",
        meaning: "同时运行的系统格式化器进程数上限。",
        default: "2",
        advice: "笔记本 1–2；工作站最多 4",
        note: "取值范围 1–16。内置 Prettier 在浏览器中运行，不计入此上限。",
    },
    HelpEntry {
        key: HelpKey::MaxConnections,
        title: "最大连接数",
        meaning: "同时连接到本实例的连接总数上限。达到上限后，新连接会被拒绝；已建立的连接不受影响。",
        default: "256",
        advice: "按压测得到的默认值与实际在线人数调整",
        note: "包含正在 TLS 握手的连接；长连接每个只算一条。",
    },
    HelpEntry {
        key: HelpKey::ConnectionReadTimeoutSecs,
        title: "连接读超时",
        meaning: "连接建立后或长连接空闲时，超过这段时间没有收到完整的请求头就关闭连接。已经开始处理的请求不受影响。",
        default: "15 秒",
        advice: "按正常客户端与慢连接测试结果调整",
        note: "只约束请求头阶段，不限制请求体上传和响应下载。",
    },
    HelpEntry {
        key: HelpKey::ArchiveExtractConcurrency,
        title: "压缩包解压并发",
        meaning: "同时进行的压缩包首次解压数量。同一个压缩包被多人同时打开时只解压一次，后来者等同一个结果，不额外占解压并发名额。",
        default: "4",
        advice: "按压测得到的默认值与机器配置调整",
        note: "已缓存压缩包的查看不占此名额；关闭页面不会中止正在进行的解压。",
    },
    HelpEntry {
        key: HelpKey::SearchConcurrency,
        title: "搜索并发",
        meaning: "同时进行的全局搜索数量。超过后进入等待队列。",
        default: "4",
        advice: "按压测得到的默认值与机器配置调整",
        note: "取消或关闭搜索会在安全点停止扫描。",
    },
    HelpEntry {
        key: HelpKey::PackageConcurrency,
        title: "打包与离线导出并发",
        meaning: "同时进行的文件夹打包和离线包生成数量。超过后进入等待队列。",
        default: "1",
        advice: "按压测得到的默认值与机器配置调整",
        note: "生成后的 ZIP 下载只受连接限制，不占此名额。",
    },
    HelpEntry {
        key: HelpKey::TaskQueueLimit,
        title: "重任务等待队列",
        meaning: "三类重任务的并发都满时，最多允许额外排队的请求总数。0 表示不排队，满了立即提示繁忙。",
        default: "16",
        advice: "按压测的排队/拒绝结果调整",
        note: "排队中的请求共用这个队列。",
    },
    HelpEntry {
        key: HelpKey::TaskWaitTimeoutSecs,
        title: "最长排队等待",
        meaning: "重任务在队列中最多等待的时间；超过后提示繁忙，不会中断已经开始的任务。",
        default: "15 秒",
        advice: "按压测的等待/503 结果调整",
        note: "0 表示不等待。",
    },
    HelpEntry {
        key: HelpKey::TlsCertPath,
        title: "TLS 证书",
        meaning: "HTTPS 证书链文件。填服务器上的路径，或上传本机文件，只留一种。",
        default: "留空（不启用 HTTPS）",
        advice: "仅在需要 HTTPS 时配置",
        note: "选了文件会替换路径；移除文件后可改填路径。证书和私钥要一起配。",
    },
    HelpEntry {
        key: HelpKey::TlsKeyPath,
        title: "TLS 私钥",
        meaning: "与证书配对的私钥文件。填服务器上的路径，或上传本机文件，只留一种。",
        default: "留空（不启用 HTTPS）",
        advice: "私钥文件权限设为 600，且不要放在站点根目录内",
        note: "证书与私钥不匹配时启动失败。",
    },
    HelpEntry {
        key: HelpKey::TlsClear,
        title: "移除 TLS 配置",
        meaning: "勾选后保存，将清空 TLS 证书与私钥配置，重启后以 HTTP 提供服务。",
        default: "不勾选",
        advice: "仅在不再需要 HTTPS 时勾选",
        note: "上传到实例配置目录的证书与私钥会一并删除；手动填写的外部路径文件保留。",
    },
    HelpEntry {
        key: HelpKey::Verbose,
        title: "输出请求日志",
        meaning: "将每个请求输出到终端日志，用于排查访问与路径问题。",
        default: "关闭",
        advice: "平时关闭；排查问题时临时开启",
        note: "日志可能包含文件路径。",
    },
];

/// Per-plugin copy for the built-in plugin cards. `default` and `advice`
/// follow the plugin kind; only the meaning and boundary are id-specific.
struct PluginHelpEntry {
    id: &'static str,
    meaning: &'static str,
    note: &'static str,
}

const PLUGIN_HELP: &[PluginHelpEntry] = &[
    PluginHelpEntry {
        id: "core-runtime",
        meaning: "提供 HTTP/TLS 监听、页面外壳与静态资源等运行基础能力。",
        note: "",
    },
    PluginHelpEntry {
        id: "core-fs",
        meaning: "提供根目录内的目录列表、文件读取与下载、编码检测与类型识别。",
        note: "",
    },
    PluginHelpEntry {
        id: "core-security",
        meaning: "提供 CSP、nonce 与路径边界检查。",
        note: "",
    },
    PluginHelpEntry {
        id: "core-navigation",
        meaning: "提供面包屑与返回首页。",
        note: "",
    },
    PluginHelpEntry {
        id: "core-settings",
        meaning: "提供命令行参数、配置持久化、TLS 与重启。",
        note: "",
    },
    PluginHelpEntry {
        id: "core-shell",
        meaning: "提供响应式布局、页面外壳、返回顶部、滚动条与图标。",
        note: "",
    },
    PluginHelpEntry {
        id: "format-prettier",
        meaning: "内置格式化器，在浏览器中完成排版；只调整缩进、换行等空白，不改变注释、字符串与代码内容。",
        note: "关闭后不再使用内置 Prettier 格式化。",
    },
    PluginHelpEntry {
        id: "format-prettier-java",
        meaning: "内置格式化器，用于格式化 Java 源码。",
        note: "关闭后不再使用内置 Java 格式化。",
    },
];

const _: () = assert!(FIELD_HELP.len() == HelpKey::ALL.len());

fn entry(key: HelpKey) -> &'static HelpEntry {
    let entry = &FIELD_HELP[key.index()];
    debug_assert_eq!(entry.key, key);
    entry
}

fn help_id(key: &str) -> String {
    format!("settings-help-{key}")
}

/// The `?` trigger button. It is a real button so keyboard and click users can
/// reach the same panel; it only carries the question mark as text.
pub(crate) fn trigger(key: &str, label: &str) -> String {
    let id = help_id(key);
    format!(
        "<button type=\"button\" class=\"field-help-trigger\" data-help-trigger=\"{key}\" \
         aria-label=\"查看「{label}」的说明\" aria-haspopup=\"dialog\" aria-expanded=\"false\" \
         aria-controls=\"{id}\" aria-describedby=\"{id}\">?</button>",
        key = escape_html(key),
        label = escape_html(label),
        id = escape_html(&id),
    )
}

/// The explanation panel. `hidden` keeps it out of the page until opened.
pub(crate) fn panel(key: &str, title: &str, copy: &HelpCopy) -> String {
    let id = help_id(key);
    let scope = if copy.scope.is_empty() {
        String::new()
    } else {
        format!(
            "<p class=\"field-help__scope\"><span class=\"field-help__scope-label\">适用</span>{}</p>",
            escape_html(&copy.scope)
        )
    };
    format!(
        "<div class=\"field-help\" id=\"{id}\" role=\"dialog\" aria-labelledby=\"{id}-title\" hidden>\
         <div class=\"field-help__scroll\">\
         <div class=\"field-help__head\"><span class=\"field-help__badge\" aria-hidden=\"true\">{info}</span>\
         <h4 class=\"field-help__title\" id=\"{id}-title\">{title}</h4>\
         <button class=\"field-help__close\" type=\"button\" aria-label=\"关闭说明\">{close}</button></div>\
         <p class=\"field-help__meaning\">{meaning}</p>{scope}\
         <dl class=\"field-help__facts\"><div><dt>默认</dt><dd>{default}</dd></div><div><dt>建议</dt><dd>{advice}</dd></div></dl>\
         {note_block}\
         </div></div>",
        id = escape_html(&id),
        info = icon("info"),
        close = icon("close"),
        title = escape_html(title),
        meaning = escape_html(&copy.meaning),
        default = escape_html(&copy.default),
        advice = escape_html(&copy.advice),
        note_block = if copy.note.is_empty() {
            String::new()
        } else {
            format!(
                "<p class=\"field-help__note\">{}<span>{}</span></p>",
                icon("info"),
                escape_html(&copy.note)
            )
        },
    )
}

fn copy_from_entry(entry: &HelpEntry) -> HelpCopy {
    HelpCopy {
        meaning: entry.meaning.to_string(),
        default: entry.default.to_string(),
        advice: entry.advice.to_string(),
        note: entry.note.to_string(),
        scope: String::new(),
    }
}

/// Typed trigger lookup for a server-side field. Every HelpKey has a table
/// entry by construction (dense index into a fixed-size array), so there is no
/// silent fallback path.
pub(crate) fn field_trigger(key: HelpKey) -> String {
    let entry = entry(key);
    trigger(key.key(), entry.title)
}

/// Typed explanation panel lookup for a server-side field.
pub(crate) fn field_panel(key: HelpKey) -> String {
    let entry = entry(key);
    panel(key.key(), entry.title, &copy_from_entry(entry))
}

fn plugin_meaning_or_note(
    record: &crate::domain::plugin::types::PluginRecord,
) -> Option<&'static PluginHelpEntry> {
    PLUGIN_HELP
        .iter()
        .find(|entry| entry.id == record.descriptor.id)
}

/// Copy for a plugin card. Built-in cards use the table above; system tools
/// and external manifest plugins are derived from their descriptor so every
/// card has a consistent explanation even when it is not listed statically.
fn plugin_copy(record: &crate::domain::plugin::types::PluginRecord) -> HelpCopy {
    let descriptor = &record.descriptor;
    let core = descriptor.kind == crate::domain::plugin::types::PluginKind::Core;
    let mut copy = HelpCopy {
        default: if core { "始终启用" } else { "启用" }.to_string(),
        advice: "保持启用".to_string(),
        ..HelpCopy::default()
    };
    if let Some(entry) = plugin_meaning_or_note(record) {
        copy.meaning = entry.meaning.to_string();
        copy.note = entry.note.to_string();
    } else if let Some(command) = descriptor.id.strip_prefix("format-system-") {
        copy.meaning = format!("调用本机安装的 {command} 格式化源码。mirador 不附带该工具。");
        copy.default = "启用；不填路径也不上传时从 PATH 自动查找".to_string();
        copy.advice = format!("已安装 {command} 时保持启用");
        copy.note = "下方可填路径或上传文件，只留一种；找不到可执行文件时不生效。".to_string();
    } else {
        copy.meaning = if descriptor.description.trim().is_empty() {
            "外部格式化插件，提供额外的源码格式化能力。".to_string()
        } else {
            format!(
                "外部格式化插件：{}。",
                descriptor.description.trim_end_matches('。')
            )
        };
        copy.advice = "仅启用来源可信的插件".to_string();
        copy.note = "未找到插件命令时不生效。".to_string();
    }
    if descriptor.id == "format-prettier"
        || descriptor.id == "format-prettier-java"
        || descriptor.id.starts_with("format-system-")
        || descriptor.id.starts_with("plugin.")
    {
        copy.scope = descriptor.description.clone();
    }
    copy
}

/// Trigger and panel for a plugin card (`?` after the plugin name).
pub(crate) fn plugin_help(record: &crate::domain::plugin::types::PluginRecord) -> (String, String) {
    let key = format!("plugin-{}", record.descriptor.id);
    let label = record.descriptor.name.as_str();
    let copy = plugin_copy(record);
    (trigger(&key, label), panel(&key, label, &copy))
}

#[cfg(test)]
mod tests {
    use super::{FIELD_HELP, field_panel, field_trigger};
    use crate::domain::settings::fields::{FIELDS, HelpKey};

    #[test]
    fn every_help_key_resolves_to_a_non_empty_entry() {
        assert_eq!(FIELD_HELP.len(), HelpKey::COUNT);
        for key in HelpKey::ALL {
            let entry = &FIELD_HELP[key.index()];
            assert_eq!(entry.key, key);
            assert!(!entry.title.is_empty(), "missing title for {}", key.key());
            assert!(
                !entry.meaning.is_empty(),
                "missing meaning for {}",
                key.key()
            );
            let trigger = field_trigger(key);
            assert!(
                trigger.contains("data-help-trigger="),
                "missing trigger for {}",
                key.key()
            );
            let panel = field_panel(key);
            assert!(
                panel.contains("field-help"),
                "missing panel for {}",
                key.key()
            );
        }
    }

    #[test]
    fn every_registered_field_help_key_has_an_entry() {
        for meta in FIELDS {
            let trigger = field_trigger(meta.help);
            assert!(
                !trigger.is_empty(),
                "field {} help trigger empty",
                meta.name
            );
            assert!(
                !field_panel(meta.help).is_empty(),
                "field {} help panel empty",
                meta.name
            );
        }
    }
}
