//! CLI definition and startup-time validation.

use std::path::{Path, PathBuf};

use anyhow::{Result, bail};
use clap::{Parser, Subcommand};

pub use crate::limits::parse_size_for;
use crate::limits::{
    ArchiveLimits, ConnectionLimits, DEFAULT_ARCHIVE_EXTRACT_CONCURRENCY,
    DEFAULT_CONNECTION_READ_TIMEOUT_SECS, DEFAULT_MAX_CONNECTIONS, DEFAULT_PACKAGE_CONCURRENCY,
    DEFAULT_SEARCH_CONCURRENCY, DEFAULT_TASK_QUEUE_LIMIT, DEFAULT_TASK_WAIT_TIMEOUT_SECS,
    FolderZipLimits, FormatLimits, Limits, TEXT_ARCHIVE_CACHE_BYTES, TEXT_ARCHIVE_MAX_BYTES,
    TEXT_ARCHIVE_MAX_ENTRY_BYTES, TEXT_ARCHIVE_MAX_EXTRACTED_BYTES, TEXT_FOLDER_ZIP_MAX_BYTES,
    TEXT_FORMAT_MAX_OUTPUT_BYTES, TaskLimits, TrafficLimits,
};
use crate::roots::{self, RootSet};

/// Default maximum archive nesting layers: outermost archive = layer 1, so 2
/// allows one nested archive to be entered. Configurable to 1..=5.
pub const DEFAULT_ARCHIVE_MAX_DEPTH: u32 = 2;

/// Shared run-unit port range copy for CLI, stored config and settings forms.
pub const RUN_PORT_RANGE_MESSAGE: &str = "监听端口必须是 1–65535 的整数";

fn parse_run_port(value: &str) -> Result<u16, String> {
    match value.parse::<u16>() {
        Ok(port) if port > 0 => Ok(port),
        _ => Err(RUN_PORT_RANGE_MESSAGE.to_string()),
    }
}

/// Server options accepted by the `run` subcommand.
#[derive(Debug, Clone, PartialEq, Eq, Parser)]
pub struct Cli {
    /// 监听地址；默认只监听本机，局域网访问设为 0.0.0.0（无认证，所有根目录可读；输出使用本机 IPv4 地址）
    #[arg(global = true, long, default_value = "127.0.0.1")]
    pub host: String,

    /// 监听端口（1–65535）
    #[arg(global = true, long, default_value_t = 8000, value_parser = parse_run_port)]
    pub port: u16,

