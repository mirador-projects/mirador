## 变更

<!-- 一句话说明这个 PR 做什么，以及为什么。 -->

Closes #

## 验证

- [ ] `cargo test --locked --features test-support`（文档类改动无需运行）
- [ ] `node tests/check-feature-map.mjs`
- [ ] `MIRADOR_USER_ACCEPTED=1 bash tests/run-all.sh`（代码类改动；文档类改动按 docs/audit/README.md「文档类修改」跑文档检查）
- [ ] 受影响功能点的规范、夹具、单元测试与集成场景已同步更新
- [ ] 已按 docs/testing/README.md「验收准备」备齐并核对测试夹具与用户验收步骤（不涉及行为夹具时已注明理由）
- [ ] `CHANGELOG.md` 已按 docs/release/README.md 的时机更新（仅发布批量或用户明确要求）；验收说明与全量/定向验证结果已写入 PR；默认不生成截图/证据/报告（用户明确要求时按需生成）
- [ ] 新增/修改的行为有对应断言或浏览器验收；文案/界面改动已通过用户审核

## 验收准备

<!-- 夹具清单/路径、用户验收步骤与核对结果；不涉及行为夹具时写明理由。 -->

## PR 前全量审计

<!-- 按 docs/audit/README.md「PR 前全量审计（最高级别）」填写：范围（base..head）、独立审计者、轮次、逐项结论、问题与清零结果、测试/文档检查结果；审计未清零不 push/开 PR。 -->

## 风险与回滚

<!-- 兼容性、数据/配置变更、回滚方式；没有就写“无”。 -->
