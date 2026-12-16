# 连接服务负责人清单

每阶段等王总确认再开下一阶段的 PR。阶段 0 只部署协议骨架时，三处开关都保持关闭。

## 王总

1. 域名已确定为 connector.apimes.com，确认有关证书联系人。阶段 1 确定通用 Webhook 签名和保留期，先验收标准 HMAC、重放保护、脱敏 envelope、调用去重和离线投递。
2. 阶段 2 在 GitHub 组织 Settings → Developer settings → GitHub Apps 注册私有应用。选择 Metadata 和 Pull requests 只读，订阅 Pull request，安装范围先选测试仓库。服务端筛 action=closed，merged=true 为合并，否则为关闭。无需 Issues、写权限或 check_suite。按下文阶段 2 的地址配置，批准后再启用投递。
3. 按阶段 3 的双份保管流程交接 GitHub App 凭据。Go 的签发私钥只留在 Go 后端。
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

主机没有 sqlite3 命令行，以下用 python3 自带的 sqlite3 模块（backup API），只读取、不修改源库。以 root 执行，打开正式库的命令以库属主运行，避免留下 root 属主的 -wal/-shm。

    db=/var/lib/apimes-connector/outbox.sqlite
    owner=$(stat -c %U "$db")
    work=$(dirname "$db")/backup-$(date +%F-%H%M).sqlite
    runuser -u "$owner" -- python3 -I -c 'import os,sqlite3,sys; os.umask(0o077); s=sqlite3.connect(sys.argv[1]); d=sqlite3.connect(sys.argv[2]); s.backup(d); d.execute("pragma journal_mode=delete"); d.close()' "$db" "$work"
    install -d -m 700 /var/backups/apimes-connector
    mv "$work" /var/backups/apimes-connector/ && backup=/var/backups/apimes-connector/$(basename "$work")
    chown root:root "$backup" && chmod 600 "$backup"
    python3 -I -c 'import sqlite3,sys; d=sqlite3.connect(sys.argv[1]); print(d.execute("pragma integrity_check").fetchone()[0], d.execute("pragma user_version").fetchone()[0])' "$backup"
    runuser -u "$owner" -- python3 -I -c 'import sqlite3,sys; d=sqlite3.connect(sys.argv[1]); print(d.execute("select state,count(*),min(expires) from deliveries group by state").fetchall())' "$db"

完整性一行应输出 ok 和当前 user_version。恢复演练：把备份复制进空目录，用同样的 backup 一行把它恢复成 restored.sqlite，再用完整性一行检查，结果应与备份一致。

5. 只给获批测试机配置 APIMES_STUDIO_CONNECTOR_URL=https://connector.apimes.com 后重启。监控 HTTP 状态、长轮询超时、过期和租约重投、最老积压、磁盘和备份年龄。建议 5xx 超过 1% 持续五分钟、磁盘超 80%、备份超过 26 小时报警。阶段 3 补齐业务指标。
6. 回退按顺序移除桌面变量、关闭 Go 开关、停网关入口和连接服务，保留 SQLite 卷和主机绑定。版本 1 回退至无服务无需删库。恢复旧快照前先核对新投递和已确认记录以防丢失或重放。Go 回退保留两张附加表，彻底下线且备份后才可执行 DROP TABLE studio_connector_nonces, studio_connector_hosts（会清除绑定）。

## 阶段 1 验收和回退

