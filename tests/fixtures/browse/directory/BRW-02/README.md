# BRW-02 · 目录行交互、更多菜单与文件图标

本夹具提供多种文件类型与媒体行，用于验证整行点击、行操作槽位、更多菜单、文件图标与文件元数据。

## 覆盖内容

- 文件图标：`a.md`、`sample.rs`、`sub/index.html`、`sub/page.xhtml`、`sub/style.css`、`Dockerfile`、`Makefile`、`sample.pdf`、`pixel.png`（媒体图片）、`unknown.xyz`（回退 `draft`）、`README`（无扩展名文本）、`UPPER.MD`（大小写）、`图标 文件.md`（中文与空格）、`.env`（隐藏配置图标）、`icons/` 样例目录。
- 行操作：HTML/XHTML 行固定两个内联槽位（`?raw=1` 源码 + `?download=1` 下载）；普通文本/二进制/媒体行只有一个下载槽位；目录行只有始终可用的 `?download=zip`；媒体行带 `data-media`，没有 `?raw=1` 入口。
- 行点击：点击图标、名称、大小/时间元数据或行空白跟随 `.nm`；点击行操作、下载、源码、更多按钮不触发行导航；媒体行（`pixel.png`/`clip.mp4`/`tone.wav`/`wide.png`）点击打开媒体查看器；文本选择、修饰键与中键不触发行导航。
- 媒体播放列表顺序跟随 DOM：名称降序排序后，媒体查看器的计数与上一张/下一张顺序随之改变。
- 页头与行内更多菜单：桌面/移动端页头折叠后的真实下载项延迟 650ms 关闭、Esc 关闭、外点关闭；行内菜单通过临时注入第三个操作触发（默认模板最多 2 个操作，行内“更多”保持隐藏）。`more.ts` 打开菜单时会清除内层 `.page-actions` 的 `hidden`，因此注入第 3 项后菜单条目正常可见可点（集成断言 `.page-actions` 可见、两项宽度 >0、面板高度 >20px）；这是现行行为，规范分支矩阵与集成断言一致。
- 文件元数据：行内大小/时间；文件源码页的 kind、大小、编码、行数与时间芯片，以及窄屏「文件信息」菜单。

## 动态生成内容

- 第三个行操作（用于触发 >2 项进更多菜单）在浏览器场景中注入；`export-png` 保持打开用注入的临时 `#export-png` 动作验证；真实导出流程见「已知边界」。
- 图标 40 项的完整映射由 Rust 单元测试用 `file_icons` 公开 API 验证，不需要在仓库放入 40 个文件。
- 音频/视频/图片/PDF 小样例（`pixel.png`、`wide.png`、`clip.mp4`、`tone.wav`、`sample.pdf`）随本夹具 `root/` 提供，不依赖其他功能点的夹具路径。

## 运行

```bash
cargo test --test unit_browse directory::brw_02_row_actions_icons
node tests/run-feature.mjs BRW-02
```

规范：[`docs/features/browse/directory/BRW-02.md`](../../../../../docs/features/browse/directory/BRW-02.md)。
