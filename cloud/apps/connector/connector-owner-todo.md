# 连接服务负责人清单

每阶段等王总确认再开下一阶段的 PR。阶段 0 只部署协议骨架时，三处开关都保持关闭。

## 王总

1. 域名已确定为 connector.apimes.com，确认有关证书联系人。阶段 1 确定通用 Webhook 签名和保留期，先验收标准 HMAC、重放保护、脱敏 envelope、调用去重和离线投递。
2. 阶段 2 在 GitHub 组织 Settings → Developer settings → GitHub Apps 注册私有应用。选择 Metadata、Pull requests、Checks、Issues 只读，订阅 Pull request、Issues、Issue comment、Pull request review、Pull request review comment、Check suite，安装范围先选测试仓库。服务端筛 pull_request 的 action=closed（merged=true 为合并，否则为关闭）、issues 的 opened、两种评论的 created、评审的 submitted、check_suite 的 completed。无需写权限，不订阅 Check run、Workflow run、Status。按下文阶段 2 的地址配置，批准后再启用投递。
3. 按阶段 3 的双份保管流程交接 GitHub App 凭据。Go 的签发私钥只留在 Go 后端。
4. 阶段 3 通过测试仓库验收合并和关闭事件各触发一次，再批准开启自动化与告警。

## 发布运维

1. 在 ovh-apimes 上为独立域名添加 A 记录到公网地址，仅在 IPv6 可达时配置 AAAA。检查 dig +short connector.apimes.com。Nginx 按 deploy/nginx-routes.conf 逐条转发到 http://127.0.0.1:8787，覆盖 X-Real-IP 为 $remote_addr，禁用访问日志、拒绝 /internal/，client_max_body_size 1m，proxy_read_timeout 85s。执行 nginx -t 后申请证书并演练续期。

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
- 运维另备 32 字节随机密钥（openssl rand -hex 32），存入下文的受限 env 并加密备份，按 CONNECTOR_WEBHOOK_KEY 注入。不可直接替换，旧库需要原密钥才能解密。CONNECTOR_PUBLIC_ORIGIN 设为无路径、无尾斜线的 HTTPS 源。仅在明确批准后设置 CONNECTOR_WEBHOOKS_ENABLED=1，重启单进程服务。默认关闭，Go 和桌面沿用阶段 0 配置。
- 网关另转发 POST /hooks/，沿用真实 IP 覆盖和 1 MiB 上限，网关、错误日志、APM 均禁止记录 URL、请求头和正文。优先使用 Bearer。未配置签名时持有完整网址或 Bearer 密钥即可触发，不能据此确认发送方身份。新建和轮换使用 apimeswh_，原 orcawh_ 继续有效。仅密钥模式按 webhook-id 在保留期内去重，缺少 ID 时同一 hook 的相同原始正文在首次接收后 60 秒内只计一次。
- 在签名设置中生成或填入标准 whsec_ 密钥后，除入口密钥外必须通过以下验签。
- 发送方以 webhook-id、十位秒级 webhook-timestamp 和原始 body 用点连接，用去掉 whsec_ 并经 Base64 解码的密钥做 HMAC-SHA256。webhook-signature 为 v1, 加 Base64 结果。允许时差五分钟，同一 hook 的 ID 在保留期内只入队一次。rotate 立即废止旧入口密钥，stopNow 另取消未启动调用。
- 单分钟 IP 600、账号 240、hook 60，每账号最多积压 1000 条。请求头共 16 KiB、单值 1 KiB。脱敏 envelope 加密存储，调用及操作记录保留 24 小时，每分钟清理。监控 401、413、429、积压与磁盘使用。
- 回退先关 /hooks/ 入口，将 CONNECTOR_WEBHOOKS_ENABLED 设为 0 并重启服务，保留数据库和密钥。关闭期间不投递 Webhook，恢复后仅补收未过期调用。

## 阶段 2 GitHub App

### 王总注册和保管

