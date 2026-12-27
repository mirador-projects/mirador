# SET-09 · 设置帮助、折叠与无 JS

夹具 root 提供 `doc.md` 与 `small.txt`。帮助触发器/面板完全由服务端渲染，测试用真实
鼠标、键盘、视口与禁用脚本的浏览器验证交互。

## 覆盖分支

- `field-help` 触发器/面板一一对应；按结构/键集合统计（19 个字段键 + 每个插件卡片），
  不依赖固定 53/26；每个面板标题/含义/默认/建议、空 note 不渲染空段落、默认 `hidden`。
- 桌面 hover/focus 打开、浮层贴在字段控件下方/空间不足翻转到上方、可移入面板、约 170ms
  离开延迟、点击固定、再次点击/关闭按钮/外点/Esc/滚动/缩放/折叠 details 关闭、单开、
  焦点归还与 ARIA 同步。
- 依赖 tooltip（`.plugin-deps .settings-help[data-tip]`）升级为真实 DOM 气泡，支持
  hover/focus/click 与 Escape 关闭。
- 窄屏 ≤720px 内联展开、不横向溢出；无 TLS 配置时无 `tls_clear` 帮助；全局页只含
  `format_max_upload_bytes` 帮助，无 `trusted`/`security_level` 帮助。
- 无 JS：原生 `<details>` 折叠可用；`html.no-js` 下触发器隐藏，面板仍带 `hidden` 属性
  （实测记录于规范「已知边界」）。

## 动态内容

- 视口尺寸与 CDP 鼠标/键盘事件在场景中设置；不使用固定 sleep 断言时序，而是记录事件
  时间线并轮询状态。

## 运行

```bash
node tests/run-feature.mjs SET-09
cargo test --test unit_settings set_09
```

规范：[`docs/features/settings/page/SET-09.md`](../../../../../docs/features/settings/page/SET-09.md)。
