# tests/fixtures —— 按功能点拆分的夹具

每个功能点一个夹具目录：

```text
tests/fixtures/<category>/<subcategory>/<ID>/
  README.md   覆盖分支、动态生成内容、运行命令、规范链接
  root/       可直接作为 `--root` 启动的最小样例
```

功能树见 [`tests/feature-taxonomy.json`](../../tests/feature-taxonomy.json)，功能目录见 [`docs/features/README.md`](../../docs/features/README.md)。夹具命名只按功能，不按日期、版本号或 Issue 编号；动态大文件、证书、归档、符号链接、FIFO、多实例、临时配置都在测试运行时生成，不写入仓库。

- 集成测试通过运行器把 `root/` 复制到临时目录；源夹具保持只读。场景只依赖自己的夹具与临时生成的输入，不跨夹具引用。
- 旧模块夹具（directory/layout/navigation/html/limits/baseline 及旧模块根目录）在本次按功能重建后删除；可复用的真实小样例已复制、改名和规范化到对应功能点夹具中。
- 不新增跨功能“大而全”夹具；需要组合场景时由具体功能场景在临时 root 中构造。

运行单个功能或全部集成：

```bash
node tests/run-feature.mjs --list
node tests/run-feature.mjs RUN-10
node tests/run-feature.mjs
```