- 王总确认 Standard Webhooks、保留期及额度。阶段 1 不部署。阶段 2 获批后按上面的 GitHub App 清单准备只读测试仓库、安装回调和凭据，验证合并与关闭事件的路由和去重。
- 运维另备 32 字节随机密钥（openssl rand -hex 32），存入下文的受限 env 并加密备份，按 CONNECTOR_WEBHOOK_KEY 注入。不可直接替换，旧库需要原密钥才能解密。CONNECTOR_PUBLIC_ORIGIN 设为无路径、无尾斜线的 HTTPS 源。仅在明确批准后设置 CONNECTOR_WEBHOOKS_ENABLED=1，重启单进程服务。默认关闭，Go 和桌面沿用阶段 0 配置。
- 网关另转发 POST /hooks/，沿用真实 IP 覆盖和 1 MiB 上限，网关、错误日志、APM 均禁止记录 URL、请求头和正文。优先使用 Bearer。桌面创建自动化后，在签名设置中生成或填入标准 whsec_ 密钥，未配置时拒收外部调用。
- 发送方以 webhook-id、十位秒级 webhook-timestamp 和原始 body 用点连接，用去掉 whsec_ 并经 Base64 解码的密钥做 HMAC-SHA256。webhook-signature 为 v1, 加 Base64 结果。允许时差五分钟，同一 hook 的 ID 在保留期内只入队一次。rotate 立即废止旧入口密钥，stopNow 另取消未启动调用。
- 单分钟 IP 600、账号 240、hook 60，每账号最多积压 1000 条。请求头共 16 KiB、单值 1 KiB。脱敏 envelope 加密存储，调用及操作记录保留 24 小时，每分钟清理。监控 401、413、429、积压与磁盘使用。
- 回退先关 /hooks/ 入口，将 CONNECTOR_WEBHOOKS_ENABLED 设为 0 并重启服务，保留数据库和密钥。关闭期间不投递 Webhook，恢复后仅补收未过期调用。

## 阶段 2 GitHub App

### 王总注册和保管

1. 用 wtj-0527 的 GitHub 头像 → Settings → Developer settings → GitHub Apps → New GitHub App。组织持有时从组织 Settings 进入同一路径。名称填 APIMes Connector，记下实际 slug。Homepage URL 填 https://connector.apimes.com，Callback URL 填 https://connector.apimes.com/v1/connector/github/callback，勾选 Request user authorization (OAuth) during installation，Setup URL 留空。安装回调须携带 code、installation_id 和发起连接时的 state。
2. Webhook URL 填 https://connector.apimes.com/v1/connector/github/webhook，启用 Active，Secret 使用下方生成值。上线批准前保持 Active 关闭。Repository permissions 仅 Metadata 和 Pull requests 选 Read-only，其余 No access。Subscribe to events 只勾 Pull request。GitHub 自动发送 installation 和 installation_repositories，卸载、暂停或移除仓库会撤销对应路由。
3. Where can this GitHub App be installed 选 Only on this account。Create GitHub App → General 记录 App ID、Client ID，Client secrets → Generate a new client secret，Private keys → Generate a private key 下载 GitHub 签发的 PEM。测试仓库所有者应与私有 App 一致。上线验收从桌面发起连接，在 GitHub 选择 Only select repositories → wtj-0527/apimes-studio → Install & Authorize。直接访问安装页面不能绑定桌面。

## 阶段 3 保管和轮换

### 王总的 Mac

在 /Users/wtj/Documents/重要 下使用专用子目录 connector-github，目录 0700。开启 FileVault，确认“桌面与文稿”没有同步至 iCloud，也没有第三方同步或共享。若已同步，先停止同步再创建。开启加密备份。所有文件只允许本人读写（0600）。单行值同时保存在登录钥匙串和目录内，PEM 保留原始换行，钥匙串只存文件 SHA-256。

| 项目 | 钥匙串服务名 | 目录内文件 |
| --- | --- | --- |
| App ID | connector-github-app-id | app-id |
| slug | connector-github-slug | slug |
| Client ID | connector-github-client-id | client-id |
| Client Secret | connector-github-client-secret | client-secret |
| Webhook Secret | connector-github-webhook-secret | webhook-secret |
| PEM 私钥 | connector-github-pem-sha256 | github-app.pem |

