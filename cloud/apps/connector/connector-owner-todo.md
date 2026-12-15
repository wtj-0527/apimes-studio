# 连接服务负责人清单

每阶段等王总确认再开下一阶段的 PR。阶段 0 只部署协议骨架时，三处开关都保持关闭。

## 王总

1. 域名已确定为 connector.apimes.com，确认有关证书联系人。阶段 1 确定通用 Webhook 签名和保留期，先验收标准 HMAC、重放保护、脱敏 envelope、调用去重和离线投递。
2. 阶段 2 在 GitHub 组织 Settings → Developer settings → GitHub Apps 注册私有应用。选择 Metadata 和 Pull requests 只读，订阅 Pull request，安装范围先选测试仓库。服务端筛 action=closed，merged=true 为合并，否则为关闭。无需 Issues、写权限或 check_suite。按下文阶段 2 的地址配置，批准后再启用投递。
3. 执行 openssl rand -hex 32 在安全终端生成 webhook secret。将 App ID、Client ID 交运维，Client Secret、Webhook Secret、下载的 PEM 私钥分别存入生产密钥管理器 apimes/connector/github 下，仅授权连接服务运行身份读取。禁止放入桌面、Git、工单或日志。签发私钥留在 Go 后端。
4. 阶段 3 通过测试仓库验收合并和关闭事件各触发一次，再批准开启自动化与告警。

## 发布运维

1. 在 ovh-apimes 上为独立域名添加 A 记录到公网地址，仅在 IPv6 可达时配置 AAAA。检查 dig +short connector.apimes.com。Nginx 仅转发 /v1/connector/ 到 http://127.0.0.1:8787，覆盖 X-Real-IP 为 $remote_addr，禁用访问日志、拒绝 /internal/，client_max_body_size 1m，proxy_read_timeout 85s。执行 nginx -t 后申请证书并演练续期。

    certbot --nginx -d connector.apimes.com
    certbot renew --dry-run

2. Go 先按正常迁移流程应用 api2tokens_126_connector.sql。已有 Studio ES256 签发器需配置，受众固定 apimes-connector，用途 connector-host。经批准后仅 Go 设置 APIMES_CONNECTOR_ENABLED=1 并重启。用可信 Go 公钥集配置连接服务，轮换时先更新公钥，旧钥保留至少五分钟。

3. 使用 Node 24 和仓库指定 pnpm，在 Studio 发布目录构建。独立低权限用户 connector 仅可写数据库目录。以下命令以 root 准备目录，在 cloud 下用构建用户安装，再由服务管理器用 connector 用户运行最后一行。生产禁止 NODE_ENV=test。

    install -d -m 700 -o connector /var/lib/apimes-connector
    curl -fsS https://cloud.apimes.com/.well-known/jwks.json -o /etc/apimes-connector.jwks
    cd cloud
    pnpm install --frozen-lockfile
    pnpm --filter @apimes-cloud/connector... build
    NODE_ENV=production CONNECTOR_ENABLED=1 CONNECTOR_TRUST_PROXY=1 CONNECTOR_DATABASE=/var/lib/apimes-connector/outbox.sqlite CONNECTOR_ISSUER="$GO_STUDIO_ISSUER" CONNECTOR_JWKS=/etc/apimes-connector.jwks node apps/connector/dist/main.js

4. SQLite WAL 适合单机单进程，避免连接池及额外服务。仅用本地持久盘，禁止多副本共享。首次启动事务创建版本 1，未知版本拒启。每天及迁移前做在线备份，加密异机保存七天并在隔离目录演练恢复。不要单独复制运行中的主文件。

    db=/var/lib/apimes-connector/outbox.sqlite
    backup=/var/backups/connector-$(date +%F-%H%M).sqlite
    sqlite3 "$db" ".backup '$backup'"
    sqlite3 "$backup" 'pragma integrity_check; pragma user_version;'
    sqlite3 "$db" "select state,count(*),min(expires) from deliveries group by state;"

5. 只给获批测试机配置 APIMES_STUDIO_CONNECTOR_URL=https://connector.apimes.com 后重启。监控 HTTP 状态、长轮询超时、过期和租约重投、最老积压、磁盘和备份年龄。建议 5xx 超过 1% 持续五分钟、磁盘超 80%、备份超过 26 小时报警。阶段 3 补齐业务指标。
6. 回退按顺序移除桌面变量、关闭 Go 开关、停网关入口和连接服务，保留 SQLite 卷和主机绑定。版本 1 回退至无服务无需删库。恢复旧快照前先核对新投递和已确认记录以防丢失或重放。Go 回退保留两张附加表，彻底下线且备份后才可执行 DROP TABLE studio_connector_nonces, studio_connector_hosts（会清除绑定）。

