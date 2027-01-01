<!-- 本文件由 `node tests/check-feature-map.mjs --write` 生成，请勿手改。 -->

# 功能目录

本目录是 mirador 的唯一功能台账：每个功能点对应一份规范、一份夹具、一个单元测试组和一条真实二进制/浏览器集成场景。
测试与夹具也按同一「功能大类 → 功能小类 → 功能点」层级组织，详见 [`tests/README.md`](../../tests/README.md)。

共 **97** 个功能点、**22** 个功能小类、**13** 个功能大类。

| 功能大类 | 功能小类数 | 功能点数 |
|---|---:|---:|
| 运行单元与启动（`runtime`） | 2 | 11 |
| 设置页与配置（`settings`） | 2 | 11 |
| 插件与格式化（`plugins`） | 2 | 10 |
| 安全、HTTP 与 HTML（`security`） | 2 | 9 |
| 目录与导航（`browse`） | 3 | 12 |
| Markdown 渲染（`markdown`） | 2 | 7 |
| 源码与文本（`source`） | 1 | 4 |
| 编码检测（`encoding`） | 1 | 2 |
| 压缩包（`archives`） | 1 | 6 |
| 媒体预览（`media`） | 1 | 3 |
| 导出（`export`） | 1 | 5 |
| 界面外壳与交互（`ui`） | 2 | 12 |
| 交付与质量（`delivery`） | 2 | 5 |

## 运行单元与启动（`runtime`）

### CLI 与启动（`cli`）

| 功能点 | 规范 | 夹具 | 单元测试 | 集成测试 |
|---|---|---|---|---|
| **RUN-01** CLI 命令拓扑、默认值与参数校验 | [规范](runtime/cli/RUN-01.md) | [夹具](../../tests/fixtures/runtime/cli/RUN-01) | [单元](../../tests/unit_runtime.rs) | [集成](../../tests/integration/runtime/cli.mjs) |
| **RUN-02** 运行单元命名、目录与配置持久化 | [规范](runtime/cli/RUN-02.md) | [夹具](../../tests/fixtures/runtime/cli/RUN-02) | [单元](../../tests/unit_runtime.rs) | [集成](../../tests/integration/runtime/cli.mjs) |
| **RUN-03** run 启动、同名运行中与停止后重跑 | [规范](runtime/cli/RUN-03.md) | [夹具](../../tests/fixtures/runtime/cli/RUN-03) | [单元](../../tests/unit_runtime.rs) | [集成](../../tests/integration/runtime/cli.mjs) |
| **RUN-04** --from 复制运行单元与托管 TLS | [规范](runtime/cli/RUN-04.md) | [夹具](../../tests/fixtures/runtime/cli/RUN-04) | [单元](../../tests/unit_runtime.rs) | [集成](../../tests/integration/runtime/cli.mjs) |
| **RUN-05** 运行锁、单实例与陈旧运行时清理 | [规范](runtime/cli/RUN-05.md) | [夹具](../../tests/fixtures/runtime/cli/RUN-05) | [单元](../../tests/unit_runtime.rs) | [集成](../../tests/integration/runtime/cli.mjs) |
| **RUN-06** 监听绑定、端口规则与启动校验顺序 | [规范](runtime/cli/RUN-06.md) | [夹具](../../tests/fixtures/runtime/cli/RUN-06) | [单元](../../tests/unit_runtime.rs) | [集成](../../tests/integration/runtime/cli.mjs) |
| **RUN-11** 多根 --root、[roots] 持久化与严格加载 | [规范](runtime/cli/RUN-11.md) | [夹具](../../tests/fixtures/runtime/cli/RUN-11) | [单元](../../tests/unit_runtime.rs) | [集成](../../tests/integration/runtime/cli.mjs) |

### 实例与设置链接（`ops`）

