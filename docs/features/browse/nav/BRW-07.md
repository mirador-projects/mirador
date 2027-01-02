---
id: BRW-07
fixture: tests/fixtures/browse/nav/BRW-07
unit: tests/unit_browse.rs::nav::brw_07_nav_payload_security
integration: tests/integration/browse/nav.mjs
---

# BRW-07 导航分层预载、脊柱与安全校验

## 行为

`GET /_nav?__mirador=nav` 是固定内置能力（无能力开关）；面包屑仍由核心导航提供。正常调用返回 `application/json` 的 `{root, partial, tree}`，`Cache-Control: no-store`（无 `X-Content-Type-Options`，见行为边界）。节点为 `{name, path, type, href?, file_kind?, loading_scene?, media?, children?}`：目录节点 `type="dir"` 无 `href/file_kind/loading_scene/media`；文件节点 `type="file"` 带 `href`；`children` 缺失表示“尚未加载”，`children: []` 表示已加载的空目录，二者严格区分。`root` 为 root 目录基名（缺失 `docs`）。

预载与排序：
- 根请求预载 3 层：root 子项（层 1）→ 其目录子项（层 2）→ 再下一层目录以占位节点出现（无 `children`）；层 4 不出现。
- 目录优先、文件跟随，组内按名称小写升序；默认不按名称过滤任何真实条目：隐藏目录/文件（`.env` 等）、`SKIP_DIRS` 名称（`node_modules` 等）与 `.DS_Store` 都正常出现；符号链接（文件或目录）与 FIFO/socket 等非真实目录条目以 `type="file"` 节点列出（不展开、不跟随链接目录），保留 `file_kind` 与 `media`，但不设 `loading_scene`（与目录行一致）。
- 文件 `file_kind`：`md/markdown`→`doc`；图片→`image`；`pdf`→`pdf`；文本扩展名/特殊文本名（含 `html`/`xhtml`/`Dockerfile`/`.env`）→`text`；其余→`binary`。真实普通文件的 `loading_scene` 按文件类型固定决定：归档文件为 `extract`；HTML/XHTML、`doc`、`text`/`image`/`pdf` 与支持媒体扩展名（视频/音频，即使 `file_kind=binary`）为 `preview`；其余二进制无 `loading_scene`。符号链接与特殊文件节点不设 `loading_scene`。`media` 使用 `media_files::media_open_kind`，始终在支持媒体与不支持媒体类文件节点输出：图片→`image`，视频→`video`，音频→`audio`；Binary 类且扩展 MIME 为 image/audio/video 的媒体类扩展（`tif/tiff/heic/heif/jfif`、`m4b/wma/aif/aiff/mid/midi`、`avi/mkv/wmv/flv/mpg/mpeg/mpe/3gp`）→`unsupported`；其他文件与目录省略该字段。`unsupported` 只是查看器入口标记：`file_kind` 仍为 `binary`，且与普通二进制一样不设 `loading_scene`；文本类型 `.ts`/`.mts`（`mime_guess` 映射为视频 MIME）仍是 `text`/`preview` 且无 `media`。
- `active=<path>` 生成当前路径脊柱：`nav_path_parts(raw)` 接受隐藏目录与隐藏文件段（如 `…/.env`、`.hidden-dir/secret.md`），沿路径前缀展开到当前文件/目录（可超过 3 层）；off-spine 兄弟目录保持占位。非法/含 `..`/超 4096 的 `active` 被忽略（仍 200，按无脊柱返回）。

懒加载：`GET /_nav?__mirador=nav&dir=<相对目录>` 返回 `{root, dir, partial, nodes}`，`dir` 为规范化后的相对路径（每段不解码两次，query 已解码）。隐藏目录与 `node_modules` 等真实目录可正常懒加载；只返回该目录的直接子项：目录子项一律为占位（无 `children`），不递归；`dir` 本身不可读返回 500「导航加载失败」；不可读子目录只让父级 `partial=true` 且该目录节点无 `children`。响应同样 `no-store`。

安全校验（逐段）：`dir` 先经 `nav_path_parts(raw)`：空或长度 >4096、含 NUL/反斜杠、以 `/` 开头、任一段为 `..` → 拒绝（最终 404「目录不存在」）；隐藏段与 `SKIP_DIRS` 名称不再被名称规则拒绝（可懒加载）。随后逐段 `symlink_metadata`：符号链接或非目录 → 404；全部通过后 `canonicalize` 必须仍在 root 内，否则 403「目录不可访问」；`read_dir` 失败 → 500。`../`、绝对路径、编码反斜杠、编码 NUL、普通文件、symlink 目录/文件、root 外 symlink 均 404；真实二进制启动时 root 已规范化且必须可读（CLI/旧配置统一校验，见 RUN-02），不可读根在启动阶段即失败，因此「根请求 read_dir 失败 → 500」在实际运行中不可达，仅 unit 仍覆盖该分支；逐段 symlink 检查先于 canonicalize，因此 403 分支只在 unit 以非规范 root 路径构造时可达（见行为边界）。链接/特殊文件作为 `file` 节点出现在树中，但懒加载只展开真实目录。