## 阶段 1 验收和回退

- 王总确认 Standard Webhooks、保留期及额度。阶段 1 不部署。阶段 2 获批后按上面的 GitHub App 清单准备只读测试仓库、安装回调和凭据，验证合并与关闭事件的路由和去重。
- 运维另备 32 字节随机密钥（openssl rand -hex 32），存入密钥管理器并备份，按 CONNECTOR_WEBHOOK_KEY 注入。不可直接替换，旧库需要原密钥才能解密。CONNECTOR_PUBLIC_ORIGIN 设为无路径、无尾斜线的 HTTPS 源。仅在明确批准后设置 CONNECTOR_WEBHOOKS_ENABLED=1，重启单进程服务。默认关闭，Go 和桌面沿用阶段 0 配置。
- 网关另转发 POST /hooks/，沿用真实 IP 覆盖和 1 MiB 上限，网关、错误日志、APM 均禁止记录 URL、请求头和正文。优先使用 Bearer。桌面创建自动化后，在签名设置中生成或填入标准 whsec_ 密钥，未配置时拒收外部调用。
- 发送方以 webhook-id、十位秒级 webhook-timestamp 和原始 body 用点连接，用去掉 whsec_ 并经 Base64 解码的密钥做 HMAC-SHA256。webhook-signature 为 v1, 加 Base64 结果。允许时差五分钟，同一 hook 的 ID 在保留期内只入队一次。rotate 立即废止旧入口密钥，stopNow 另取消未启动调用。
- 单分钟 IP 600、账号 240、hook 60，每账号最多积压 1000 条。请求头共 16 KiB、单值 1 KiB。脱敏 envelope 加密存储，调用及操作记录保留 24 小时，每分钟清理。监控 401、413、429、积压与磁盘使用。
- 回退先关 /hooks/ 入口，将 CONNECTOR_WEBHOOKS_ENABLED 设为 0 并重启服务，保留数据库和密钥。关闭期间不投递 Webhook，恢复后仅补收未过期调用。

## 阶段 2 GitHub App

### 王总注册和保管

1. 用 wtj-0527 的 GitHub 头像 → Settings → Developer settings → GitHub Apps → New GitHub App。组织持有时从组织 Settings 进入同一路径。名称填 APIMes Connector，记下实际 slug。Homepage URL 填 https://connector.apimes.com，Callback URL 填 https://connector.apimes.com/v1/connector/github/callback，勾选 Request user authorization (OAuth) during installation，Setup URL 留空。安装回调须携带 code、installation_id 和发起连接时的 state。
2. Webhook URL 填 https://connector.apimes.com/v1/connector/github/webhook，启用 Active，Secret 使用下方生成值。上线批准前保持 Active 关闭。Repository permissions 仅 Metadata 和 Pull requests 选 Read-only，其余 No access。Subscribe to events 只勾 Pull request。GitHub 自动发送 installation 和 installation_repositories，卸载、暂停或移除仓库会撤销对应路由。
3. Where can this GitHub App be installed 选 Only on this account。Create GitHub App → General 记录 App ID、Client ID，Client secrets → Generate a new client secret，Private keys → Generate a private key 下载 GitHub 签发的 PEM。测试仓库所有者应与私有 App 一致。上线验收从桌面发起连接，在 GitHub 选择 Only select repositories → wtj-0527/apimes-studio → Install & Authorize。直接访问安装页面不能绑定桌面。
4. 在 1Password 的 APIMes 保管库创建 Secure Note，标题 connector-github，字段 app_id、slug、client_id 为文本，client_secret、webhook_secret、pem 为密码或隐藏多行字段。粘贴 GitHub 提供的值，PEM 保留换行。下列命令在王总的 Mac 上用 Bash 执行，先选定本次下载的文件。生成值从剪贴板贴入 1Password 和 GitHub 后清空剪贴板。

    set +x
    umask 077
    read -r -p 'Downloaded PEM path: ' PEM
    openssl pkey -in "$PEM" -check -noout
    openssl pkey -in "$PEM" -pubout | openssl dgst -sha256
    openssl rand -hex 32 | tr -d '\n' | pbcopy
    # 两处保存后
    pbcopy </dev/null
    op item get connector-github --vault APIMes --fields label=app_id
    op read op://APIMes/connector-github/pem | openssl pkey -check -noout