    /// 服务根目录；可写多个。单根可用路径（保存为根名 default）或 name:path；多根每项用 name:path（如 文档:./docs 设计:./design）；相对路径含冒号时写成 ./foo:bar；默认当前目录
    #[arg(
        global = true,
        long,
        value_name = "ROOT",
        num_args = 1..,
        action = clap::ArgAction::Append
    )]
    pub root: Vec<String>,

    /// 超过该大小的 Markdown 直接显示源码，源码页启用轻量模式（关闭高亮/缩略图/页内搜索/行锚点）；0 = 不限制
    #[arg(global = true, long = "max-preview", default_value = "20M")]
    pub max_preview: String,

    /// 单文件 HTML 导出可内嵌资源总量上限；支持 K/M/G；0 = 不限制
    #[arg(global = true, long = "export-max-bytes", default_value = "50M")]
    pub export_max_bytes: String,

    /// 单文件 HTML 导出最多内嵌多少篇链接文档；0 = 不限制
    #[arg(global = true, long = "export-max-pages", default_value_t = 200)]
    pub export_max_pages: u32,

    /// 单文件 HTML 导出链接递归最大层数（根文档为第 0 层）；0 = 不限制
    #[arg(global = true, long = "export-max-depth", default_value_t = 16)]
    pub export_max_depth: u32,

    /// 压缩包最大嵌套层数（最外层算第 1 层，默认 2 = 支持一层嵌套）；1–5
    #[arg(global = true,
        long = "archive-max-depth",
        default_value_t = DEFAULT_ARCHIVE_MAX_DEPTH,
        value_parser = clap::value_parser!(u32).range(1..=5)
    )]
    pub archive_max_depth: u32,

    /// 压缩包文件大小上限；支持 K/M/G；必须大于 0
    #[arg(global = true, long = "archive-max-bytes", default_value = TEXT_ARCHIVE_MAX_BYTES)]
    pub archive_max_bytes: String,

    /// 压缩包解压后总量上限；支持 K/M/G；必须大于 0
    #[arg(global = true, long = "archive-max-extracted-bytes", default_value = TEXT_ARCHIVE_MAX_EXTRACTED_BYTES)]
    pub archive_max_extracted_bytes: String,

    /// 压缩包最多条目数；必须大于 0
    #[arg(global = true, long = "archive-max-entries", default_value_t = 20000)]
    pub archive_max_entries: usize,

    /// 压缩包单条目大小上限；支持 K/M/G；必须大于 0
    #[arg(global = true, long = "archive-max-entry-bytes", default_value = TEXT_ARCHIVE_MAX_ENTRY_BYTES)]
    pub archive_max_entry_bytes: String,

    /// 压缩包解压缓存总量上限；支持 K/M/G；必须大于 0
    #[arg(global = true, long = "archive-cache-bytes", default_value = TEXT_ARCHIVE_CACHE_BYTES)]
    pub archive_cache_bytes: String,

    /// 文件夹打包下载的临时 zip 上限；支持 K/M/G；必须大于 0
    #[arg(global = true, long = "folder-zip-max-bytes", default_value = TEXT_FOLDER_ZIP_MAX_BYTES)]
    pub folder_zip_max_bytes: String,

    /// 系统格式化器的输出上限；支持 K/M/G；必须大于 0
    #[arg(global = true, long = "format-max-output-bytes", default_value = TEXT_FORMAT_MAX_OUTPUT_BYTES)]
    pub format_max_output_bytes: String,

    /// 系统格式化器的最大并发数（1–16）
    #[arg(global = true, long = "format-max-concurrency", default_value_t = 2)]
    pub format_max_concurrency: usize,

    /// 同时连接本实例的最大连接数；必须是正整数
    #[arg(global = true, long = "max-connections", default_value_t = DEFAULT_MAX_CONNECTIONS)]
    pub max_connections: u32,

    /// 连接建立后/长连接空闲时等待完整请求头的最大秒数；必须是正整数
    #[arg(global = true, long = "connection-read-timeout", default_value_t = DEFAULT_CONNECTION_READ_TIMEOUT_SECS)]
    pub connection_read_timeout_secs: u32,

    /// 同时进行的压缩包首次解压数量；必须是正整数
    #[arg(global = true, long = "archive-extract-concurrency", default_value_t = DEFAULT_ARCHIVE_EXTRACT_CONCURRENCY)]
    pub archive_extract_concurrency: u32,

    /// 同时进行的全局搜索数量；必须是正整数
    #[arg(global = true, long = "search-concurrency", default_value_t = DEFAULT_SEARCH_CONCURRENCY)]
    pub search_concurrency: u32,

    /// 同时进行的文件夹打包与离线导出数量；必须是正整数
    #[arg(global = true, long = "package-concurrency", default_value_t = DEFAULT_PACKAGE_CONCURRENCY)]
    pub package_concurrency: u32,

    /// 重任务并发满后允许额外排队的请求数；0 表示不排队
    #[arg(global = true, long = "task-queue-limit", default_value_t = DEFAULT_TASK_QUEUE_LIMIT)]
    pub task_queue_limit: u32,

    /// 重任务在队列中最多等待的秒数；0 表示不等待
    #[arg(global = true, long = "task-wait-timeout", default_value_t = DEFAULT_TASK_WAIT_TIMEOUT_SECS)]
    pub task_wait_timeout_secs: u32,

    /// TLS 证书链 PEM 文件；必须与 --tls-key 同时提供，启用后只监听 HTTPS
    #[arg(global = true, long = "tls-cert", value_name = "PEM")]
    pub tls_cert: Option<PathBuf>,

    /// TLS 私钥 PEM 文件；必须与 --tls-cert 同时提供
    #[arg(global = true, long = "tls-key", value_name = "PEM")]
    pub tls_key: Option<PathBuf>,

    /// 把每个请求与耗时打到 stderr，用于诊断样式/导航等客户端问题
    #[arg(global = true, long)]
    pub verbose: bool,
}

/// Single-binary offline read-only directory and workspace browser.
#[derive(Debug, Clone, Parser)]
#[command(
    name = "mirador",
    version,
    about = "单文件离线只读目录与工作区浏览服务器"
)]
pub struct RootCli {
    #[command(subcommand)]
    pub command: Option<Commands>,
}