真实文件/目录优先：`/_nav` 无 marker 或错误 marker 时回退普通处理；真实 `_nav` 文件按源码页返回，真实 `_nav` 目录 301 到 `/_nav/` 并列出内容，`/_nav/` 忽略 marker；带正确 `nav` marker 的 `/_nav` 才返回导航 JSON。真实 `_nav` 文件带尾斜杠 → 404。

## 分支矩阵

| 分支 | 输入/状态 | 期望 | 自动化 |
|---|---|---|---|
| 根负载 | `/_nav?__mirador=nav` | JSON `{root,partial,tree}`；`no-store`；root 名 | 单元 + HTTP |
| 三层预载 | 五层树 | 层 1/2 展开，层 3 占位无 `children`，层 4 不出现 | 单元 + HTTP |
| 排序 | 目录+文件混合 + 隐藏/跳过项 | 目录优先小写升序；隐藏目录/`node_modules`/`.DS_Store` 与 `.env` 全部出现 | 单元 + HTTP |
| 链接/特殊条目 | 文件/目录符号链接、FIFO、socket | 作为 `type="file"` 节点出现，保留 `file_kind`/`media`、不设 `loading_scene`；链接目录不展开；`dir=` 请求 404 | 单元 + HTTP |
| 隐藏目录懒加载 | `dir=.hidden-dir`、`dir=node_modules`、`dir=node_modules/pkg` | 200 与直接子项；`dir` 回显规范化相对路径；目录子项占位 | 单元 + HTTP |
| 懒加载 | `dir=l1/l2/l3`、`dir=my%20dir`、`dir=l1`（含 `.DS_Store`） | 仅直接子项；目录子项占位；编码名解码；排序正确 | 单元 + HTTP |
| 空目录 | `empty-dir/`（已加载空目录）vs 层 3 占位 | 空目录 `children: []`；占位节点缺失 `children` 键 | 单元 + HTTP |
| active 脊柱 | 深层文件、隐藏文件/目录 | 沿脊柱展开到当前文件/隐藏目录；兄弟仍占位 | 单元 + HTTP |
| 非法 active | `../../outside.md`、超 4096 | 忽略并 200；不泄露、不展开 | 单元 + HTTP |
| 非法 dir | `..`、`/etc`、`a.md`、反斜杠、NUL、symlink 目录/文件 | 404「目录不存在」，不泄露子项/secret；隐藏/`node_modules` 不再被名称规则拒绝 | 单元 + HTTP |
| 4096 上限 | `dir` 4097 字节 | 404 | 单元 + HTTP |
| canonicalize 出根 | 非规范 root 路径（unit 构造） | 403「目录不可访问」 | 单元 |
| 不可读子目录 | root 下目录 000 | 根树 `partial=true`，该节点无 `children`，其它节点仍返回 | 单元 + HTTP |
| 不可读目标 | `dir=locked` | 500「导航加载失败」 | 单元 + HTTP |
| 不可读根 | root 000 | 真实二进制启动失败（`根目录无法读取（权限不足）`，不进入 `/_nav`）；unit 仍覆盖 500「导航加载失败」分支 | 单元 + 集成（启动失败） |
| 隐藏目录不可读 | 隐藏目录 000 | 读取失败：节点保留且无 `children`，根树 `partial=true`；`dir=` 500 | 单元 + HTTP |
| 文件 kind/scene | md/html/xhtml/image/pdf/text/media/archive/bin/.env/不支持媒体扩展/ts | 见行为映射；`unsupported` 保持 `binary` 且无场景 | 单元 + HTTP |
| 媒体节点 | `image.png` / `clip.mp4` / `sample.pdf` / `scan.tif` | 图片 `media=image`、视频 `media=video`、tif 等 `media=unsupported`（`file_kind=binary`、无 `loading_scene`）；非媒体与目录省略 `media`；节点与场景仍在 | 单元 + HTTP |
| 不支持媒体扩展 | `tif/heic/avi/mkv/wma/m4b`；`page.ts`/`page.mts` | tif 等 `media=unsupported`、`file_kind=binary`、无 `loading_scene`；`ts/mts` 是 `text`/`preview` 且无 `media` | 单元 + 集成 |
| 格式化器全关 | 全部可选格式化器被禁用 | 节点仍列出，`loading_scene` 与 `media` 不变（preview/extract/image/video） | 单元 |
| 无 marker | 真实 `_nav` 文件 / 缺失 | 文件源码页 / 404 | 单元 + HTTP |
| 错误 marker | `__mirador=settings`/`search` 等（非本端点标记） | 回退真实文件/目录 | 单元 + HTTP |
| 真实 `_nav` 目录 | 无 marker、`/_nav/`、带 marker | 301 列表 / 列表忽略 marker / JSON 路由 | 单元 + HTTP |
| 真实 `_nav` 文件 + `/` | `/_nav/` | 404 | 单元 + HTTP |
| 部分不可读子项 | 条目读取失败 | `partial=true`；具体条目错误依赖竞态（见行为边界） | 单元（逻辑） |