1. 用 wtj-0527 的 GitHub 头像 → Settings → Developer settings → GitHub Apps → New GitHub App。组织持有时从组织 Settings 进入同一路径。名称填 APIMes Connector，记下实际 slug。Homepage URL 填 https://connector.apimes.com，Callback URL 填 https://connector.apimes.com/v1/connector/github/callback，勾选 Request user authorization (OAuth) during installation，Setup URL 留空。安装回调须携带 code、installation_id 和发起连接时的 state。
2. Webhook URL 填 https://connector.apimes.com/v1/connector/github/webhook，启用 Active，Secret 使用下方生成值。上线批准前保持 Active 关闭。Repository permissions 中 Metadata、Pull requests、Checks、Issues 选 Read-only，其余 No access。Subscribe to events 勾 Pull request、Issues、Issue comment、Pull request review、Pull request review comment、Check suite。已有 App 加权限后，安装方要在 Installed GitHub Apps → Configure 里 Accept new permissions，之前新事件不会发来。GitHub 自动发送 installation 和 installation_repositories，卸载、暂停或移除仓库会撤销对应路由。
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
    CONNECTOR_GITHUB_MENTION=apimes-bot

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

默认关闭。获批后开启 CONNECTOR_GITHUB_ENABLED=1，桌面设置 APIMES_STUDIO_CONNECTOR_URL 并连接 GitHub。hello 声明 triggers.github2 且 Bot 有可用安装时支持 pr_merged、pr_closed 和 watch-pr。同时声明 triggers.github3 和 triggers.ci_finished，新版桌面再放开 issue_opened、comment、review、review_comment、ci_failed、ci_passed、ci_finished；watch-pr 等待 ci_finished、合并、关闭、评审、行内评论、评论或截止时间。主人自己开的 issue、评论和评审不叫醒，非 User 发送者也跳过；CI 不按发送者过滤。每条 check_suite.completed 用 installation token 查询该 commit 的全部 check suite（8 秒超时），失败计 connector_ci_eval_failed_total 并返回 202，由 watch-pr 截止时间兜底。回退关闭 GitHub Active 和对应开关，重启服务，保留 SQLite。只想停新事件时，在 App 的 Subscribe to events 取消新勾的 5 个事件即可，库不受影响。

单独设置 CONNECTOR_METRICS_ENABLED=1 后仅本机抓取，网关禁止转发 /metrics。关闭此开关并重启即可停止采集。

    curl -fsS http://127.0.0.1:8787/metrics

每 30 秒采样。以下告警通知发布运维，业务投递异常同时通知王总。

- 5xx 占比超过 1% 持续 5 分钟告警。PromQL 使用 sum(rate(connector_responses_total{code=~"5.."}[5m])) / sum(rate(connector_responses_total[5m])) > 0.01。检查 Go 签发和 SQLite。
- 数据盘使用超过 80% 或最近一次成功备份距今超过 26 小时，由主机和备份监控告警。核对 WAL、备份完整性和恢复演练。
- connector_events_total、connector_invalid_signature_total、connector_duplicates_total 分别统计入口请求、验签失败及重复投递。签名失败持续增长时核对轮换窗口和 GitHub 投递记录。
- connector_backlog、connector_oldest_seconds 为未完成条数和最老等待秒数。旧库无入队时间的行只计数量。connector_ack_seconds_sum 与 connector_ack_seconds_count 取增量之比为入队至最终确认平均秒数。connector_expired_total、connector_redelivered_total 增长时检查离线主机和租约。
- connector_rate_limited_total 的 tenant 为每次启动随机生成的 HMAC 代号，超过容量合并到 overflow。匿名 IP 限流看 429。计数随进程重启清零。

## Studio 订阅入口拦截（第 7 步）

1. 先升级 APIMes 签发端（apimes#915，无需开启旧 connector_enforce）。确认有效 Studio 订阅和有效试用都签发 plan_until（Unix 毫秒），无权益不签发令牌。JWT 的 iat 和 exp 使用 Unix 秒，exp 取签发后 300 秒与权益到期时间向下取整到秒的较早值。等待旧令牌最长 300 秒失效。
2. 按“发布运维”第 4 条在线备份 SQLite，检查 integrity_check 和 user_version（1 或 2），再升级连接服务。启动后版本为 3。按账号迁移最新签发的有效期，同秒冲突取较早到期值，缺失优先拒绝。保留机器、连接与队列，未知有效期不自动清理。
3. 确认新令牌已刷新后开启 CONNECTOR_PLAN_ENFORCED=1 并重启。JWT 已过期返回 401；JWT 仍有效但缺少 plan_until 或权益已到期时返回 403，GitHub 事件不入队，Webhook 返回 409 not_live。续订后任一机器的新令牌刷新账号权益，各机仍须各自持有效令牌，投递和确认按账号、机器隔离。
4. CONNECTOR_PLAN_PURGE_DAYS 默认 0 不清理。验证续订和离线机器恢复后再按需设为 30，仅清理明确过期满 30 天的账号连接与 Webhook 调用记录。
5. 紧急回退可关闭 CONNECTOR_PLAN_ENFORCED 并重启（将暂停权益校验）。旧程序无法读取版本 3，回退代码前需恢复备份并评估备份后新增数据的损失。