#[derive(Debug, Clone, PartialEq, Eq, Subcommand)]
pub enum Commands {
    /// 创建或启动一个运行单元（前台运行）
    Run {
        /// 运行单元名
        name: String,
        /// 从已有运行单元复制配置到本次新建的运行单元
        #[arg(long)]
        from: Option<String>,
        #[command(flatten)]
        options: Box<Cli>,
    },
    /// 生成设置页访问链接（10 分钟内有效，可重复打开；保存并重启后失效）
    SettingsLink {
        /// 运行单元名；--global 时不填
        name: Option<String>,
        /// 生成全局设置页链接（不绑定运行单元）
        #[arg(long)]
        global: bool,
        /// 设置页监听地址；默认只监听本机；无界面服务器设为 0.0.0.0（凭链接访问；输出使用本机 IPv4 地址）
        #[arg(long, default_value = "127.0.0.1")]
        host: String,
    },
    /// 列出本机正在运行的 mirador 实例
    Instances {
        /// 以 JSON 输出完整字段（路径不截断，含设置页状态），便于脚本解析
        #[arg(long)]
        json: bool,
    },
    /// 内部：按需运行的设置页服务进程（按运行单元名）
    #[command(hide = true, name = "__settings-serve")]
    SettingsServe {
        unit: String,
        #[arg(long)]
        ready_file: PathBuf,
        #[arg(long, default_value = "127.0.0.1")]
        host: String,
    },
    /// 内部：按需运行的全局设置页服务进程
    #[command(hide = true, name = "__settings-serve-global")]
    SettingsServeGlobal {
        #[arg(long)]
        ready_file: PathBuf,
        #[arg(long, default_value = "127.0.0.1")]
        host: String,
    },
}

impl Cli {
    /// Resolve and validate explicit `--root` values, or the current directory
    /// when no root was passed on the command line.
    pub fn resolve_roots(&self) -> Result<RootSet> {
        if self.root.is_empty() {
            roots::default_root_set().map_err(anyhow::Error::from)
        } else {
            roots::roots_from_cli_values(&self.root).map_err(anyhow::Error::from)
        }
    }

    /// Parse `--max-preview` into bytes. Supports bare bytes, K, M, G (case-insensitive).
    pub fn max_preview_bytes(&self) -> Result<u64> {
        parse_size_for(&self.max_preview, "--max-preview")
    }

    /// Parse `--export-max-bytes` into bytes. Supports bare bytes, K, M, G; 0 = unlimited.
    pub fn export_max_bytes_value(&self) -> Result<u64> {
        parse_size_for(&self.export_max_bytes, "--export-max-bytes")
    }

    /// Parse and validate the resource limits (#207). Unlike `--max-preview`
    /// and `--export-max-*`, zero is rejected instead of meaning unlimited.
    pub fn limits(&self) -> Result<Limits> {
        let limits = Limits {
            archive: ArchiveLimits {
                max_bytes: parse_size_for(&self.archive_max_bytes, "--archive-max-bytes")?,
                max_extracted_bytes: parse_size_for(
                    &self.archive_max_extracted_bytes,
                    "--archive-max-extracted-bytes",
                )?,
                max_entries: self.archive_max_entries,
                max_entry_bytes: parse_size_for(
                    &self.archive_max_entry_bytes,
                    "--archive-max-entry-bytes",
                )?,
                cache_bytes: parse_size_for(&self.archive_cache_bytes, "--archive-cache-bytes")?,
            },
            folder_zip: FolderZipLimits {
                max_bytes: parse_size_for(&self.folder_zip_max_bytes, "--folder-zip-max-bytes")?,
            },
            format: FormatLimits {
                max_output_bytes: parse_size_for(
                    &self.format_max_output_bytes,
                    "--format-max-output-bytes",
                )?,
                max_concurrency: self.format_max_concurrency,
            },
            traffic: TrafficLimits {
                connections: ConnectionLimits {
                    max_connections: self.max_connections,
                    read_timeout_secs: self.connection_read_timeout_secs,
                },
                tasks: TaskLimits {
                    archive_extract_concurrency: self.archive_extract_concurrency,
                    search_concurrency: self.search_concurrency,
                    package_concurrency: self.package_concurrency,
                    queue_limit: self.task_queue_limit,
                    wait_timeout_secs: self.task_wait_timeout_secs,
                },
            },
        };
        limits.validate().map_err(anyhow::Error::msg)?;
        Ok(limits)
    }

    /// TLS needs both certificate and private key; one without the other is an error.
    pub fn tls_files(&self) -> Result<Option<(&Path, &Path)>> {
        match (&self.tls_cert, &self.tls_key) {
            (None, None) => Ok(None),
            (Some(cert), Some(key)) => Ok(Some((cert.as_path(), key.as_path()))),
            _ => bail!(
                "TLS 启动信息不完整：必须同时指定 --tls-cert 和 --tls-key，只提供其中一个无法启动"
            ),
        }
    }
}
