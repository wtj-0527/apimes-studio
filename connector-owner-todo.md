# 连接服务阶段 0 负责人清单

## 王总后续需要确认

1. 注册 GitHub App，授予 Metadata、Pull requests、Issues 读取权限，订阅 `pull_request.closed`，阶段 2 按需订阅 `opened`、`reopened` 和 `check_suite`。
2. 准备 App ID、Client ID/Secret、Webhook Secret 和私钥，设置安装回调和 webhook URL。全部密钥放 OVH Secret Manager 或 KMS，禁止进入桌面、仓库和日志。
3. 确认独立连接器域名和 TLS 证书，阶段 1 确认 Webhook 签名适配器与保留期，阶段 3 确认自动化开关和告警阈值。

## 发布运维需要执行

1. 在 ovh-apimes 部署独立进程和数据库卷，配置 `CONNECTOR_ENABLED=1`、`CONNECTOR_DATABASE`、`CONNECTOR_ISSUER`、`CONNECTOR_JWKS`、`PORT`。阶段 0 默认关闭。
2. 配置 DNS、TLS、反向代理 body 限制为 1 MiB、upstream timeout 至少 70 秒和 IP/账号限流。
3. 备份数据库及迁移版本，保留 7 天并演练恢复。回滚先设置 `CONNECTOR_ENABLED=0`，再停入口或回退镜像。
4. 监控 hello、poll 延迟、队列最老年龄、received/done、租约重投、过期、429/401/5xx 和磁盘，日志只保留哈希后的账号、机器、deliveryId。
5. 阶段 1 实现通用 Webhook 和 HMAC 验签。阶段 2 实现 GitHub 安装、仓库授权、PR closed 的 merged 映射。阶段 3 才打开 PR 自动化触发。
