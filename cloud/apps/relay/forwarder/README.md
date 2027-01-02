# Forwarder

A second relay machine that carries traffic for the scheduling relay. It keeps no pairing or message store. With v1 enabled it retains pending usage and the latest receipt locally. For live authorization it asks the scheduling relay, which checks every request against the accounts switched to this machine. An administrator switches accounts in APIMes; everyone stays on the scheduling relay until then.

The only secret the two share is the forwarder key. Changing it on the scheduling relay, without keeping the old one (below), revokes this machine.

## First legacy install

1. Point a domain at the machine and open TCP 80 and 443. Docker with Compose is required.
2. Set `RELAY_OPERATOR_LOCK` to the shared private operator lock file on the scheduler host. From there `./deploy.sh root@host <git ref>` builds and uploads without starting anything.
3. Fill in `/opt/apimes-forwarder/.env` on the machine, then `docker compose -f /opt/apimes-forwarder/compose.yml up -d`.
4. On the scheduling relay, set `APIMES_STUDIO_RELAY_FORWARDER_URL` (this machine's https origin) and `APIMES_STUDIO_RELAY_FORWARDER_KEY` (`APIMES_STUDIO_RELAY_FORWARD_KEY` from `.env`), and restart it.
5. APIMes shows the machine as working within about a minute. Both machines need synchronised clocks, because sign-in tokens expire.

The scheduling relay listens on `127.0.0.1` unless `APIMES_STUDIO_RELAY_LISTEN_HOST` names another IP address. Keep the default when its proxy runs on the same machine. If the proxy reaches it over a network, set the address before installing this version. A forwarder listens on every interface of its container, because Caddy is another container; `compose.yml` and the image say so explicitly, and `compose.yml` publishes no relay port.

The image's setting reaches containers only. A scheduling relay run by systemd as plain Node does not read the Dockerfile and keeps the loopback default. The image listens on all IPv4 addresses; on an IPv6-only container network set `::`.

## Upgrade order and the database

- **Combined relays** (the scheduling relay and the forwarder of this guide) create missing tables in their own database at every start, before they listen. No separate step is needed.
- **Split relays** (`ROLE=director` and `ROLE=cell` sharing PostgreSQL): upgrade the director first. Only it creates tables. A cell started before it keeps pairing and cleaning up, logs `apimes_relay_origins_table_missing` once, and records no origins, so those pairings are of unknown origin. Revoking by origin fails with `credential_origins_unavailable` until the table exists. The cell picks it up without a restart.
- **Edge Worker objects** add the table when they are next opened. Their schema version stays the same, so the previous Worker can still open them.

## Change the key

Both keys work for a while, so neither machine has to restart at the same moment as the other. The following variables use the prefix `APIMES_STUDIO_RELAY_`.

1. Generate a key with `openssl rand -hex 32`. On the scheduling relay move the present `FORWARDER_KEY` to `FORWARDER_PREVIOUS_KEY`, set `FORWARDER_KEY` to the new one and `FORWARDER_PREVIOUS_KEY_UNTIL` to a UTC deadline within seven days. A later deadline prevents startup. Check it before planned maintenance.
2. Set `FORWARD_KEY` in the forwarder's `.env` to the new key and restart it the same way. Until then it keeps working with the old key, and the scheduling relay logs `apimes_relay_forwarder_previous_key_used`.
3. The old key stops working at the time given, without a restart. To revoke it at once, remove both `PREVIOUS` settings and restart the scheduling relay.

A previous key that is too short, has no readable date or is past it counts as revoked. It never keeps the relay from starting. To go back, swap the two keys on the scheduling relay. Receipts and the journal do not depend on the key.

## Stop trusting a forwarder

Use "停用并忽略此中继" (Disable and ignore this relay) in APIMes when the machine is lost or may be compromised. It needs nothing from that machine. The scheduling relay takes every computer back, refuses whatever the forwarder asks, closes the phones it carried over, and no longer waits for it at a planned stop. Optionally it also ends every pairing that was installed through the forwarder. Pairings of unknown origin stay. Once the Hong Kong forwarder installs a credential, reinstalling it on the same device through the US scheduler keeps it in the forwarder revocation set. The totals include matching revoked devices and invalidated invites still on file, including earlier revocations.

Bulk revocation excludes US credentials the forwarder only saw in transit. If compromise is confirmed, have affected users revoke those pairings and pair again. A compromised forwarder can still cause some accounts it carries to reach their daily limit, even after they return to the scheduler. Check the day's usage before assuming the limit reflects actual traffic.

During a website rollback, do not save routing settings in the older admin page. After upgrading again, confirm the disabled state and traffic epoch before resuming reports.

**Usage review alert.** Alert on `apimes_relay_usage_review_unreadable`. The scheduler quarantines the damaged file and reports `review_unreadable` while any `relay-usage-review.json.corrupt-*` backup is present at startup. Preserve the backup and reconcile it against website records before crediting any missing usage. After reconciliation, archive the backups outside the state directory and restart at the next planned stop to clear the warning.

The optional `revoked.new_devices` counts phones revoked by this action. Changing the traffic limit while disabled keeps that result. A revoked pairing gets no grace period on reinstallation. Normal rotation retains the previous credential for 24 hours.

What the forwarder still owed, and what it sends while disabled, is charged to nobody. It is listed in APIMes for an administrator to check:

- `unsettled`: the last usage of these accounts never arrived, so the amount is unknown.
- `unconfirmed`: a batch was on its way at that moment. APIMes may have counted it.
- `held`: a numbered batch arrived afterwards. The forwarder keeps it, and every later one, in its own journal. If the same machine is enabled again, it delivers them and they are counted then.
- `disabled`: usage in the older report format that arrived afterwards. It is not sent again.
- `unticketed`: usage for an account the scheduling relay never sent there.

Then change the forwarder key. Replace the machine with an empty directory: a new `.env`, a new signing key and a new journal. Do not copy `reports` or `.env` from the old one. When enabling the new machine in APIMes, choose to start its traffic count over. Its first batch may then replace the old machine's sequence; APIMes keeps every receipt.

An older scheduling relay does not know the setting. It gets "US only" with it, so everyone still comes back, but it goes on waiting for the last usage. Install this version first.

## Limits on a forwarder

The scheduling relay bounds what a forwarder can cost it. The bounds are several times what a full machine needs:

| What | Limit |
| --- | --- |
| Questions, heartbeats aside | 200 a second, 4,000 at once |
| Changes to one computer | 2 a second, 120 at once |
| Pairings of one account | 1 every 2 seconds, 30 at once |
| Pairings altogether | 5 a second, 300 at once |
| Questions passed on to APIMes | 10 a second, 200 at once |
| Phones carried over to the scheduling relay | 300 connected, 15 connecting, 10 a second |
| Authorizations it records | expire within 60 seconds by the scheduling relay's clock |
| Traffic it claims | 250 MB a second, which is 1 Gbps each way |

For a faster network card set `APIMES_STUDIO_RELAY_FORWARDER_MAX_MBPS` on the scheduling relay. Traffic above the limit is not counted and shows up in APIMes as ignored.

## Pairings installed on a user's behalf

A forwarder can ask for a pairing only for a computer whose control connection it carries, within the rates above, and the origin is recorded. Nothing yet proves that the computer or phone itself asked: released versions send no signature, and requiring one would stop every one of them from pairing through a forwarder. The plan, each step safe with older peers:

1. The computer announces a capability `signed-install-v1` and signs the install (account, computer, phone, token hash, request id, time) with a key bound to the host key it already proves. The forwarder passes the signature on unread.
2. The scheduling relay verifies a signature whenever there is one, refuses a wrong one, and records whether the pairing was signed.
3. Once a computer has signed, the scheduling relay refuses unsigned installs for it, so a forwarder cannot drop the signature.
4. When unsigned installs are rare, refuse them through a forwarder for everyone. Older versions then pair through the scheduling relay.

## When something fails

- Forwarder silent for 45 seconds, or its traffic limit reached: the scheduling relay takes everyone back and keeps them until an administrator switches again.
- Scheduling relay silent for 45 seconds: the forwarder drops its connections so they reconnect there.
- Switch back to the US in APIMes before removing the forwarder settings or installing an older relay.
- A bot shared while switched from a computer on 0.0.7 or earlier names the forwarder's domain for good; newer versions always name the scheduling relay. Before retiring the machine, or when it stays down, point that domain at the scheduling relay, whose front must hold a certificate for it and route it. The relay itself accepts any host name.

## Graceful shutdown

Keep the receiving relay and reporting endpoint available until shutdown completes. SIGTERM and SIGINT allow up to 5 seconds for sockets and queued traffic, then use the remaining time through second 9 for reporting, including one retry. The process exits by second 10. An unconfirmed usage warning gives the combined byte count, including desktop traffic. A lost reply can leave delivery uncertain.

Compose already grants the relay 15 seconds. Docker's default 10 seconds leaves no margin for signal delivery and cleanup. Use a 15-second stop timeout for standalone containers. This deployment ships no systemd unit. If systemd manages it, verify the effective TimeoutStopSec covers the container grace period plus any wrapper cleanup.

## Opt-in receipt protocol and planned maintenance

The shutdown deadlines above describe legacy mode. A legacy process cannot prove its last report was committed exactly once. Installing a new binary does not protect the first stop. Keep that migration on hold unless the owner independently clears legacy connections, pending usage and ambiguous commits. Never infer settlement from health, quiet logs or elapsed time.

Enable in order, after verifying a persistent, private directory per node and a single writer. Keep the existing report URL and secret for legacy clients and other operations. The following variables use the prefix `APIMES_STUDIO_RELAY_`.

1. Configure distinct website v1 credentials per cell, including `hk`. Preserve the receipt table and the old endpoint.
2. On the combined scheduler set `BATCH_V1=1`, `BATCH_SECRET` for its configured cell ID and `HK_BATCH_SECRET` for forwarding. Set an independent random `MAINTENANCE_SECRET` on each enabled node. Use at least 32 random bytes per credential. Restrict `/v1/admin/maintenance/*` to local operators at ingress. Keep the authenticated forwarder path open for GET capabilities and POST batch and policy under `/v1/forwarder/site/report/`. Preserve the `x-relay-current` header so only current snapshots retire departed hosts.
3. On the forwarder set `BATCH_V1=1` and its own `MAINTENANCE_SECRET`. It uses the existing forwarder key to reach the scheduler. Website secrets stay on the scheduler. Compose persists `JOURNAL_DIR=/reports` in `./reports` owned by uid 1000. Elsewhere the journal defaults to `DATA_DIR`. Keep the same mount and path even when disabling v1. Monitor disk space and back up the journal together with route state and `relay-usage-review.json`. An unavailable or mismatched capability blocks v1 startup.

The journal seals each timed report before sending. The oldest batch retries first, up to three deliveries per tick. An outage grows the queue. A missing, conflicting or invalid receipt keeps the original batch. If an account is no longer authorized or a batch exceeds the website limit, stop maintenance and investigate without editing the journal. Unsealed increments remain in memory between ticks and are vulnerable to an unexpected crash.

### Bind a journal before starting v1

The package start script, direct Node, Dockerfile and Compose entry points all claim the journal before capability negotiation, database startup or listen. Provision a local, durable, private filesystem with working SQLite locks. Verify its device, mount and ownership independently. Keep the expected sender generation in trusted service configuration outside that filesystem. A copied snapshot can share the same generation. Never clone, rewind, unlink, replace or remount a live journal. SQLite cannot fence a second independent copy, a filesystem ignoring locks or a pre-guard binary.

* Fresh cell only, offline, with v1 configured and no generation set, run `node dist/init-report-volume.js` as the service user in the installed app with its service environment. The directory must already exist. For the supplied Compose project use `docker compose run --rm --no-deps relay node dist/init-report-volume.js`. Save the printed `APIMES_STUDIO_RELAY_JOURNAL_GENERATION` setting outside the volume before starting. Never run initialization automatically.
* Existing v1, use the original sender generation from the trusted deployment record and website receipts. Verify `SELECT cell,generation FROM sender WHERE id=1` offline on the independently identified volume. Stop on uncertainty. Never adopt whatever value a startup mount happens to contain.
* Missing identity, mismatched cell or generation, lock contention and missing files block startup. The exclusive SQLite connection remains open until exit. A crash releases its OS lock. Check persistent storage before letting a restart loop continue. Preserve the pin and directory even with `BATCH_V1=0`. A never-enabled legacy deployment without a journal or pin retains its old behavior.

### Planned stop, restart and host shutdown

Run one operation at a time. Install [guarded-action.sh](guarded-action.sh) separately on the scheduler host. Run it from the scheduler app directory with the service environment, trusted PATH, Node, Bash and flock. Use a private fixed file for `RELAY_OPERATOR_LOCK` and the exact direct-Node unit for `RELAY_SYSTEMD_UNIT`. For a paired deployment provide the operator process with `APIMES_STUDIO_RELAY_HK_LOCAL_PORT` (a private loopback tunnel to the forwarder admin port), `APIMES_STUDIO_RELAY_HK_MAINTENANCE_SECRET` and `APIMES_STUDIO_RELAY_HK_JOURNAL_GENERATION`. Keep website credentials on the scheduler. Caddy deliberately excludes admin routes. For the supplied Compose layout only, set `RELAY_COMPOSE_SSH_HOST` to the verified SSH alias for the same machine. Confirm the actual forwarder supervisor and paths first. Block the operation if unknown.

1. Inside each affected service environment run `node dist/maintenance.js pause` and inspect `node dist/maintenance.js status`. On Compose prefix with `docker compose exec -T relay`. For forwarder maintenance pause only the forwarder. For scheduler maintenance pause both services unless scheduler status reports `forwarderDisabled: true`. In that case pause only the scheduler. The gate skips the disabled peer and still verifies the local receipt. Existing connections, matching companions, renewals and reporting continue. Wait for natural closure. Never switch routing to evict users.
2. Run `/path/to/guarded-action.sh primary restart` or substitute `hk` for forwarder maintenance and `stop`, `reboot` or `poweroff` as needed. The gate polls once per second outside manager deadlines. It requires zero sessions, pending legs, assignments, metered and queued work, a fresh empty report after pause, a website receipt matching every field, and successful prepare. It seals the forwarder first and compares its receipt with the scheduler's confirmed peer receipt. Only the requested service is managed. A standalone primary checks its own receipt.
3. If work persists, interrupt the waiting gate and confirm no manager job started. Abort on any failed check or uncertain result. A failed gate can leave a node sealed. To cancel before handoff, run `guarded-action.sh primary resume` if the scheduler is paused, then `guarded-action.sh hk resume`. Resume checks the admission ID under the same operator lock. Direct CLI resume is disabled. Never race a manager job. Pause survives restart, seal and readiness must be earned again. After a successful operation verify exit status, mount identity, generation, pending batches and reporting on startup before resuming in the same order. Start a manually stopped Compose service explicitly after reboot.
4. For a coordinated rollback prepare both via `node dist/stop-gate.js primary` under the same operator lock, keep both sealed and verify the same processes before stopping forwarder then scheduler in one controlled job. Stop on any change. Do not run a second independent scheduler gate with the forwarder offline. Retain both journals and website receipts. Disable v1 only after reconciliation. Pending reports block a pinned downgrade. Older versions cannot enforce this check.

Route deploy, update, restart and scheduled host shutdown jobs through this procedure before invoking the manager. Restrict raw systemctl, D-Bus, login shutdown, Docker socket, signals and alternate automation to break-glass operators. Bind a reviewed wrapper with fixed root-owned configuration and arguments to the operator role. Do not grant arbitrary environment, shell or script execution. Confirm these controls and any shutdown inhibitors on each host before rollout. Deploy and resume must run from the same controller with the same lock inode as stop. The installer and remote Compose job also lock `.manager.lock` in the project. The installer refuses a live Compose relay. Serialize installation with starts and use Compose up only on a stopped project.

For direct Node with systemd `Restart=always`, use manager stop or restart after the gate. A self-exit may restart. A failing ExecStop can still lead to a signal and eventual kill. The 90-second systemd and 15-second Compose deadlines start only after the gate in this workflow. Raw manager actions, automatic shutdown, forced signals, power loss and crashes bypass the wrapper. The process can refuse ordinary signals while unprepared but cannot veto SIGKILL. Neither the wrapper nor the lock makes unsealed usage crash-safe. No service unit or host permission change is installed here.

A missing host stays protected until repeated heartbeats show it absent, the in-flight window has elapsed and the website accepts a current snapshot without active phones or hosts for that account. Historical retries cannot retire it. The scheduler remembers website-approved desktop accounts across restarts. That permission covers desktop usage only and expires after a current settled snapshot shows no active desktop beyond the lease and in-flight window. Keep both relays available until this is confirmed. Policy refresh can continue when delivery fails and does not acknowledge a failed batch.


### Manager handoff checks

A new process or resume changes the admission ID even when the container PID is still 1. The gate binds preparation to that ID. The wrapper checks it again with the expected generation and the service PID or container ID and start time. Compose commands have closed stdin so they cannot consume the remaining SSH script. The same container must exit with code 0. For direct systemd the unit must become inactive with a successful normal exit. Restart runs stop and start separately and checks that a new process responds paused with the original journal.

These checks cannot atomically fence a supervisor between the last read and signal delivery. Block rollout unless all starts, deploys, resumes and manager jobs share the controller lock and independent restarts are controlled during handoff. Keep admin credentials with that controller. A privileged client can bypass it. On lost SSH, changed identity, missing seal or ambiguous exit, check both managers and the remote lock before any retry or resume. An in-progress stop can still escalate. Do not infer a successful reboot from SSH disconnect.

For an isolated regression run use a disposable paired project and website. Run the full wrapper over SSH with an unpaused forwarder and verify nonzero exit with the same container running. Pause it, run `guarded-action.sh hk stop`, try a concurrent guarded resume and require refusal. After receipt confirmation require wrapper success and independently inspect the original container for `exited 0`. Repeat with restart and require a new admission ID. In a disposable empty project only, set the relay stop signal to SIGKILL before recreating it. After preparing it, require the wrapper to fail even when Compose reports a successful stop. Verify exit 137 independently.

## Multiple forwarders (opt in)

Deploy the compatible website and relay builds with flags off. Enable persistent batch v1 on every machine and confirm all journals are caught up. Keep one US scheduler. Schedule a controlled restart with the website configured for its authenticated primary cell and verify route_version 2 on that cell. Legacy report senders must be retired first.

On the scheduler remove the single FORWARDER_URL and FORWARDER_KEY pair. Set APIMES_STUDIO_RELAY_MULTI=1 and provide APIMES_STUDIO_RELAY_NODES as a JSON array, for example:

```json
[{"id":"hk","name":"香港","url":"https://a.example.test","enabled":true,"capacity":100,"limit_bytes":25000000000,"max_mbps":100},{"id":"b","name":"B","url":"https://b.example.test","enabled":true,"capacity":80,"limit_bytes":20000000000,"max_mbps":100}]
```

Use stable lowercase alphanumeric IDs starting with a letter. Preserve hk for the existing volume. Each origin needs its own DNS and certificate. Capacity counts assigned computers. The byte limit caps the admin setting. Set APIMES_STUDIO_RELAY_<ID>_KEY and _BATCH_SECRET separately for each uppercase ID using secret storage. For rotation use _PREVIOUS_KEY and _PREVIOUS_KEY_UNTIL for at most seven days. Never share keys between nodes. Give the operator environment the corresponding _LOCAL_PORT, _MAINTENANCE_SECRET, _JOURNAL_GENERATION and _SSH_HOST for guarded-action.sh.

On each forwarder use the compose template with APIMES_STUDIO_RELAY_MULTI=1, APIMES_STUDIO_RELAY_CELL_ID matching its ID, BATCH_V1 enabled, its own persistent journal, FORWARD_TO pointing to the scheduler and FORWARD_KEY matching only its own key (all relay variables use the APIMES_STUDIO_RELAY_ prefix). Keep website batch secrets on the scheduler. Do not copy the inventory onto a forwarder.

Check reported health, route one test account, compare cell totals and receipts, then change the default. After failure only an explicit retry clears fallback. To retire a node stop admissions, move all assignments, drain pending usage, verify the stop gate, disable and remove from inventory after shutdown. Keep historical IDs and volumes reserved. For downgrade move everyone to US, clear exceptions, settle all machines and verify legacy settings before disabling flags together. Never roll back one live writer independently.

When switching to another forwarder, generate a new pairing code for any code that has not been scanned. Before downgrading to an older single-forwarder release, return everyone to the US and settle every outstanding report. Unconfirmed batches and held usage may overlap. Never add them together during review. Retain the disk of a disabled machine until all outstanding usage is reconciled.

In fleet mode the scheduler marks current forwarder batches with X-Relay-Current and X-Relay-Online. The latter is a base64 bitmap in payload account order, least significant bit first. An older batch carries no current marker. This metadata controls presence only. The original batch payload and receipt digest remain unchanged.

### Register forwarding nodes from the admin page

Leave fleet mode off until the website has migration 159, the scheduler has the registry build and every participating machine has its own pinned batch v1 volume. Keep existing static entries during migration. For a new installation the static list may be empty. Set the following once in secret storage and deployment configuration.

* Website uses STUDIO_RELAY_MULTI_PRIMARY, the existing primary batch credential, STUDIO_RELAY_REGISTRY_DOMAIN and STUDIO_RELAY_REGISTRY_ROOT.
* Scheduler uses APIMES_STUDIO_RELAY_MULTI=1, APIMES_STUDIO_RELAY_BATCH_V1=1, APIMES_STUDIO_RELAY_REGISTRY_DOMAIN and APIMES_STUDIO_RELAY_REGISTRY_ROOT. Match the website domain suffix and independent random registration root of at least 32 bytes. Never distribute the root to a node. Rotating the root requires coordinated maintenance.
* The scheduling role contributes no fallback capacity. Only enable APIMES_STUDIO_RELAY_FALLBACK_ENABLED=1 with a positive APIMES_STUDIO_RELAY_FALLBACK_CAPACITY and comma-separated APIMES_STUDIO_RELAY_VERIFIED_CLIENTS after real compatibility checks on those versions. Direct traffic on active connections is valid for at most 45 seconds. A scheduling response or bridged phone is insufficient. Missing evidence blocks maintenance when no other eligible route exists.

1. Prepare a controlled DNS name under the suffix, TLS, the existing Caddy ingress and a private reports volume. Preserve the X-Relay-Writer header on the authenticated report path. Restrict maintenance endpoints to the operator network. Keep the scheduler reachable from all nodes.
2. Use install.sh and compose.yml on the new machine. Set its own cell ID, domain, scheduler address, independent maintenance credential and MULTI and BATCH_V1 flags. Initialize a fresh report volume once with init-report-volume and pin the printed generation outside the volume. Register that UUID, ID, name, HTTPS origin, capacity, bandwidth and traffic ceiling under admin step-up. Store the one-time deployment key as APIMES_STUDIO_RELAY_FORWARD_KEY on this node before starting it. Do not log or share it. Wait for the scheduler to apply registration. Verify both heartbeat and HTTPS health before resuming admission.
3. Stop new assignments on the retiring node, move fixed policies explicitly and allow old sessions to finish. Start draining and wait for the node to seal. If no replacement qualifies, leave the node intact. Restore capacity or fix policy first. The emergency disable operation remains separate and may disconnect sessions.
4. Reconcile and retire only after fresh status, no sessions, no outstanding reports, matching final receipt and matching account digest. Retain both journals. A report authorized before disconnection can retry with the same sequence. Newly presented usage beyond the five-minute tail window stays pending for review. Never sum held and unconfirmed copies. After retirement and scheduler acknowledgement stop the sealed instance. A rejoin uses a fresh volume, generation and credential. Keep historical volumes read-only.
5. For legacy data retain the independent maintenance-window audit and final receipt. Missing or uncertain last usage blocks retirement. An audit baseline does not establish full historical equality. No automatic adjustment is made. Never infer a safe downgrade from an empty queue or exit code. Leave the scheduler online during per-node work. Its outage also affects pairing, assignment, verification, revocation and settlement for every node.

If registration succeeds with a wrong address or the response is lost, wait for the scheduler to acknowledge the unused generation. Withdraw only before first contact. An authenticated startup, unknown generation, writer, outstanding work or usage history blocks withdrawal. Wait until the old row disappears before registering a corrected address with a new generation and deployment key. Upgrade the scheduler and website together before using withdrawal. Keep the scheduler journal and retirement history across restarts.

For legacy retirement the offline reviewer must bind the final receipt and the comparable sealed-generation account digest to the audit reference. Store that digest as account_digest. Preserve earlier usage evidence separately. A matching digest cannot prove completeness before the baseline. Missing evidence, including an uncertain final report, requires further offline review.

Withdrawal is a request. The scheduler persists the pending policy before freezing that generation. A matching policy report confirms the freeze or reports the existing writer. The website checks the books again under the cell lock before retiring. If first contact wins, the node stays manageable. A lost reply is retried through normal policy reports. Do not remove the volume while confirmation is pending. A previous generation’s reviewed usage is acceptable only when the exact resolved snapshot is recorded in its retirement proof. Earlier records without that evidence require manual review.
