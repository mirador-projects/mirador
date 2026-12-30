# UI-11 · 文案与信息架构

规范：[`docs/features/ui/interaction/UI-11.md`](../../../../../docs/features/ui/interaction/UI-11.md)。

## 覆盖分支

- 全站中文与 `lang="zh-CN"`、`<title>… · mirador</title>` 后缀（文档/源码/目录/错误/密码弹窗/设置）。
- 关键文案固定与旧词回归：编码标签“检测编码：”；归档跳过（绝对/越界链接与特殊文件）/嵌套深度提示，不再出现 Trust 链接提示；空态四态（根目录空/浅层空/深层空/过滤后空；过滤后空只由条目 metadata 读取失败触发）；设置确认/保存/保存并重启；错误标题映射；导出菜单与确认弹窗；loading 与 toast；归档密码弹窗与错误密码提示。
- 文档动作固定 7 项（搜索首项）且保留 `#find-open`/`#find-panel`，源码页含搜索/复制；顶栏不含搜索控件。
- 信息架构：主站页面不出现设置命令行（`mirador settings-link`/`mirador run`），设置页与主站隔离；设置页只有 `settings` 岛，不挂载全站顶栏与全局媒体查看器；帮助触发器只校验存在且不是固定常量（不沿用旧 53 计数）；导出菜单的离线项始终可用，无「当前模式下不可用」文案。
- 浏览器可见文本：目录/文档/设置页的旧词「真实编码」与命令行检查、目录空态、`links.zip` 与 `nested.zip/inner.zip` 归档提示可展开、设置页确认弹窗（取消后 `settings.toml` 字节不变，表单保留编辑）、`encrypted.zip` 错误密码的 `role=alert` 内联错误与无条目、导出菜单、复制失败 toast。

## 动态内容

集成场景在临时 root 中生成 `empty/deep/`、`shallow-empty/`、`filtered/keep.md`（目录权限 0444，metadata 读取失败后的 `filtered` 空态；Windows/root 跳过该分支），并另外用空 root 覆盖根空态。`links.zip`、`nested.zip`、`encrypted.zip` 复制自旧 archives 小样例；`links.zip` 含 1 个越界软链接与 3 个特殊文件，全部计入跳过提示。

## 运行

```bash
node tests/run-feature.mjs UI-11
cargo test --test unit_ui ui_11
```
