# 表格宽度原型

## 普通表格：短列完整显示

| 环境 | 数据库名 | 负责人 |
|---|---|---|
| 生产 | orders_prod | 张明 |
| 预发 | orders_staging | 李华 |
| 开发 | orders_dev | 王芳 |

## 长说明：短列保持窄，长列占剩余宽度

| 环境 | 说明 | 负责人 |
|---|---|---|
| 生产 | 生产环境只允许发布经过审批的变更；数据库连接使用只读账号，所有操作都会记录审计日志并保留九十天，出现异常时请第一时间联系值班同学，同时在本页登记处理进度和影响范围，避免后续重复排查。 | 张明 |
| 预发 | 预发环境用于上线前验证，数据每天从生产脱敏同步一次；验证完成后请在发布单中勾选检查项，并记录验证人和验证时间。 | 李华 |
| 开发 | 开发环境可自由调试。 | 王芳 |

## 长网址：类型列保持窄，地址列占剩余宽度

| 类型 | 地址 |
|---|---|
| JDBC | jdbc:postgresql://db-prod-01.internal.example.com:5432/orders_prod?ssl=true&sslmode=verify-full&ApplicationName=orders-service&connectTimeout=10&socketTimeout=60&tcpKeepAlive=true&prepareThreshold=1&reWriteBatchedInserts=true |
| 管理后台 | https://console.example.com/workspaces/orders/overview?tab=connection&region=ap-east-1&section=endpoint&filters=active%2Cprimary&sort=updatedAt |

## 多列：整体超过正文才横向滚动

| 编号 | 名称 | 类型 | 负责人 | 状态 | 更新时间 | 备注 | 链接 | 区域 | 端口 | 版本 | 环境 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 001 | 订单服务 | 后端 | 张明 | 运行中 | 2026-12-27 10:00 | 核心链路 | https://example.com/orders | 华东 | 8080 | v2.4.1 | 生产 |
| 002 | 支付服务 | 后端 | 李华 | 运行中 | 2026-12-27 09:30 | 独立部署 | https://example.com/pay | 华北 | 8081 | v2.4.0 | 预发 |
| 003 | 运营后台 | 前端 | 王芳 | 灰度 | 2026-12-26 18:00 | 新版本 | https://example.com/admin | 华南 | 8443 | v2.5.0 | 开发 |