| 功能点 | 规范 | 夹具 | 单元测试 | 集成测试 |
|---|---|---|---|---|
| **RUN-07** settings-link 运行单元链接 | [规范](runtime/ops/RUN-07.md) | [夹具](../../tests/fixtures/runtime/ops/RUN-07) | [单元](../../tests/unit_runtime.rs) | [集成](../../tests/integration/runtime/ops.mjs) |
| **RUN-08** settings-link --global 与全局设置进程 | [规范](runtime/ops/RUN-08.md) | [夹具](../../tests/fixtures/runtime/ops/RUN-08) | [单元](../../tests/unit_runtime.rs) | [集成](../../tests/integration/runtime/ops.mjs) |
| **RUN-09** 设置进程生命周期、会话退出与保存并重启 | [规范](runtime/ops/RUN-09.md) | [夹具](../../tests/fixtures/runtime/ops/RUN-09) | [单元](../../tests/unit_runtime.rs) | [集成](../../tests/integration/runtime/ops.mjs) |
| **RUN-10** instances 输出（TTY/TSV/JSON） | [规范](runtime/ops/RUN-10.md) | [夹具](../../tests/fixtures/runtime/ops/RUN-10) | [单元](../../tests/unit_runtime.rs) | [集成](../../tests/integration/runtime/ops.mjs) |

## 设置页与配置（`settings`）

### 配置持久化（`config`）

| 功能点 | 规范 | 夹具 | 单元测试 | 集成测试 |
|---|---|---|---|---|
| **SET-01** settings.toml 优先级、容错与原子保存 | [规范](settings/config/SET-01.md) | [夹具](../../tests/fixtures/settings/config/SET-01) | [单元](../../tests/unit_settings.rs) | [集成](../../tests/integration/settings/config.mjs) |
| **SET-02** 全局设置保存事务与回滚 | [规范](settings/config/SET-02.md) | [夹具](../../tests/fixtures/settings/config/SET-02) | [单元](../../tests/unit_settings.rs) | [集成](../../tests/integration/settings/config.mjs) |
| **SET-03** plugins.toml 共享、诊断与 revision | [规范](settings/config/SET-03.md) | [夹具](../../tests/fixtures/settings/config/SET-03) | [单元](../../tests/unit_settings.rs) | [集成](../../tests/integration/settings/config.mjs) |

### 设置页与保存（`page`）

| 功能点 | 规范 | 夹具 | 单元测试 | 集成测试 |
|---|---|---|---|---|
| **SET-04** 设置链接交换、会话 Cookie 与 lock/ping | [规范](settings/page/SET-04.md) | [夹具](../../tests/fixtures/settings/page/SET-04) | [单元](../../tests/unit_settings.rs) | [集成](../../tests/integration/settings/page.mjs) |
| **SET-05** 运行单元设置页字段与页面外壳 | [规范](settings/page/SET-05.md) | [夹具](../../tests/fixtures/settings/page/SET-05) | [单元](../../tests/unit_settings.rs) | [集成](../../tests/integration/settings/page.mjs) |
| **SET-06** 全局设置页字段、格式化器与工具上传 | [规范](settings/page/SET-06.md) | [夹具](../../tests/fixtures/settings/page/SET-06) | [单元](../../tests/unit_settings.rs) | [集成](../../tests/integration/settings/page.mjs) |
| **SET-07** 设置表单解析与两端字段校验 | [规范](settings/page/SET-07.md) | [夹具](../../tests/fixtures/settings/page/SET-07) | [单元](../../tests/unit_settings.rs) | [集成](../../tests/integration/settings/page.mjs) |
| **SET-08** 保存确认、revision 冲突、错误恢复与反馈 | [规范](settings/page/SET-08.md) | [夹具](../../tests/fixtures/settings/page/SET-08) | [单元](../../tests/unit_settings.rs) | [集成](../../tests/integration/settings/page.mjs) |
| **SET-09** 设置帮助与折叠 | [规范](settings/page/SET-09.md) | [夹具](../../tests/fixtures/settings/page/SET-09) | [单元](../../tests/unit_settings.rs) | [集成](../../tests/integration/settings/page.mjs) |
| **SET-10** TLS 配置编辑、证书上传与生效 | [规范](settings/page/SET-10.md) | [夹具](../../tests/fixtures/settings/page/SET-10) | [单元](../../tests/unit_settings.rs) | [集成](../../tests/integration/settings/page.mjs) |
| **SET-11** 设置页根列表编辑器与多根运行状态 | [规范](settings/page/SET-11.md) | [夹具](../../tests/fixtures/settings/page/SET-11) | [单元](../../tests/unit_settings.rs) | [集成](../../tests/integration/settings/page.mjs) |

