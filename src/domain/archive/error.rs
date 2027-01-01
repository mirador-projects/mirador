//! Archive failure classification and user-facing error copy.

use std::fmt;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ArchiveErrorKind {
    Other,
    TooLarge,
    /// The archive has encrypted entries and no usable password was supplied.
    /// Callers turn this into a password prompt instead of an error page.
    PasswordRequired,
    /// The supplied password did not decrypt the archive (or the encrypted
    /// data is damaged; the two cases are indistinguishable for AES/ZipCrypto).
    BadPassword,
    /// Reading an entry's payload failed (for example a corrupt/underdeclared
    /// stream). Only this kind may be reinterpreted as a bad password for an
    /// encrypted archive; path-safety and write failures keep `Other`.
    EntryRead,
}

#[derive(Debug, Clone)]
pub struct ArchiveError {
    pub message: String,
    pub kind: ArchiveErrorKind,
    /// True when `message` embeds a decoder's raw error text (which may contain
    /// absolute temp paths or crafted entry names). `copy()` never echoes it.
    raw_decoder: bool,
}

impl ArchiveError {
    pub(crate) fn new(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            kind: ArchiveErrorKind::Other,
            raw_decoder: false,
        }
    }

    pub(crate) fn too_large(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            kind: ArchiveErrorKind::TooLarge,
            raw_decoder: false,
        }
    }

    pub(crate) fn password_required() -> Self {
        Self {
            message: "压缩包已加密，需要输入密码".to_string(),
            kind: ArchiveErrorKind::PasswordRequired,
            raw_decoder: false,
        }
    }

    pub(crate) fn bad_password() -> Self {
        Self {
            message: "密码不正确，或加密数据已损坏，请重试".to_string(),
            kind: ArchiveErrorKind::BadPassword,
            raw_decoder: false,
        }
    }

    pub(crate) fn entry_read(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            kind: ArchiveErrorKind::EntryRead,
            raw_decoder: false,
        }
    }

    /// A raw decoder failure kept for diagnostics; user-facing `copy()` never
    /// repeats its text.
    pub(crate) fn decoder(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            kind: ArchiveErrorKind::Other,
            raw_decoder: true,
        }
    }

    pub fn is_too_large(&self) -> bool {
        self.kind == ArchiveErrorKind::TooLarge
    }
}

impl fmt::Display for ArchiveError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for ArchiveError {}

/// User-facing copy for an archive failure: a short heading, an explanation,
/// and one actionable next step. Raw library stderr never appears here.
#[derive(Debug, Clone)]
pub struct ArchiveErrorCopy {
    pub title: &'static str,
    pub message: String,
    pub advice: &'static str,
}

impl ArchiveError {
    pub fn copy(&self) -> ArchiveErrorCopy {
        let message = self.message.as_str();
        let lower = message.to_ascii_lowercase();
        let raw_decoder = self.raw_decoder;
        let entry_read = self.kind == ArchiveErrorKind::EntryRead;
        let memory_limit = !raw_decoder
            && !entry_read
            && (lower.contains("mem_limit") || message.contains("内存超过"));
        // Budget errors are typed (`TooLarge`); memory-limit errors are the
        // decoder's memory diagnostics. Never infer a budget from arbitrary
        // decoder text: a crafted entry name could contain "超过"/"上限" and
        // make a raw decoder error (including temp paths) look like a limit.
        let is_limit = self.kind == ArchiveErrorKind::TooLarge || memory_limit;
        if is_limit {
            let detail = if memory_limit {
                "压缩包解压所需的内存超过了当前限制。".to_string()
            } else {
                self.message.clone()
            };
            return ArchiveErrorCopy {
                title: "压缩包超出资源限制",
                message: detail,
                advice: "请换一个更小的压缩包，或在设置页「资源限制」调高上限。",
            };
        }
        if self.kind == ArchiveErrorKind::BadPassword {
            return ArchiveErrorCopy {
                title: "密码不正确",
                message: "密码不正确，或加密数据已损坏。".to_string(),
                advice: "请重新输入密码；如果仍然失败，压缩包可能已经损坏。",
            };
        }
        if lower.contains("multi-disk") || message.contains("多卷") || message.contains("分卷")
        {
            return ArchiveErrorCopy {
                title: "暂不支持分卷压缩包",
                message: "这个压缩包由多个分卷组成，当前只能预览单个完整压缩包。".to_string(),
                advice: "请将全部分卷合并为一个完整压缩包后再打开。",
            };
        }
        if !raw_decoder
            && !entry_read
            && (message.contains("越界路径")
                || message.contains("非法路径")
                || message.contains("空路径")
                || message.contains("重复路径")
                || message.contains("经过软链接的路径"))
        {
            return ArchiveErrorCopy {
                title: "压缩包内路径不安全",
                message: self.message.clone(),
                advice: "请确认压缩包来源，或重新打包后再试。",
            };
        }
        if lower.contains("unsupported")
            || lower.contains("not supported")
            || message.contains("不支持")
        {
            return ArchiveErrorCopy {
                title: "暂不支持这种压缩格式",
                message: "这个压缩包使用了当前不支持的格式或压缩方式。".to_string(),
                advice: "请改用 ZIP、tar 或 7z 格式后重试。",
            };
        }
        if lower.contains("invalid")
            || lower.contains("corrupt")
            || lower.contains("unexpected eof")
            || lower.contains("failed to fill")
            || lower.contains("truncated")
            || message.contains("格式错误")
            || message.contains("无法解析")
        {
            return ArchiveErrorCopy {
                title: "压缩包已损坏或不完整",
                message: "压缩包的目录或数据不完整，无法读取。".to_string(),
                advice: "请重新下载或重新打包后再试。",
            };
        }
        ArchiveErrorCopy {
            title: "无法预览压缩包",
            message: "解压或读取这个压缩包时遇到了问题。".to_string(),
            advice: "请确认压缩包可以正常打开；如果问题持续，请重新打包后再试。",
        }
    }
}