“钥匙串访问”可查看 generic password。“密码”App 不保证显示这类条目。需要在“密码”中查看时，可手工为 connector.apimes.com 创建独立网站密码，用各服务名作用户名，注意“密码”可能经 iCloud 同步，未获批准不要同步。

在 Mac 的 Bash 中执行以下命令。使用无录屏、无审计回显的个人终端。输入时按提示粘贴，每次只输入一项。生成 Webhook Secret 可用 openssl rand -hex 32 | tr -d '\n' | pbcopy，完成两端录入后 pbcopy </dev/null。

    set +x
    set -euo pipefail
    umask 077
    fdesetup status
    dir=/Users/wtj/Documents/重要/connector-github
    install -d -m 0700 "$dir"
    store_field() {
      security add-generic-password -U -a apimes-connector -s "connector-github-$1" -w
      security find-generic-password -a apimes-connector -s "connector-github-$1" -w > "$dir/$1.new"
      chmod 0600 "$dir/$1.new"
      mv "$dir/$1.new" "$dir/$1"
    }
    for field in app-id slug client-id client-secret webhook-secret; do
      printf '%s\n' "$field"
      store_field "$field"
    done
    read -r -p 'GitHub downloaded PEM path: ' pem
    install -m 0600 "$pem" "$dir/github-app.pem.new"
    openssl pkey -in "$dir/github-app.pem.new" -check -noout
    shasum -a 256 "$dir/github-app.pem.new" | awk '{print $1}' | pbcopy
    security add-generic-password -U -a apimes-connector -s connector-github-pem-sha256 -w
    pbcopy </dev/null
    test "$(security find-generic-password -a apimes-connector -s connector-github-pem-sha256 -w)" = "$(shasum -a 256 "$dir/github-app.pem.new" | awk '{print $1}')"
    mv "$dir/github-app.pem.new" "$dir/github-app.pem"

核验后清理下载目录副本。通过批准的加密通道交接，禁止把密钥写进命令参数、日志、聊天或仓库。

### 发布运维的 OVH 服务器