## 插件与格式化（`plugins`）

### 插件宿主（`host`）

| 功能点 | 规范 | 夹具 | 单元测试 | 集成测试 |
|---|---|---|---|---|
| **PLG-01** 插件宿主组合、依赖、Effect 回滚与状态机 | [规范](plugins/host/PLG-01.md) | [夹具](../../tests/fixtures/plugins/host/PLG-01) | [单元](../../tests/unit_plugins.rs) | [集成](../../tests/integration/plugins/host.mjs) |
| **PLG-02** 核心能力与格式化器贡献、禁用回退 | [规范](plugins/host/PLG-02.md) | [夹具](../../tests/fixtures/plugins/host/PLG-02) | [单元](../../tests/unit_plugins.rs) | [集成](../../tests/integration/plugins/host.mjs) |
| **PLG-03** 系统工具探测、外部 manifest 与插件目录 | [规范](plugins/host/PLG-03.md) | [夹具](../../tests/fixtures/plugins/host/PLG-03) | [单元](../../tests/unit_plugins.rs) | [集成](../../tests/integration/plugins/host.mjs) |
| **PLG-04** 插件开关、作用域、设置页卡片与诊断 | [规范](plugins/host/PLG-04.md) | [夹具](../../tests/fixtures/plugins/host/PLG-04) | [单元](../../tests/unit_plugins.rs) | [集成](../../tests/integration/plugins/host.mjs) |

### 临时格式化（`format`）

| 功能点 | 规范 | 夹具 | 单元测试 | 集成测试 |
|---|---|---|---|---|
| **PLG-05** 格式化提供者、优先级与候选链 | [规范](plugins/format/PLG-05.md) | [夹具](../../tests/fixtures/plugins/format/PLG-05) | [单元](../../tests/unit_plugins.rs) | [集成](../../tests/integration/plugins/format.mjs) |
| **PLG-06** 源码页格式化入口与临时格式化 UI | [规范](plugins/format/PLG-06.md) | [夹具](../../tests/fixtures/plugins/format/PLG-06) | [单元](../../tests/unit_plugins.rs) | [集成](../../tests/integration/plugins/format.mjs) |
| **PLG-07** /_format 契约、系统格式化与错误分类 | [规范](plugins/format/PLG-07.md) | [夹具](../../tests/fixtures/plugins/format/PLG-07) | [单元](../../tests/unit_plugins.rs) | [集成](../../tests/integration/plugins/format.mjs) |
| **PLG-08** Prettier Worker、Java 与语言覆盖 | [规范](plugins/format/PLG-08.md) | [夹具](../../tests/fixtures/plugins/format/PLG-08) | [单元](../../tests/unit_plugins.rs) | [集成](../../tests/integration/plugins/format.mjs) |
| **PLG-09** 内容保持门、保守兜底与失败恢复 | [规范](plugins/format/PLG-09.md) | [夹具](../../tests/fixtures/plugins/format/PLG-09) | [单元](../../tests/unit_plugins.rs) | [集成](../../tests/integration/plugins/format.mjs) |
| **PLG-10** 格式化输出、并发、超时与上传限制 | [规范](plugins/format/PLG-10.md) | [夹具](../../tests/fixtures/plugins/format/PLG-10) | [单元](../../tests/unit_plugins.rs) | [集成](../../tests/integration/plugins/format.mjs) |

## 安全、HTTP 与 HTML（`security`）

### 边界与响应安全（`boundary`）