## 验证映射

- 夹具：[`tests/fixtures/browse/nav/BRW-07/README.md`](../../../../tests/fixtures/browse/nav/BRW-07/README.md)（`.DS_Store`、隐藏目录、归档、symlink、权限目录在临时副本生成）。
- 单元测试：`tests/unit_browse.rs::nav::brw_07_nav_payload_security`，覆盖 payload/预载/排序/默认全显示（隐藏目录、`node_modules`、`.DS_Store`）/链接与特殊文件作为 file 节点/隐藏目录懒加载/脊柱/安全拒绝/403 防御/partial/500/媒体节点与场景映射（含全部格式化器关闭时不变）/真实路径优先；不支持媒体类（`media=unsupported`、`file_kind=binary`、无 `loading_scene`）与文本 `.ts`/`.mts` 的排除由 MED-01 单元（表驱动 + 显式用例）与 MED-02 集成（`unsupported/` 导航）覆盖。
- 集成测试：`tests/integration/browse/nav.mjs` 的 `BRW-07`（`browser:false`），真实二进制 HTTP 验证 JSON、节点字段（含 `media`）、默认全显示（隐藏目录/`node_modules`/`.DS_Store`/符号链接与特殊文件为 file 节点）、隐藏目录懒加载、active 脊柱、安全拒绝、真实文件优先与 partial/500；不支持媒体类的导航节点由 MED-01 集成 HTTP 断言（`/_nav` 预载 `unsupported/`）覆盖。
- 实现入口：[`src/http/nav.rs`](../../../../src/http/nav.rs)（`nav`、`nav_payload`、`nav_dir_payload`、`nav_children`、`read_nav_entries`、`nav_path_parts`、`nav_active_spine`、`nav_file_kind`、`nav_link_scene`）、[`src/http/routing.rs`](../../../../src/http/routing.rs)、[`src/http/page/mod.rs`](../../../../src/http/page/mod.rs)（`page_crumbs`，根名用 `root.display_name`）。

## 行为边界

- `/_nav` 成功 JSON 只设置 `Cache-Control: no-store`，没有 `X-Content-Type-Options: nosniff`；错误响应（404/500）是 axum 默认纯文本，同样既无 `no-store` 也无 `nosniff`。这是当前实现的实测头部行为。
- 403「目录不可访问」的 canonicalize 出根检查在真实二进制中不可达：启动时 root 已规范化，且逐段 `symlink_metadata` 会对符号链接先返回 404。单元测试通过把非规范 symlink 路径作为 root 传入来覆盖该防御分支。
- 导航把符号链接（文件/目录）与 FIFO/socket 统一作为 `file` 节点列出，不展开链接目录；与目录列表把它们显示为文件行一致。lazy `dir=` 对符号链接/非真实目录仍 404；直接请求链接目录按 SEC-04 语义（`/aliasdir` 301、`/aliasdir/` 列目录）。
- `active` 接受任意段隐藏名称（目录或文件），隐藏目录与隐藏文件都可出现在树与脊柱中；非法 active 被静默忽略而非报错。
- 条目读取失败（`read_dir` 迭代错误、`file_type`/条目读取错误）会把 `partial` 置真；其中部分错误依赖竞态或文件系统权限，难以稳定构造，自动化以不可读子目录覆盖 `partial` 主路径。
- 导航默认不按名称过滤任何真实条目；只有 `read_dir`/条目读取失败或不可读目录被跳过并置 `partial`。`loading_scene` 对真实普通文件固定由文件类型决定，链接/特殊文件不设 `loading_scene`。
- `nav_file_kind` 把 HTML/XHTML 归类为 `text`（不是独立 `html` 类型）；音频/视频文件 `file_kind` 为 `binary`、`loading_scene` 为 `preview`、`media` 为 `video`/`audio`；图片 `file_kind` 为 `image` 且 `media` 为 `image`。`media` 表示查看器入口（支持媒体或 `unsupported` 提示），不改变 `file_kind`/`loading_scene`；`unsupported` 与普通 Binary 一样没有 `loading_scene`，仅支持媒体（`media_kind`）给 `preview`。
- `dir` 与 `active` 都受 4096 字节总长限制；`dir` 超限 404，`active` 超限静默忽略。
- 真实 `_nav` 目录存在时，带 marker 的 `/_nav` 仍命中导航路由；只有 `/_nav/` 才回退目录。这是“真实路径优先”在精确路由上的例外。
- 当前不提供忽略/过滤设置：导航树与目录列表默认显示全部条目。