## 用量上报（第 8a 步）

1. 与 Go 后端共用一个随机密钥（openssl rand -hex 32），连接服务配置 APIMES_STUDIO_CONNECTOR_REPORT_SECRET，Go 配置同名变量。密钥为空时不统计、不上报。
2. APIMES_STUDIO_CONNECTOR_REPORT_URL 填 Go 的完整地址，以 /api/v1/studio-plan/connector/report 结尾，必须是 https（本机测试可用 http://127.0.0.1）。配置了密钥但地址不合法时拒绝启动。
3. 每分钟上报一次有活动的账号：在线电脑数（2 分钟内有请求），这一分钟的 GitHub 事件、Webhook 调用、送达、过期、因订阅拒收次数，以及当前 GitHub 仓库数和 Webhook 数。不含仓库名和调用内容。
4. 网络错误、429 和 5xx 用同一个 report_id 指数退避重试（5 秒起，最长 5 分钟一次），超过 60 分钟的报告丢弃并记日志。其他 4xx 记日志后丢弃。上报只存在内存里，重启会丢失未发送的部分。
5. 回退：清空密钥并重启。

## 公开反馈仓库的 GitHub 写操作（/v1/connector/actions）

1. 读写 issue 默认关闭。CONNECTOR_GITHUB_ACTIONS_ENABLED=1 才开，同时要求 CONNECTOR_GITHUB_ENABLED=1，开启后 hello 才声明 set。查仓库编号（find，of=place）不受这个开关控制：只要 GitHub 打开，hello 就声明 refs 和 actions，桌面端靠它建 github.workflow_finished 等待。
2. CONNECTOR_GITHUB_WRITE_REPOS 填反馈仓库的数字 id（gh api repos/wtj-0527/apimes-studio-feedback --jq .id），CONNECTOR_GITHUB_WRITE_BOTS 填客服 Bot 的 id，多个用逗号分隔。不在名单里的仓库和 Bot 一律只读；不设即没有任何写入。
3. 只支持 capabilities、find（只查该 Bot 可用的仓库，每台电脑每分钟 60 次，不请求 GitHub；没开通、已移除和不存在的仓库都返回同样的空结果），以及 GitHub issue 的 read、post（评论，可同时改标签和状态）、set（标签、open/closed/not_planned）。issue 操作同样只限该 Bot 可用的仓库，其余一律 not_found。pull request、其他来源和其他 verb 都返回拒绝。没有 /replies，GitHub 会话的回答不会变成评论。
4. 写操作必须带 turnFor=owner（只有王总在 Needs you 批准后，桌面端才这样发），用 POST /app/installations/{id}/access_tokens 收窄到该仓库 issues:write 的 token，标签必须是仓库已有的。
5. 限流：每个 Bot 每小时 20、每天 100 条评论，每个 issue 每小时 3 条，每个安装每分钟 20 次写；每个仓库每小时最多唤醒 30 次 issue_opened，超出计 connector_issue_opened_limited_total。计数在 SQLite 的 gh_counts，重启不清零。GitHub 限流原样返回 rate_limited，不重试。
6. 审计：gh_action_log 记录每次 read、post、set 的结果、仓库、issue、postId、正文的 SHA-256 和长度，不存正文，保留 180 天；find 不记，只计指标。指标 connector_actions_total{verb,outcome}。
7. 幂等：gh_actions 按 (账号, postId) 记录。超时后的重试先在评论里找带 `<!-- apimes:<postId> -->` 的本应用评论，找到就不再发；同一 postId 换了内容返回 postid_reused。记录保留 30 天。
8. installation_repositories 的 added 会把新仓库加给已经连接该安装的主机，不必重新连接。
9. 回退：CONNECTOR_GITHUB_ACTIONS_ENABLED=0 并重启，或在 App 上把 Issues 改回 Read-only。新表保留不用。
10. 仓库按安装和编号认，请求 GitHub 也用编号（/repositories/{id}）。事件到达即按编号投递，不等名字。事件里的名字和记录不一致时，在后台按编号向 GitHub 取当前名字：同一仓库每分钟最多一次，每个安装每分钟最多 30 次；失败就保留原名，下次事件再试，计 connector_github_name_check_failed_total。同一 Bot 可见的两个仓库记录成同一个名字时，该 Bot 按名的查找、issue 操作和规则停用，直到后台取到名字；按编号的不受影响。仓库被移除后 7 天内再收到 added，先向 GitHub 确认仍可访问才恢复；确认失败计 connector_github_repositories_check_failed_total，需等下次 added 或重新连接 GitHub。
11. 升级后桌面端会把已有 GitHub 规则的 in= 从仓库名改写成编号。退回不支持 find 的旧程序后，这些规则照常触发，只是不能再新建 workflow_finished 等待；新增的索引 gh_name 旧程序会忽略，不用删；旧程序遇到仓库改名会停发该仓库的事件，需在桌面端重新连接 GitHub。

