# RUN-09 · 设置进程生命周期、会话退出与保存并重启

夹具 root 含 `doc.md` 与 3.2 KB 的 `small.txt`；后者用于保存并重启后验证 `max_preview` 生效（轻量源码 `data-source-lite="1"`）。运行单元、设置进程、链接、会话与重启请求均在临时配置目录动态生成。

## 覆盖内容

- 主进程退出后设置进程退出，并清理链接文件、设置进程锁与运行记录；不写 stop 文件时设置进程依据主实例锁失效自退出并撤销链接。
- SIGKILL 后运行记录与实例锁文件保留、设置进程仍因主实例锁失效退出并撤销链接，随后 `instances` 清理陈旧记录与锁。
- 设置页会话结束：`/settings/lock`、`ping`、清理后的会话结束页（含运行单元名与重新生成链接提示）；链接本身仍可重新打开。
- 普通保存保留链接与会话；保存并重启使旧链接、旧会话失效。
- 保存并重启：运行单元新运行码接管、配置生效、新链接可打开并显示保存值。
- 外部 `restart.toml` 重启与旧运行码重启请求边界；live code 的待处理重启请求在主进程暂停期间经 `instances` 清理后仍保留并被消费。

## 运行

```bash
node tests/run-feature.mjs RUN-09
cargo test --test unit_runtime run_09_settings_lifecycle
```

规范：[`docs/features/runtime/ops/RUN-09.md`](../../../../../docs/features/runtime/ops/RUN-09.md)。