### 发布运维保管和轮换

王总通过 1Password 限时共享给获授权的发布运维。生产密钥管理器保存上述六项，路径 apimes/connector/github，仅服务运行身份可读。下面以 Bash、Vault KV v2 挂载点 secret 和 systemd 单元 apimes-connector 为例。生产使用部署平台的密钥注入，禁止把明文写进命令参数、日志、桌面或源码。以下命令只在批准发布后执行。

    set +x
    set -euo pipefail
    umask 077
    export ITEM=op://APIMes/connector-github
    export DEST=apimes/connector/github
    op read "$ITEM/pem" | openssl pkey -check -noout
    python3 - <<'PY' | vault kv put -mount=secret "$DEST" -
    import os, json, subprocess
    fields = 'app_id slug client_id client_secret webhook_secret pem'.split()
    print(json.dumps({k: subprocess.check_output(['op','read',os.environ['ITEM']+'/'+k],text=True).rstrip() for k in fields}))
    PY
    vault kv metadata get -mount=secret "$DEST"

运行身份在启动脚本中执行下列命令。使用 systemd RuntimeDirectory=apimes-connector、RuntimeDirectoryMode=0700，WorkingDirectory 指向 cloud，沿用阶段 0 配置。GITHUB_APP_PEM 是文件路径。

    set +x
    set -euo pipefail
    umask 077
    cfg=$(vault kv get -format=json -mount=secret apimes/connector/github | jq -ce '.data.data')
    export GITHUB_APP_PEM=/run/apimes-connector/github.pem
    jq -er .pem <<<"$cfg" >"$GITHUB_APP_PEM"
    openssl pkey -in "$GITHUB_APP_PEM" -check -noout
    GITHUB_APP_ID=$(jq -er .app_id <<<"$cfg")
    GITHUB_APP_SLUG=$(jq -er .slug <<<"$cfg")
    GITHUB_CLIENT_ID=$(jq -er .client_id <<<"$cfg")
    GITHUB_CLIENT_SECRET=$(jq -er .client_secret <<<"$cfg")
    GITHUB_WEBHOOK_SECRET=$(jq -er .webhook_secret <<<"$cfg")
    export GITHUB_APP_ID GITHUB_APP_SLUG GITHUB_CLIENT_ID GITHUB_CLIENT_SECRET GITHUB_WEBHOOK_SECRET
    unset cfg
    export CONNECTOR_PUBLIC_ORIGIN=https://connector.apimes.com
    exec node apps/connector/dist/main.js

1. 默认关闭。经批准设置单元环境 CONNECTOR_GITHUB_ENABLED=1。Nginx 转发上述两个地址，禁止记录 query、请求头和正文。确认 TLS、网关和服务后开启 Webhook，检查 Recent Deliveries。
2. 每次只轮换一项。王总在 General 生成第二个 Client Secret 或第二把私钥，按上方步骤校验并更新 1Password。运维重复 Vault 写入命令，执行以下重启检查。重新从桌面连接并核对仓库和测试事件，再在 General 删除旧 Client Secret 或旧私钥。App ID 和 Client ID 由 GitHub 分配，重新注册才变化，更换 App 时使用独立数据库并重新绑定。
3. Webhook Secret 无双密钥窗口。先暂停 Active，在维护窗口用上述 openssl 命令生成新值，王总更新 1Password，运维更新 Vault 并重启，王总在 General 更新 Secret 后恢复 Active。核对测试仓库新事件返回 202，Recent Deliveries → Redeliver 重试失败事件，停用期间未生成的事件需人工核对。

    sudo systemctl restart apimes-connector
    sudo systemctl is-active apimes-connector
    curl -sS -o /dev/null -w '%{http_code}\n' https://connector.apimes.com/v1/connector/github/state
    # 未认证预期 401

4. 回退时关闭 Active，将服务单元环境 CONNECTOR_GITHUB_ENABLED 改为 0 并重启。若仅回退密钥且旧值未撤销，按记录的上一版本恢复，Webhook Secret 同步改回 GitHub。

    read -r -p 'Previous Vault version: ' PREVIOUS
    vault kv rollback -mount=secret -version="$PREVIOUS" apimes/connector/github
    sudo systemctl restart apimes-connector
