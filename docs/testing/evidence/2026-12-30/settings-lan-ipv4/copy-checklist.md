# 文案清单：0.0.0.0 输出 IPv4 与设置页 LAN 监听（2026-12-30，已确认）

用户确认：先按推荐方案实施（`settings-link --host <HOST>`，默认 `127.0.0.1`；`0.0.0.0` 自动输出本机 IPv4，无可用 IPv4 失败；不自动继承主服务 host；设置页 UI 不改）。

| # | 位置 | 原文 | 新文 / 删除项 |
|---|---|---|---|
| 1 | `run --help` → `--host` | `监听地址；默认只监听本机，局域网访问设为 0.0.0.0（无认证，所有根目录可读）` | `监听地址；默认只监听本机，局域网访问设为 0.0.0.0（无认证，所有根目录可读；输出使用本机 IPv4 地址）` |
| 2 | `settings-link --help` → 新增 `--host <HOST>` | （无） | `设置页监听地址；默认只监听本机；无界面服务器设为 0.0.0.0（凭链接访问；输出使用本机 IPv4 地址）` |
| 3 | `run --host 0.0.0.0` 且无可用 IPv4 | （新错误） | `绑定 0.0.0.0 需要本机有可用的非回环 IPv4 地址；当前未找到` |
| 4 | `settings-link --host 0.0.0.0` 且无可用 IPv4 | （新错误） | `无法生成设置页链接：绑定 0.0.0.0 需要本机有可用的非回环 IPv4 地址；当前未找到` |
| 5 | `run` 的 `0.0.0.0` / `::` 网络暴露警告 | `warning: listening on 0.0.0.0 exposes the configured roots to the network; use --host 127.0.0.1 for local-only access`（`::` 时为 `listening on ::`） | `warning: listening on all interfaces exposes the configured roots to the network; use --host 127.0.0.1 for local-only access` |
| 6 | `settings-link` 设置页监听非回环地址时的新警告 | （无） | `warning: settings page is reachable from the network over plain HTTP; anyone with the link can change settings; use --host 127.0.0.1 for local-only access` |

## 不改动

- 设置页「监听范围」下拉选项、帮助文案、布局与字段；本次不新增页面组件。
- `settings-link` 的两行 stdout 格式、`instances` 的列与表头、设置页会话/Cookie 规则。
- `--host 0.0.0.0` 的 `settings.toml` 仍保存 `0.0.0.0`；仅输出地址解析为 IPv4。

## 完整实现后的补充观察

- 详情见报告 [`docs/testing/reports/2026-12-30-settings-lan-ipv4.md`](../../../reports/2026-12-30-settings-lan-ipv4.md)。