| 功能点 | 规范 | 夹具 | 单元测试 | 集成测试 |
|---|---|---|---|---|
| **SEC-03** CSP、nonce 与安全响应头 | [规范](security/boundary/SEC-03.md) | [夹具](../../tests/fixtures/security/boundary/SEC-03) | [单元](../../tests/unit_security.rs) | [集成](../../tests/integration/security/boundary.mjs) |
| **SEC-04** 路径归一化、符号链接与特殊文件 | [规范](security/boundary/SEC-04.md) | [夹具](../../tests/fixtures/security/boundary/SEC-04) | [单元](../../tests/unit_security.rs) | [集成](../../tests/integration/security/boundary.mjs) |
| **SEC-05** 内部 URL 标记与真实文件优先 | [规范](security/boundary/SEC-05.md) | [夹具](../../tests/fixtures/security/boundary/SEC-05) | [单元](../../tests/unit_security.rs) | [集成](../../tests/integration/security/boundary.mjs) |
| **SEC-10** 多根前缀路由、根名解析与跨根隔离 | [规范](security/boundary/SEC-10.md) | [夹具](../../tests/fixtures/security/boundary/SEC-10) | [单元](../../tests/unit_security.rs) | [集成](../../tests/integration/security/boundary.mjs) |

### HTTP 与 HTML（`http`）

| 功能点 | 规范 | 夹具 | 单元测试 | 集成测试 |
|---|---|---|---|---|
| **SEC-06** HTML/XHTML 顶层、源码、下载与同源交付 | [规范](security/http/SEC-06.md) | [夹具](../../tests/fixtures/security/http/SEC-06) | [单元](../../tests/unit_security.rs) | [集成](../../tests/integration/security/http.mjs) |
| **SEC-07** 子资源 MIME、SVG sandbox 与安全响应头 | [规范](security/http/SEC-07.md) | [夹具](../../tests/fixtures/security/http/SEC-07) | [单元](../../tests/unit_security.rs) | [集成](../../tests/integration/security/http.mjs) |
| **SEC-08** 路由方法、错误页、状态码、缓存与压缩 | [规范](security/http/SEC-08.md) | [夹具](../../tests/fixtures/security/http/SEC-08) | [单元](../../tests/unit_security.rs) | [集成](../../tests/integration/security/http.mjs) |
| **SEC-09** TLS 服务、Secure Cookie 与同端口 308 | [规范](security/http/SEC-09.md) | [夹具](../../tests/fixtures/security/http/SEC-09) | [单元](../../tests/unit_security.rs) | [集成](../../tests/integration/security/http.mjs) |
| **SEC-11** 连接保护与重任务并发 | [规范](security/http/SEC-11.md) | [夹具](../../tests/fixtures/security/http/SEC-11) | [单元](../../tests/unit_security.rs) | [集成](../../tests/integration/security/http.mjs) |

## 目录与导航（`browse`）

### 目录浏览（`directory`）

| 功能点 | 规范 | 夹具 | 单元测试 | 集成测试 |
|---|---|---|---|---|
| **BRW-01** 目录列表、排序与行布局 | [规范](browse/directory/BRW-01.md) | [夹具](../../tests/fixtures/browse/directory/BRW-01) | [单元](../../tests/unit_browse.rs) | [集成](../../tests/integration/browse/directory.mjs) |
| **BRW-02** 目录行交互、更多菜单与文件图标 | [规范](browse/directory/BRW-02.md) | [夹具](../../tests/fixtures/browse/directory/BRW-02) | [单元](../../tests/unit_browse.rs) | [集成](../../tests/integration/browse/directory.mjs) |
| **BRW-03** 空目录四态与读取边界 | [规范](browse/directory/BRW-03.md) | [夹具](../../tests/fixtures/browse/directory/BRW-03) | [单元](../../tests/unit_browse.rs) | [集成](../../tests/integration/browse/directory.mjs) |
| **BRW-04** 面包屑与返回原行定位 | [规范](browse/directory/BRW-04.md) | [夹具](../../tests/fixtures/browse/directory/BRW-04) | [单元](../../tests/unit_browse.rs) | [集成](../../tests/integration/browse/directory.mjs) |
| **BRW-05** 文件夹打包下载与 token | [规范](browse/directory/BRW-05.md) | [夹具](../../tests/fixtures/browse/directory/BRW-05) | [单元](../../tests/unit_browse.rs) | [集成](../../tests/integration/browse/directory.mjs) |
| **BRW-06** 目录/文件路由、MIME 与下载 | [规范](browse/directory/BRW-06.md) | [夹具](../../tests/fixtures/browse/directory/BRW-06) | [单元](../../tests/unit_browse.rs) | [集成](../../tests/integration/browse/directory.mjs) |
| **BRW-09** 多根 URL 前缀、面包屑与导航 | [规范](browse/directory/BRW-09.md) | [夹具](../../tests/fixtures/browse/directory/BRW-09) | [单元](../../tests/unit_browse.rs) | [集成](../../tests/integration/browse/directory.mjs) |