沿用 apimes、apimes-relay、apimes-push 的 systemd EnvironmentFile 做法。单独运行账号 apimes-connector。systemd 读取 root 专有 env，服务账号只需读 PEM 和 JWKS。JWKS 只放 Go 公钥。以下在获批后以 root 用 Bash 执行。输入文件来自受保护的交接目录，保留阶段 0 和 1 所需配置。示例仅表示字段，替换占位符后再安装。

    [Service]
    User=apimes-connector
    Group=apimes-connector
    EnvironmentFile=/etc/apimes-connector/connector.env

    CONNECTOR_ENABLED=1
    CONNECTOR_DATABASE=/var/lib/apimes-connector/outbox.sqlite
    CONNECTOR_TRUST_PROXY=1
    CONNECTOR_PUBLIC_ORIGIN=https://connector.apimes.com
    CONNECTOR_ISSUER=<GO_ISSUER>
    CONNECTOR_JWKS=/etc/apimes-connector/go-jwks.json
    CONNECTOR_GITHUB_ENABLED=0
    CONNECTOR_METRICS_ENABLED=0
    GITHUB_APP_ID=<APP_ID>
    GITHUB_APP_SLUG=<SLUG>
    GITHUB_CLIENT_ID=<CLIENT_ID>
    GITHUB_CLIENT_SECRET=<CLIENT_SECRET>
    GITHUB_WEBHOOK_SECRET=<WEBHOOK_SECRET>
    GITHUB_APP_PEM=/etc/apimes-connector/github-app.pem

    set +x
    set -euo pipefail
    umask 077
    d=/etc/apimes-connector
    install -d -o root -g apimes-connector -m 0750 "$d"
    read -r -p 'Protected input directory: ' src
    install -o root -g root -m 0600 /dev/stdin "$d/connector.env.new" < "$src/connector.env"
    install -o apimes-connector -g apimes-connector -m 0400 /dev/stdin "$d/github-app.pem.new" < "$src/github-app.pem"
    install -o root -g apimes-connector -m 0440 "$src/go-jwks.json" "$d/go-jwks.json.new"
    openssl pkey -in "$d/github-app.pem.new" -check -noout
    stat -c '%U:%G %a %n' "$d" "$d"/*.new
    for file in github-app.pem go-jwks.json connector.env; do
      if test -f "$d/$file"; then install -o root -g root -m 0600 "$d/$file" "$d/$file.old"; fi
      mv -T "$d/$file.new" "$d/$file"
    done
    systemctl restart apimes-connector
    systemctl is-active apimes-connector

备选方案要求源 PEM 属于 root:root、0400。将上述 PEM 安装命令属主和组都改成 root，在 unit 的 Service 段添加 LoadCredential=github-app.pem:/etc/apimes-connector/github-app.pem。服务优先读取 $CREDENTIALS_DIRECTORY/github-app.pem，移除 env 中的 GITHUB_APP_PEM。仅改 unit 后执行 systemctl daemon-reload 再重启。

每次只轮换一类，王总先保留旧版加密备份，运维按上面方式同目录暂存、检查权限、原子替换和重启。

1. Client Secret 在 GitHub General → Client secrets 生成第二个，王总执行 store_field client-secret，运维更新 env。重新连接验证 OAuth、仓库读取及签名投递后撤销旧值。
2. PEM 在 Private keys 生成第二把，重复上面的 PEM 安装和摘要核验，运维替换 PEM，确认 App JWT 能查询安装、OAuth 成功、测试 PR 投递成功后再删旧私钥。
3. Webhook Secret 用上面命令生成新值并执行 store_field webhook-secret。运维在新 env 中把旧值放到 GITHUB_PREVIOUS_SECRET，主值换新，GITHUB_PREVIOUS_UNTIL 使用 date -u -d '+10 minutes' +%FT%TZ 的结果。上限为启动时起 15 分钟，过期自动拒绝旧值。重启后立即在 GitHub 更新 Secret，检查 Recent Deliveries 新签名 202 和重放 duplicate，删除两个过渡字段并重启。若怀疑泄露，直接撤销旧值，不设过渡期。
4. App ID、slug、Client ID 变更后重新执行对应 store_field。新 App 使用单独数据库、密钥和安装授权，避免旧绑定误用。失败时先恢复 GitHub 端仍有效的旧配置，运维将 .old 文件作为受保护输入按原权限重新安装、原子替换并重启。验收后删除旧文件和交接副本。

### 监控、告警与回退

默认关闭。获批后开启 CONNECTOR_GITHUB_ENABLED=1，桌面设置 APIMES_STUDIO_CONNECTOR_URL 并连接 GitHub。hello 声明 triggers.github2 且 Bot 有可用安装时支持 pr_merged、pr_closed 和 watch-pr。watch-pr 只等待合并、关闭或截止时间。回退关闭 GitHub Active 和对应开关，重启服务，保留 SQLite。

单独设置 CONNECTOR_METRICS_ENABLED=1 后仅本机抓取，网关禁止转发 /metrics。关闭此开关并重启即可停止采集。

    curl -fsS http://127.0.0.1:8787/metrics

每 30 秒采样。以下告警通知发布运维，业务投递异常同时通知王总。

- 5xx 占比超过 1% 持续 5 分钟告警。PromQL 使用 sum(rate(connector_responses_total{code=~"5.."}[5m])) / sum(rate(connector_responses_total[5m])) > 0.01。检查 Go 签发和 SQLite。
- 数据盘使用超过 80% 或最近一次成功备份距今超过 26 小时，由主机和备份监控告警。核对 WAL、备份完整性和恢复演练。
- connector_events_total、connector_invalid_signature_total、connector_duplicates_total 分别统计入口请求、验签失败及重复投递。签名失败持续增长时核对轮换窗口和 GitHub 投递记录。
- connector_backlog、connector_oldest_seconds 为未完成条数和最老等待秒数。旧库无入队时间的行只计数量。connector_ack_seconds_sum 与 connector_ack_seconds_count 取增量之比为入队至最终确认平均秒数。connector_expired_total、connector_redelivered_total 增长时检查离线主机和租约。
- connector_rate_limited_total 的 tenant 为每次启动随机生成的 HMAC 代号，超过容量合并到 overflow。匿名 IP 限流看 429。计数随进程重启清零。

## Studio 订阅入口拦截（第 7 步）

1. **升级前先做在线备份**：本版本启动时把数据库从版本 1 升到版本 2（hosts 表加 plan_until、plan_at 两列）。按上文“发布运维”第 4 条用 python3 sqlite3 模块的 backup API 备份并核对 integrity_check 和 user_version 为 1，再重启新版本。启动后 user_version 应为 2。
2. 令牌带 plan_until（Go 开启 connector_enforce 后才有）时，每次凭令牌请求都会记到 hosts 表，账号以签发时间最新的令牌为准；没有这个字段视为不限。
3. CONNECTOR_PLAN_ENFORCED=1 才拦截：过期账号的 GitHub 事件不入队，Webhook 调用返回 409 not_live，计数 connector_refused_plan_total。
4. CONNECTOR_PLAN_PURGE_DAYS 默认 0 不清理。全面开放时设为 30：开启拦截时，每分钟删除过期满 30 天账号的 Webhook（含调用记录）和 GitHub 连接（gh_links、gh_repos）。非整数或负数拒绝启动。
5. 回退：关闭 CONNECTOR_PLAN_ENFORCED 并重启即可，新增列保留不用。版本 2 的库不能交给旧版程序（旧版拒绝启动），回退代码只能先恢复升级前的备份。

## 用量上报（第 8a 步）

1. 与 Go 后端共用一个随机密钥（openssl rand -hex 32），连接服务配置 APIMES_STUDIO_CONNECTOR_REPORT_SECRET，Go 配置同名变量。密钥为空时不统计、不上报。
2. APIMES_STUDIO_CONNECTOR_REPORT_URL 填 Go 的完整地址，以 /api/v1/studio-plan/connector/report 结尾，必须是 https（本机测试可用 http://127.0.0.1）。配置了密钥但地址不合法时拒绝启动。
3. 每分钟上报一次有活动的账号：在线电脑数（2 分钟内有请求），这一分钟的 GitHub 事件、Webhook 调用、送达、过期、因订阅拒收次数，以及当前 GitHub 仓库数和 Webhook 数。不含仓库名和调用内容。
4. 网络错误、429 和 5xx 用同一个 report_id 指数退避重试（5 秒起，最长 5 分钟一次），超过 60 分钟的报告丢弃并记日志。其他 4xx 记日志后丢弃。上报只存在内存里，重启会丢失未发送的部分。
5. 回退：清空密钥并重启。

## 自动部署（GitHub Actions）

工作流 .github/workflows/connector-deploy.yml 只能手动触发。action 默认 build，只构建并上传产物。preflight 和 deploy 仅限 main，需 connector-production 环境审批，并在带 apimes-connector-deploy 标签的 self-hosted runner 上运行。preflight 只做连通性、权限和主机状态检查，不做改动。deploy 先跑同样的检查，不通过即失败，再切换。first_install 只用于全新主机，默认是升级。产物只含 dist、生产依赖、DEPLOY-MANIFEST（提交和 schema_version）及 SHA256SUMS。

主机脚本分两段。SSH 段以部署账号解包并复核 SHA-256、提交、逐文件摘要和链接范围，再暂存新版本。随后脚本经 systemd-run 在独立单元里切换，SSH 断开不会中断切换。切换段先停服务并确认已停，再对静止的库做 .backup、integrity_check、user_version 和隔离目录恢复演练（核对行数及各 state 汇总）。备份存入 root 专有的 /var/backups/apimes-connector，之后才原子切换 /opt/apimes-connector/current 并启动。健康检查要求主进程运行在新目录、无令牌请求返回 401，且 user_version 等于目标版本。失败时先停服务并确认，库版本与部署前一致才切回旧目录并同样验证。版本变了、读不到版本或没有旧版时一律阻断并保留 deploy-state，下次部署会拒绝，直到按“按备份恢复”处理完并删除该文件。部署中断后用 action=recover 处理，规则见“中断与恢复”。

脚本只从 unit 的 EnvironmentFile 读取 CONNECTOR_DATABASE 这一行，不输出、不修改 /etc/apimes-connector 中的任何文件。

### 运维一次性准备（root）

    useradd --system --create-home --shell /bin/sh connector-deploy
    install -o root -g root -m 0755 server-deploy.sh /usr/local/sbin/apimes-connector-deploy
    install -d -m 0755 /opt/apimes-connector/releases
    install -d -m 0700 /var/backups/apimes-connector

- 来源为仓库 .github/scripts/connector-deploy/server-deploy.sh，每次更新后重新安装，工作流会比对 SHA-256。
- 需要 python3 的 sqlite3 模块、curl、flock、runuser 和 systemd-run，不需要 sqlite3 命令行。Node 固定用 /opt/apimes-connector/node（24.x），不依赖 PATH，也不另装。
- /etc/sudoers.d/apimes-connector-deploy（visudo -c 检查）：

      Defaults!/usr/local/sbin/apimes-connector-deploy env_keep += "SSH_ORIGINAL_COMMAND"
      connector-deploy ALL=(root) NOPASSWD: /usr/local/sbin/apimes-connector-deploy

- ~connector-deploy/.ssh/authorized_keys 只放一行专用部署公钥：

      restrict,command="sudo -n /usr/local/sbin/apimes-connector-deploy" ssh-ed25519 AAAA... connector-deploy

- unit 的 Service 段使用 WorkingDirectory=/opt/apimes-connector/current 和 ExecStart=/opt/apimes-connector/node /opt/apimes-connector/current/dist/main.js（若 /opt/apimes-connector/node 是目录则用其中的 bin/node），CONNECTOR_DATABASE 仍写在 EnvironmentFile。改完执行 systemctl daemon-reload。

### 首次接管已在运行的旧版

主机已有数据库时只能升级，不能用 first_install。先让当前版本进入 releases 目录：

1. 按第 4 条做在线备份并核对。
2. 将当前构建的 dist、node_modules 和 package.json 复制到 /opt/apimes-connector/releases/adopted-日期，再执行 ln -sfn releases/adopted-日期 /opt/apimes-connector/current。
3. 按上文修改 unit，daemon-reload 后重启。确认无令牌请求 http://127.0.0.1:8787/v1/connector/hello 返回 401。之后再用工作流升级。

全新主机（无 current、无数据库）运行时勾选 first_install。

### GitHub 配置

- connector-production 环境：必需审批人，部署分支仅 main。
- 环境 secret CONNECTOR_DEPLOY_SSH_KEY，为上面公钥对应的私钥。
- 环境变量：
  - CONNECTOR_DEPLOY_HOST；
  - CONNECTOR_DEPLOY_KNOWN_HOSTS，ssh-keyscan 后线下核对指纹；
  - 可选 CONNECTOR_DEPLOY_USER，默认 connector-deploy；
  - 可选 CONNECTOR_DEPLOY_PORT，默认 22。
- 部署 job 只在 self-hosted runner（标签 self-hosted、linux、apimes-connector-deploy）上运行。该 runner 须位于现有受限通道内，能按现有白名单访问主机 SSH。不新开端口，不放宽白名单，也不为 GitHub 托管 runner 开放 SSH。
- 把该 runner 放进只允许本仓库 connector-deploy.yml 使用的受限 runner group，不承接普通构建和 PR。
- 先用 action=preflight 验证通道，再用 action=deploy。

### 中断与恢复

- 部署中断（SSH 断开、进程被杀）后，preflight 和 deploy 以退出码 4 拒绝，提示 action=recover。
- action=recover 在主机持锁运行，有部署正在执行时直接拒绝：
  - 阶段 staged（服务未动）：丢弃候选版本。
  - 阶段 stopping 或 switching：先确认服务已停，再核对 unit 库路径、库文件身份（设备号和 inode）以及 user_version 与部署前一致，全部通过才启动旧版本并验证。否则 BLOCKED，服务保持停止，不会在缺失或被替换的库上启动。
  - recover 之后工作流会重新跑 preflight。
- BLOCKED（退出码 3）只能按下面几节人工处理。处理完删除 /opt/apimes-connector/deploy-state，再 preflight。
- 如果停服之后、备份生成之前就进入 BLOCKED（日志里 pre-deploy backup 为空，或原因写着 changed between staging and stop），本次部署没有可用的快照。先排查原库文件、挂载和属主是否完好，不要套用“按备份恢复”。只有确认原库就是暂存时那份、版本未变，才切回旧版本并启动。否则按第 4 条最近一次的日常备份处理，并核对差异。

### 按备份恢复

脚本报 BLOCKED 时，日志会写明服务状态（已停、仍在运行或未知）、部署前备份和旧版本目录。全部以 root 操作，备份文件只有 root 能读：

1. 停写：网关暂停转发 /v1/connector/ 和 /hooks/。执行 systemctl stop apimes-connector，确认 systemctl is-active 为 inactive，且 systemctl show -p MainPID --value 为 0。确认不了就先不要动库。
2. 保存现场：install -d -m 700 /var/backups/apimes-connector/forensic-时间，把 outbox.sqlite 及同名 -wal、-shm 一起复制进去，不删除原文件。
3. 隔离恢复（root）：install -d -m 700 /var/backups/apimes-connector/restore-时间，用第 4 条的 backup 一行把备份恢复为其中的 restored.sqlite（源为备份路径，不加 runuser）。再用完整性一行检查 integrity_check 和 user_version。
4. 核对差异：以 root 在现场副本和 restored.sqlite 上分别用 python3 sqlite3 模块执行 select account,machine,id,state from deliveries。列出备份后新入队或已确认的投递，按第 6 条判断需要补发还是作废，避免丢失或重放。
5. 替换：把原 outbox.sqlite、-wal、-shm 移入现场目录。按原文件的属主和权限安装校验过的副本：

       db=/var/lib/apimes-connector/outbox.sqlite
       install -o "$(stat -c %U forensic目录/outbox.sqlite)" -g "$(stat -c %G forensic目录/outbox.sqlite)" -m "$(stat -c %a forensic目录/outbox.sqlite)" restore目录/restored.sqlite "$db"

6. 切回：ln -sfn 旧版本目录 /opt/apimes-connector/current.next，再 mv -T 到 current。启动服务，确认无令牌请求返回 401、user_version 为备份版本。
7. 恢复入口，删除 /opt/apimes-connector/deploy-state。

### 首次安装失败

首次安装没有旧版本，也没有备份。按上文第 1 步停写并确认已停。把 current 符号链接、数据库及其 -wal、-shm 移入 /var/backups/apimes-connector/forensic-时间，删除 deploy-state，查明原因后重新运行 action=preflight（first_install 勾选），再运行 action=deploy。

### 保留

- 旧版本目录保留在 /opt/apimes-connector/releases，手工清理时不要删 current 和上一个版本。
- /var/backups/apimes-connector 中的部署前备份同样按第 4 条加密异机保存七天。上线前确认现有备份任务有权限采集这个目录和新的文件名，能加密保存七天，并实际从异机恢复过一次。
- 部署日志在 /opt/apimes-connector/deploy-logs。