## 分享、手机免扫码、Telegram 和新增 GitHub 事件（数据库版本 4）

四项各有开关，默认全关。全关时接口行为和旧版一样，旧桌面不受影响；只有数据库会自动升到版本 4。

### 上线顺序

1. 先上线 Go 后端（身份校验、唤醒令牌），`bots.teamSharing` 和 `mobile.signInWithPass` 保持关闭。批量会话查询必须已支持电脑会话；旧的只认手机会话，会每 20 秒断开所有在线电脑，而且返回 200，连接服务看不出异常。**设 `APIMES_STUDIO_INTROSPECT_KEY` 之前必须在服务器上实测**：用一台正常在线电脑的会话编号查询，`ended` 里不能有它；再加一个不存在的编号，`ended` 里只应有这个编号。不符合就停在这一步。

    set +x
    read -rs -p 'Introspect key: ' k; echo
    printf 'header = "authorization: Bearer %s"\n' "$k" | curl -fsS --config - -H 'content-type: application/json' \
      -d '{"v":1,"sessionIds":["<在线电脑的会话编号>","999999999"]}' "$APIMES_STUDIO_INTROSPECT_URL"
    unset k
    # 应得到 {"ended":["999999999"]}

2. 停连接服务，备份 SQLite，再升级并启动，新开关先不开。即使开关全关，启动也会把数据库升到版本 4，旧程序打不开。
3. 设 `APIMES_STUDIO_INTROSPECT_KEY` 后观察 2 分钟，`connector_session_check_failed_total` 不增长，电脑没有每 20 秒重连。
4. 升级中继。director、cell、relay-edge 任意顺序都不影响现有手机的配对、换凭证和撤销。建议按 director、cell、relay-edge 逐步升级，每步检查：
   - director：`select to_regclass('relay_share_devices')` 不为空。为空时，已升级的 cell 按旧规则工作，不接受分享设备。
   - cell：每升一台，用测试手机配对、断开重连、撤销各一次，再看配对错误有没有增加。
   - relay-edge：没有启用就跳过。已有的 Durable Object 下次打开时自动补表，结构版本不变，所以可以直接退回旧版。升级后用边缘上的测试电脑配对并撤销一次。边缘不发分享设备 offer，上面的电脑按普通手机处理。
5. 按下面逐项打开连接服务的开关，每开一项观察一段时间。手机免扫码要求即时唤醒同时打开，否则服务启动时直接报错。`CONNECTOR_GITHUB4_ENABLED` 要等带“核对 Bot 自己的 PR”的桌面版本发布后再开，否则 Bot 会被自己开的 PR 叫醒。
6. **所有 cell 都升级完**，才能打开分享设备：给各 cell 设 `APIMES_STUDIO_RELAY_SHARE_DEVICES_ENABLED=true`。cell 在 director 建表后不用重启，电脑下次连接时就能用。
7. 最后由后端按账号名单打开两个能力。