### 全站导航（`nav`）

| 功能点 | 规范 | 夹具 | 单元测试 | 集成测试 |
|---|---|---|---|---|
| **BRW-07** 导航分层预载、脊柱与安全校验 | [规范](browse/nav/BRW-07.md) | [夹具](../../tests/fixtures/browse/nav/BRW-07) | [单元](../../tests/unit_browse.rs) | [集成](../../tests/integration/browse/nav.mjs) |
| **BRW-08** 导航交互、缓存、懒加载与容错 | [规范](browse/nav/BRW-08.md) | [夹具](../../tests/fixtures/browse/nav/BRW-08) | [单元](../../tests/unit_browse.rs) | [集成](../../tests/integration/browse/nav.mjs) |

### 全局搜索（`search`）

| 功能点 | 规范 | 夹具 | 单元测试 | 集成测试 |
|---|---|---|---|---|
| **BRW-10** 全局搜索 | [规范](browse/search/BRW-10.md) | [夹具](../../tests/fixtures/browse/search/BRW-10) | [单元](../../tests/unit_browse.rs) | [集成](../../tests/integration/browse/search.mjs) |
| **BRW-11** 搜索目录名 | [规范](browse/search/BRW-11.md) | [夹具](../../tests/fixtures/browse/search/BRW-11) | [单元](../../tests/unit_browse.rs) | [集成](../../tests/integration/browse/search.mjs) |
| **BRW-12** 搜索范围：名称 / 内容 | [规范](browse/search/BRW-12.md) | [夹具](../../tests/fixtures/browse/search/BRW-12) | [单元](../../tests/unit_browse.rs) | [集成](../../tests/integration/browse/search.mjs) |

## Markdown 渲染（`markdown`）

### 渲染语义（`render`）

| 功能点 | 规范 | 夹具 | 单元测试 | 集成测试 |
|---|---|---|---|---|
| **MD-01** CommonMark 基础语义与代码/列表/引用 | [规范](markdown/render/MD-01.md) | [夹具](../../tests/fixtures/markdown/render/MD-01) | [单元](../../tests/unit_markdown.rs) | [集成](../../tests/integration/markdown/render.mjs) |
| **MD-02** 表格、删除线、任务、脚注、告警、定义、emoji/上下标/高亮/数学 | [规范](markdown/render/MD-02.md) | [夹具](../../tests/fixtures/markdown/render/MD-02) | [单元](../../tests/unit_markdown.rs) | [集成](../../tests/integration/markdown/render.mjs) |
| **MD-03** 链接/图片 URL 重写、协议白名单与自动链接 | [规范](markdown/render/MD-03.md) | [夹具](../../tests/fixtures/markdown/render/MD-03) | [单元](../../tests/unit_markdown.rs) | [集成](../../tests/integration/markdown/render.mjs) |
| **MD-04** 裸 HTML 透传、标题锚点、front matter 与扩展名 | [规范](markdown/render/MD-04.md) | [夹具](../../tests/fixtures/markdown/render/MD-04) | [单元](../../tests/unit_markdown.rs) | [集成](../../tests/integration/markdown/render.mjs) |

### 文档页（`document`）

| 功能点 | 规范 | 夹具 | 单元测试 | 集成测试 |
|---|---|---|---|---|
| **MD-05** 文档页布局、代码条与图片放大 | [规范](markdown/document/MD-05.md) | [夹具](../../tests/fixtures/markdown/document/MD-05) | [单元](../../tests/unit_markdown.rs) | [集成](../../tests/integration/markdown/document.mjs) |
| **MD-06** 文档行定位与行锚点 | [规范](markdown/document/MD-06.md) | [夹具](../../tests/fixtures/markdown/document/MD-06) | [单元](../../tests/unit_markdown.rs) | [集成](../../tests/integration/markdown/document.mjs) |
| **MD-07** 大 Markdown 轻量源码 | [规范](markdown/document/MD-07.md) | [夹具](../../tests/fixtures/markdown/document/MD-07) | [单元](../../tests/unit_markdown.rs) | [集成](../../tests/integration/markdown/document.mjs) |

