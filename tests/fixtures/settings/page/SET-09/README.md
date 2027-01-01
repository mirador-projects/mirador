# SET-09 · 设置帮助与折叠

夹具 root 提供 `doc.md` 与 `small.txt`。帮助触发器/面板完全由服务端渲染，测试用真实
鼠标、键盘与视口的浏览器验证交互。

## 覆盖分支

- `field-help` 触发器/面板一一对应；按结构/键集合统计（26 个字段键 + 每个插件卡片），
  不依赖固定 53/26；每个面板标题/含义/默认/建议、空 note 不渲染空段落、默认 `hidden`。
- 连接与并发 7 个帮助面板：标题/含义/建议/备注与文案清单一致；7 个「默认」为实测值（256、15 秒、4、4、1、16、15 秒）；
  字段标签不带括号范围；帮助不含 per-IP 文案。
- 桌面 hover/focus 打开、浮层贴在字段控件下方/空间不足翻转到上方、可移入面板、约 170ms
  离开延迟、点击固定、再次点击/关闭按钮/外点/Esc/滚动/缩放/折叠 details 关闭、单开、
  焦点归还与 ARIA 同步。
- 插件卡片帮助：`format-prettier` 卡片的 `plugin-format-prettier` 面板含格式化说明；
  `插件与能力` 内只有「核心能力」与「格式化器」两个嵌套组（当前没有卡片会渲染 `.plugin-deps`
  依赖气泡）。
- 窄屏 ≤720px 内联展开、不横向溢出；无 TLS 配置时无 `tls_clear` 帮助；全局页只含
  `format_max_upload_bytes` 帮助，无 `trusted`/`security_level` 帮助。

## 动态内容

- 视口尺寸与 CDP 鼠标/键盘事件在场景中设置；打开/关闭等时序用事件时间线测量与状态轮询，
  约 170ms 离开延迟的“仍保持打开/不打开”用例等待超过 grace 后再断言（少量受控 sleep 仅用于
  这类必须等待时间流逝的场景）；滚动稳定用两帧 rAF + 80ms 等待。

## 运行

```bash
node tests/run-feature.mjs SET-09
cargo test --test unit_settings set_09
```

规范：[`docs/features/settings/page/SET-09.md`](../../../../../docs/features/settings/page/SET-09.md)。