### 数据库升级和回退

- 首次启动自动从旧版本升到 4。升级前先在同目录生成完整副本 `outbox.sqlite.v3-<毫秒>.bak`，副本写不出来就不升级。同一旧版本只保留最新一份副本，升级反复失败也不会越积越多；要长期保留的备份请放到别的目录。磁盘至少留一份数据库大小的空间。确认稳定后手工删除副本，里面的数据和正式库一样敏感。
- 只想停用某项功能：把对应开关设为 0 并重启，数据保留，不必退版本。
- 要退回旧版 cell：先在后端关闭 `bots.teamSharing`，等分享设备全部撤销后再退。否则分享设备会占用主人的配对手机名额，主人配不了新手机，已配对的不受影响。检查：`select count(*) from relay_devices d join relay_share_devices s using (user_id, relay_host_id, relay_device_id) where d.revoked_at is null` 为 0。
- 要退回旧程序：**第一步先在后端关闭 `bots.teamSharing`，等 5 分钟**，让已发出的访客令牌过期；旧程序不认 `scope=shares`，会把访客当成付费电脑。然后再退。旧程序打不开版本 4，必须同时换回副本。副本之后新增的投递和绑定会丢失。

    db=/var/lib/apimes-connector/outbox.sqlite
    systemctl stop apimes-connector
    ls -l "$db".v3-*.bak
    install -d -m 0700 -o apimes-connector -g apimes-connector /var/lib/apimes-connector/v4
    mv "$db" "$db"-wal "$db"-shm /var/lib/apimes-connector/v4/ 2>/dev/null || true
    install -o apimes-connector -g apimes-connector -m 0600 "$db".v3-<毫秒>.bak "$db"
    sqlite3 "$db" 'pragma integrity_check; pragma user_version;'
    # 换回旧程序后再启动
    systemctl start apimes-connector

### 环境变量

| 变量 | 说明 |
| --- | --- |
| APIMES_STUDIO_INTROSPECT_KEY | 和 Go 后端共用的独立随机密钥，至少 32 个字符（openssl rand -hex 32）。不设时，分享、手机免扫码、即时唤醒全部关闭 |
| APIMES_STUDIO_INTROSPECT_URL | 只能是本机地址，以 `/internal/v1/studio-cloud/introspect` 结尾，例如 http://127.0.0.1:端口/internal/v1/studio-cloud/introspect |
| CONNECTOR_PUBLIC_ORIGIN | 设了上面的密钥就必须有，即 https://connector.apimes.com |
| CONNECTOR_WAKE_ENABLED | 1 打开即时唤醒 |
| CONNECTOR_SHARES_ENABLED | 1 打开与队友分享 |
| CONNECTOR_SHARES_MAX_PER_BOT | 每个 Bot 最多分享几人，默认 5，最大 50 |
| CONNECTOR_COMPUTERS_ENABLED | 1 打开手机免扫码，要求 CONNECTOR_WAKE_ENABLED=1 |
| CONNECTOR_TELEGRAM_ENABLED | 1 打开 Telegram 扫码绑定，同时要求下面四项 |
| TELEGRAM_MANAGER_BOT、TELEGRAM_MANAGER_TOKEN | 管理 Bot 的用户名（不带 @）和令牌 |
| TELEGRAM_WEBHOOK_SECRET | 32 到 256 位字母、数字、下划线或短横线 |
| CONNECTOR_TELEGRAM_KEY | openssl rand -hex 32，加密暂存的 Bot 令牌。更换后，未领取的绑定要重新扫码 |
| CONNECTOR_GITHUB4_ENABLED | 1 打开新增的 GitHub 事件，要求 CONNECTOR_GITHUB_ENABLED=1 |

中继 cell 另有两项：`APIMES_STUDIO_RELAY_SHARE_DEVICES_ENABLED`，默认 false，设为 true 才接受分享设备；`APIMES_STUDIO_RELAY_MAX_SHARE_DEVICES_PER_ACCOUNT`，每个账号的分享设备上限，默认 50，不占配对手机名额，0 等于关闭。中继令牌里没有 `shareDevices: true` 的账号也不能新增分享设备。