## 源码与文本（`source`）

### 源码页（`view`）

| 功能点 | 规范 | 夹具 | 单元测试 | 集成测试 |
|---|---|---|---|---|
| **SRC-01** 源码页入口、页头、操作与行号/行锚点 | [规范](source/view/SRC-01.md) | [夹具](../../tests/fixtures/source/view/SRC-01) | [单元](../../tests/unit_source.rs) | [集成](../../tests/integration/source/view.mjs) |
| **SRC-02** 大文件分块、Worker 高亮与软换行 | [规范](source/view/SRC-02.md) | [夹具](../../tests/fixtures/source/view/SRC-02) | [单元](../../tests/unit_source.rs) | [集成](../../tests/integration/source/view.mjs) |
| **SRC-03** 超大文件轻量模式 | [规范](source/view/SRC-03.md) | [夹具](../../tests/fixtures/source/view/SRC-03) | [单元](../../tests/unit_source.rs) | [集成](../../tests/integration/source/view.mjs) |
| **SRC-04** 查找、复制、下载、minimap 与滚动条 | [规范](source/view/SRC-04.md) | [夹具](../../tests/fixtures/source/view/SRC-04) | [单元](../../tests/unit_source.rs) | [集成](../../tests/integration/source/view.mjs) |

## 编码检测（`encoding`）

### 检测与消费（`detect`）

| 功能点 | 规范 | 夹具 | 单元测试 | 集成测试 |
|---|---|---|---|---|
| **ENC-01** 编码检测顺序、解码、标签与预览 | [规范](encoding/detect/ENC-01.md) | [夹具](../../tests/fixtures/encoding/detect/ENC-01) | [单元](../../tests/unit_encoding.rs) | [集成](../../tests/integration/encoding/detect.mjs) |
| **ENC-02** raw/下载/子资源 charset 与二进制嗅探 | [规范](encoding/detect/ENC-02.md) | [夹具](../../tests/fixtures/encoding/detect/ENC-02) | [单元](../../tests/unit_encoding.rs) | [集成](../../tests/integration/encoding/detect.mjs) |

## 压缩包（`archives`）

### 压缩包浏览（`browse`）

| 功能点 | 规范 | 夹具 | 单元测试 | 集成测试 |
|---|---|---|---|---|
| **ARC-01** 格式识别、虚拟路径、目录与下载 | [规范](archives/browse/ARC-01.md) | [夹具](../../tests/fixtures/archives/browse/ARC-01) | [单元](../../tests/unit_archives.rs) | [集成](../../tests/integration/archives/browse.mjs) |
| **ARC-02** 嵌套深度、惰性展开与页面提示 | [规范](archives/browse/ARC-02.md) | [夹具](../../tests/fixtures/archives/browse/ARC-02) | [单元](../../tests/unit_archives.rs) | [集成](../../tests/integration/archives/browse.mjs) |
| **ARC-03** 安全、预算、解压缓存与错误分类 | [规范](archives/browse/ARC-03.md) | [夹具](../../tests/fixtures/archives/browse/ARC-03) | [单元](../../tests/unit_archives.rs) | [集成](../../tests/integration/archives/browse.mjs) |
| **ARC-04** 链接、特殊条目与根内边界 | [规范](archives/browse/ARC-04.md) | [夹具](../../tests/fixtures/archives/browse/ARC-04) | [单元](../../tests/unit_archives.rs) | [集成](../../tests/integration/archives/browse.mjs) |
| **ARC-05** 加密压缩包、密码弹窗与解锁会话 | [规范](archives/browse/ARC-05.md) | [夹具](../../tests/fixtures/archives/browse/ARC-05) | [单元](../../tests/unit_archives.rs) | [集成](../../tests/integration/archives/browse.mjs) |
| **ARC-06** 压缩包内预览、导航边界与文件夹打包 | [规范](archives/browse/ARC-06.md) | [夹具](../../tests/fixtures/archives/browse/ARC-06) | [单元](../../tests/unit_archives.rs) | [集成](../../tests/integration/archives/browse.mjs) |

