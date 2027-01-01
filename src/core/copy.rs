//! Shared product copy and error-message constants (single source for backend
//! responses; wire strings must stay byte-identical to the previous literals).

pub const FILE_NOT_FOUND_MESSAGE: &str = "这个文件不存在，或已被移动";
pub const PAGE_NOT_FOUND: &str = "页面不存在";
pub const RUN_PORT_RANGE_MESSAGE: &str = "监听端口必须是 1–65535 的整数";
pub const BUSY_TITLE: &str = "当前操作较多";
pub const BUSY_MESSAGE: &str = "正在处理的任务已满，请稍后重试。";
pub const BUSY_ADVICE: &str = "稍等几秒后再试。";
pub const BUSY_PACKAGE_ERROR: &str = "当前操作较多，请稍后重试。";
pub const BUSY_SEARCH_ERROR: &str = "busy";
pub const RETRY_AFTER_SECS: &str = "2";
pub const ERROR_TITLE_DEFAULT: &str = "请求无法处理";