设了身份校验密钥后，带 `sid` 的连接令牌都要向 Go 后端核对，结果最多缓存 8 秒。Go 后端停机时，这些请求返回 503，桌面稍后重试。已经连上的不会因此断开。

### 网关

- 全部对外地址在 `src/public-routes.ts`，对应的 Nginx 片段在 `deploy/nginx-routes.conf`，两者由测试保证一致。线上按路径逐条放行，缺一条，应用就会收到网关的 404。
- 每次部署前，对比这两个文件自上次部署以来的变化。有新增或改动时，先更新网关并执行 `nginx -t`，再部署连接服务和发布应用。
- `/metrics` 和 `/internal/` 不能加进网关。长轮询最长 65 秒，`proxy_read_timeout` 用 85s。
- `/v1/connector/wake` 是 WebSocket，片段里单独有一个 `location =`。线上已有同名 location 时只保留一个，否则 `nginx -t` 报重复。
- `/hooks/` 的路径带密钥，GitHub `callback` 的参数带授权码。片段已对这两条和唤醒连接写 `access_log off`，不要去掉。

- cloud.apimes.com 等所有对外入口必须拒绝 `/internal/`。从外网请求 `/internal/v1/studio-cloud/introspect` 应得到 404 或 403。

### GitHub 新事件

1. 不加任何权限就能用：开 PR、推送、标签、指派、请求评审、冲突、提到 Bot 等第一批事件，订阅沿用现有的 Pull request、Issues 和评论。
2. 工作流、部署、安全告警需要王总在 App 的 Permissions & events 加只读权限，并勾选对应事件。

| 功能 | Repository permissions（只读） | Subscribe to events |
| --- | --- | --- |
| 工作流结束 | Actions | Workflow run |
| 部署结束 | Deployments | Deployment status |
| 安全告警 | Dependabot alerts、Code scanning alerts、Secret scanning alerts，可只加一部分 | Dependabot alert、Code scanning alert、Secret scanning alert |

3. 加完后，每个安装方要在 Installed GitHub Apps → Configure 接受新权限。没接受之前旧事件照常，桌面会显示缺哪几种。
4. 服务每 10 分钟重读一次 App 权限，自动决定向桌面声明哪些能力，不用改配置或重启。
5. 安全告警只发标题、级别和链接，并且只发给在该仓库有相应查看权限的人。

### Telegram 管理 Bot

1. 在 BotFather 建一个专用 Bot，打开管理其他 Bot 的权限（Bot Management Mode）。不要用已有业务 Bot，设置 Webhook 会顶掉原来的接收方式。
2. 服务启动、网关通了以后登记 Webhook。在无回显的终端执行，令牌不要写进命令参数。

    set +x
    read -rs -p 'Manager bot token: ' t; echo
    read -rs -p 'Webhook secret: ' s; echo
    printf 'url = "https://api.telegram.org/bot%s/setWebhook"\ndata-urlencode = "url=https://connector.apimes.com/v1/telegram/webhook"\ndata-urlencode = "secret_token=%s"\ndata-urlencode = "allowed_updates=[\\"managed_bot\\"]"\n' "$t" "$s" | curl -fsS --config -
    unset t s

3. Bot 令牌加密暂存 10 分钟，只有发起绑定的账号和电脑能领一次，领完即删。

### 撤销和监控

- 撤销分享：桌面保存后立即上报，服务删掉该分享和没送出的消息。已经建立的端到端连接由主人电脑断开。
- 登出或移除设备：服务每 20 秒核对一次，最迟 30 秒内断开。核对失败的那一轮不断开任何人。
- 后端关闭 `mobile.signInWithPass` 会断开所有免扫码手机，重新打开后要在电脑上再确认。扫码配对的手机不受影响。
- 手机打开电脑的请求只存在内存里，重启后手机要重新点一次。
- 新增指标（带 connector_ 前缀）：`session_check_failed_total` 持续增长说明 Go 后端的身份校验有问题，此时撤销会延迟生效，要告警；`shares_over_limit_total` 是超过人数上限被忽略的分享；`github_own_pull_skipped_total` 是正文带我们的标记、因此没有触发的主人 PR；`github_permission_check_failed_total` 是读取 GitHub 权限失败的次数。