## 媒体预览（`media`）

### 媒体预览（`preview`）

| 功能点 | 规范 | 夹具 | 单元测试 | 集成测试 |
|---|---|---|---|---|
| **MED-01** 媒体识别、原字节、MIME 与安全边界 | [规范](media/preview/MED-01.md) | [夹具](../../tests/fixtures/media/preview/MED-01) | [单元](../../tests/unit_media.rs) | [集成](../../tests/integration/media/preview.mjs) |
| **MED-02** 媒体预览、目录播放列表与图片/音视频控制 | [规范](media/preview/MED-02.md) | [夹具](../../tests/fixtures/media/preview/MED-02) | [单元](../../tests/unit_media.rs) | [集成](../../tests/integration/media/preview.mjs) |
| **MED-03** 键盘、焦点、全屏、关闭动画与减动效 | [规范](media/preview/MED-03.md) | [夹具](../../tests/fixtures/media/preview/MED-03) | [单元](../../tests/unit_media.rs) | [集成](../../tests/integration/media/preview.mjs) |

## 导出（`export`）

### 浏览器导出（`web`）

| 功能点 | 规范 | 夹具 | 单元测试 | 集成测试 |
|---|---|---|---|---|
| **EXP-01** 导出入口、按钮、菜单与权限 | [规范](export/web/EXP-01.md) | [夹具](../../tests/fixtures/export/web/EXP-01) | [单元](../../tests/unit_export.rs) | [集成](../../tests/integration/export/web.mjs) |
| **EXP-02** PNG/PDF 导出与打印样式 | [规范](export/web/EXP-02.md) | [夹具](../../tests/fixtures/export/web/EXP-02) | [单元](../../tests/unit_export.rs) | [集成](../../tests/integration/export/web.mjs) |
| **EXP-03** 单文件 HTML：资源内嵌、主题字体与离线运行 | [规范](export/web/EXP-03.md) | [夹具](../../tests/fixtures/export/web/EXP-03) | [单元](../../tests/unit_export.rs) | [集成](../../tests/integration/export/web.mjs) |
| **EXP-04** 单文件 HTML：链接文档递归、部分确认与复制反馈 | [规范](export/web/EXP-04.md) | [夹具](../../tests/fixtures/export/web/EXP-04) | [单元](../../tests/unit_export.rs) | [集成](../../tests/integration/export/web.mjs) |
| **EXP-05** 离线包导出、token 与安全边界 | [规范](export/web/EXP-05.md) | [夹具](../../tests/fixtures/export/web/EXP-05) | [单元](../../tests/unit_export.rs) | [集成](../../tests/integration/export/web.mjs) |

## 界面外壳与交互（`ui`）

### 外壳与主题（`shell`）

| 功能点 | 规范 | 夹具 | 单元测试 | 集成测试 |
|---|---|---|---|---|
| **UI-01** 页面外壳、顶栏、面包屑、主岛与 PageHead | [规范](ui/shell/UI-01.md) | [夹具](../../tests/fixtures/ui/shell/UI-01) | [单元](../../tests/unit_ui.rs) | [集成](../../tests/integration/ui/shell.mjs) |
| **UI-02** 响应式断点、移动折叠与触屏 | [规范](ui/shell/UI-02.md) | [夹具](../../tests/fixtures/ui/shell/UI-02) | [单元](../../tests/unit_ui.rs) | [集成](../../tests/integration/ui/shell.mjs) |
| **UI-03** 固定主岛、内部滚动、自定义滚动条与回顶 | [规范](ui/shell/UI-03.md) | [夹具](../../tests/fixtures/ui/shell/UI-03) | [单元](../../tests/unit_ui.rs) | [集成](../../tests/integration/ui/shell.mjs) |
| **UI-04** 主题、六色板与外观浮层 | [规范](ui/shell/UI-04.md) | [夹具](../../tests/fixtures/ui/shell/UI-04) | [单元](../../tests/unit_ui.rs) | [集成](../../tests/integration/ui/shell.mjs) |
| **UI-05** TOC 三形态、scroll-spy 与细轨 | [规范](ui/shell/UI-05.md) | [夹具](../../tests/fixtures/ui/shell/UI-05) | [单元](../../tests/unit_ui.rs) | [集成](../../tests/integration/ui/shell.mjs) |
| **UI-13** 多根选择页、响应式断点与完整根名提示 | [规范](ui/shell/UI-13.md) | [夹具](../../tests/fixtures/ui/shell/UI-13) | [单元](../../tests/unit_ui.rs) | [集成](../../tests/integration/ui/shell.mjs) |

### 交互（`interaction`）

| 功能点 | 规范 | 夹具 | 单元测试 | 集成测试 |
|---|---|---|---|---|
| **UI-06** 导航浮层、更多/信息菜单、层叠与焦点 | [规范](ui/interaction/UI-06.md) | [夹具](../../tests/fixtures/ui/interaction/UI-06) | [单元](../../tests/unit_ui.rs) | [集成](../../tests/integration/ui/interaction.mjs) |
| **UI-07** Loading 遮罩、场景、生命周期与导航 loading | [规范](ui/interaction/UI-07.md) | [夹具](../../tests/fixtures/ui/interaction/UI-07) | [单元](../../tests/unit_ui.rs) | [集成](../../tests/integration/ui/interaction.mjs) |
| **UI-09** 可访问性、键盘、减少动态效果与打印 | [规范](ui/interaction/UI-09.md) | [夹具](../../tests/fixtures/ui/interaction/UI-09) | [单元](../../tests/unit_ui.rs) | [集成](../../tests/integration/ui/interaction.mjs) |
| **UI-10** 字体、图标、资产按需加载、压缩与零外链 | [规范](ui/interaction/UI-10.md) | [夹具](../../tests/fixtures/ui/interaction/UI-10) | [单元](../../tests/unit_ui.rs) | [集成](../../tests/integration/ui/interaction.mjs) |
| **UI-11** 文案与信息架构 | [规范](ui/interaction/UI-11.md) | [夹具](../../tests/fixtures/ui/interaction/UI-11) | [单元](../../tests/unit_ui.rs) | [集成](../../tests/integration/ui/interaction.mjs) |
| **UI-12** 前端应用壳、客户端路由与首访加载 | [规范](ui/interaction/UI-12.md) | [夹具](../../tests/fixtures/ui/interaction/UI-12) | [单元](../../tests/unit_ui.rs) | [集成](../../tests/integration/ui/interaction.mjs) |

## 交付与质量（`delivery`）

### 构建与交付（`build`）

| 功能点 | 规范 | 夹具 | 单元测试 | 集成测试 |
|---|---|---|---|---|
| **DLV-01** 构建、预构建与单文件离线资源 | [规范](delivery/build/DLV-01.md) | [夹具](../../tests/fixtures/delivery/build/DLV-01) | [单元](../../tests/unit_delivery.rs) | [集成](../../tests/integration/delivery/build.mjs) |
| **DLV-02** 工具链固定、CI 矩阵与发布/产物冒烟 | [规范](delivery/build/DLV-02.md) | [夹具](../../tests/fixtures/delivery/build/DLV-02) | [单元](../../tests/unit_delivery.rs) | [集成](../../tests/integration/delivery/build.mjs) |
| **DLV-03** Chromium 111 基线与 CSS/JS 静态检查 | [规范](delivery/build/DLV-03.md) | [夹具](../../tests/fixtures/delivery/build/DLV-03) | [单元](../../tests/unit_delivery.rs) | [集成](../../tests/integration/delivery/build.mjs) |

### 质量门禁（`quality`）

| 功能点 | 规范 | 夹具 | 单元测试 | 集成测试 |
|---|---|---|---|---|
| **DLV-04** 工程门禁与依赖审计 | [规范](delivery/quality/DLV-04.md) | [夹具](../../tests/fixtures/delivery/quality/DLV-04) | [单元](../../tests/unit_delivery.rs) | [集成](../../tests/integration/delivery/quality.mjs) |
| **DLV-05** 性能预算与测试基础设施 | [规范](delivery/quality/DLV-05.md) | [夹具](../../tests/fixtures/delivery/quality/DLV-05) | [单元](../../tests/unit_delivery.rs) | [集成](../../tests/integration/delivery/quality.mjs) |

