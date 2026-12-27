# Desktop link rollout and rollback

## Release order

1. Upgrade every authorization service instance with STUDIO_DESKTOP_RENEW_ENABLED unset. Wait for old processes to leave rotation. Verify that legacy desktop lease, consume and watch still succeed. Keep the existing mobile endpoints. Studio and relay require no database migration. Check authorization service migrations separately.
2. From cloud build the relay image with `docker build -f apps/relay/Dockerfile -t desktop-link-candidate .`. Record the previous image digest and configuration. Use the existing private deployment pipeline for a staging cell, then drain and replace one cell at a time, including every instance serving /v1/desktop. Keep STUDIO_DESKTOP_CONTINUITY_DISABLED unset. The relay announces resume support to desktops as `desktopResumeV2` in its challenge. Never announce the earlier name `correlated`: 0.0.6 nightly builds up to nightly.366 act on it but drop routes on compressed replies. They ignore the new name and keep one route. Verify desktopRenewV1 on internal consume and watch, correlated lease acknowledgements, 4006 on natural expiry and 4005 on device_limit. Check old desktop pairs and a phone session before increasing traffic. The relay retries a failed consume for an established session until its current ticket ends, following Retry-After. A client that sends no request ids, meaning an older one or any client while STUDIO_DESKTOP_CONTINUITY_DISABLED=1, waits at most about 10 seconds for that. The relay then closes with 4001 and the client pairs again. If Retry-After outlasts the ticket of a client that does send them, the relay closes in the last 10 seconds of the ticket for the same reason. A 401 invalid_token on consume or watch means the relay's own secret was refused. It never ends a session by itself, so alert on it. Sessions then last until their tickets end. Only rows in a successful watch answer revoke sessions. A client renews each ticket after about 7 seconds and sends a fresh one when a correlated relay stays silent for 5 seconds, so expect about 1.4 times the previous lease and consume rate per connected endpoint. A new client on an old relay still drops when consume fails, so replace relays first.
3. Enable STUDIO_DESKTOP_RENEW_ENABLED=1 uniformly on the authorization service. STUDIO_DESKTOP_OFFLINE_SECONDS defaults to 300 and may be 0 or 30–300. A reduction affects future grants only. Verify a paired renewal, a pending peer and a revocation with synthetic staging accounts. Watch rejection rates, timeouts, account occupancy, memory, relay backlog and phone latency. Exclude credentials, payloads and device identifiers from logs.
4. Release Studio with both endpoints negotiating capabilities. Mixed versions or an old relay retain legacy leases. Independent authorization never replaces a relay ticket. Monitor reconnect duration, duplicate operations, unknown results and authorization failures. Stop expansion on any unauthorized dispatch or duplicate write.

## Disable and roll back

Studio reads APIMES_STUDIO_DISABLED_DESKTOP_FEATURES at startup. Comma-separated switches are renew, grace, resume, migration, heartbeat and notice. Disabling a prerequisite can also disable dependent features. Stop new negotiation and independent renewals in the client rollout first. Retain revocation monitoring and server support until no active renewals remain and at least 300 seconds have elapsed since the last grant. If renewals continue, keep the compatible backend. An unreachable process may retain its existing direct or peer connection until the earlier of the original joint offline deadline and subscription expiry.

Disable the backend feature uniformly, then drain the relay cells and restore the recorded digest or restart with STUDIO_DESKTOP_CONTINUITY_DISABLED=1. Roll back authorization service binaries last. Cell shutdown discards all in-memory pairs and forwarding queues, including mobile connections on that cell. Legacy clients reconnect under their original rules. Negotiated desktop sessions require both endpoints alive, valid authorization and a compatible replacement path within 90 seconds to resume. Otherwise reconnect with fresh authentication and reconcile unknown writes manually. No relay database can recover pending operations.

## Relay logs

The relay writes one JSON line when a desktop connection ends (`apimes_relay_desktop_ended`) and one when a ticket check fails (`apimes_relay_desktop_check_failed`). `link` is random for each pair and matches its two ends. `first` is the end whose connection ended the link, or `relay`. The other end then shows `peer_ended`. `reason` tells the cause, and `code` is the close code received from that client or sent to it. For checks, `outcome` separates `refused` from `temporary`, and `status` is the HTTP status, or null without an answer. Repeats of one reason on one end of a pairing within a minute are counted in `suppressed` on a closing line, which describes the latest. Desktops measure the heartbeat themselves, so a heartbeat timeout shows as `client_closed`, usually with 1006. The lines hold no tickets, accounts, addresses or computer names.

## Isolation checks

Run the Desktop link isolation workflow before merging. The 30-minute outage check runs on a local machine with `outage.mts` (see below), so the hosted desktop-link-30m label is optional. Only use disposable GitHub-hosted runners for network faults.

## Reports from users

The 24-hour and 72-hour soaks were cancelled and never completed, so neither merging nor release depends on them. Nothing has shown that a link survives that long. Watch the diagnostic reports users choose to send instead. Each one carries a `desktop-link-history` record: the last 50 drops, route changes, recoveries, full queues and ended sessions on that computer, kept across restarts, with times, side, route, a fixed reason code and the recovery time. It holds no addresses, computer names, accounts, tickets, paths or terminal content. Nothing is sent automatically.

## Local qualification

The soak below is kept as an optional tool.


Use an isolated macOS or Linux checkout pinned to the reviewed commit with Node 24, installed workspace dependencies, Python 3.10+ and the Playwright Chromium headless shell. Run from the repository root. The supervisor sets APIMES_STUDIO_BACKGROUND_LAUNCH=1. Each group gets a private /tmp directory, ephemeral ports, two Node endpoints and a loopback test hub. The peer group also launches two headless browsers with no STUN servers. Use synthetic data only. No Studio profile or production services are needed.

Start the three groups together. Keep the printed paths if you change shells.

```sh
soak=config/scripts/desktop-link/soak.py
for route in direct peer relay; do seconds=86400; if [ "$route" = direct ]; then seconds=259200; fi; python3 "$soak" start "$route" "$seconds"; done
```

For each printed path set DIR to that path. Read progress and the final result with one command.

```sh
python3 config/scripts/desktop-link/soak.py status "$DIR"
```

Archive the final status JSON outside the run directory. To stop and remove one group use the following command.

```sh
python3 config/scripts/desktop-link/soak.py clean "$DIR"
```

The relay group runs at 120 Mbps so that it can move as much as the others. Add `--mbps 3` for the production limit. It then sends up to 2 MB about every 40 seconds and allows more time for each transfer.

For a blocking run use `python3 config/scripts/desktop-link/soak.py run direct 900`. Only a passing run exits zero. Background start returns once status exists. Status exits zero while running or passed. Check state before accepting a result. A dead supervisor with a stale running record reports interrupted. A controlled stop also marks interrupted. Never treat a missing report as a pass. Fault checks with `run direct 3 --fault loss`, duplicate and leak must each exit nonzero. Verify the host ledger or timer growth in status.

Endpoints update counts every five seconds, sample RSS and active timers each minute and rebind a logical carrier about every five minutes (every minute in runs under five minutes) over the same transport. Every 6 to 10 seconds they also send 1 to 4 MB, up and down in turn, and hold every frame for 1 to 3 seconds inside each transfer. A transfer that takes over 30 seconds or arrives changed fails the run. `large` and `stalls` in status count them. Next to that, both sides send about 200 messages of 120 bytes a second, and a lost, repeated or misplaced one fails the run. `small` and `smallReceived` count them and `smallLate` is the longest wait in milliseconds. Status includes the commit, uncommitted paths, duration, route, writes, completions, duplicate, missing and unauthorized writes, disconnections and reason, peak queue size, memory and timer curves. The supervisor samples process trees every two seconds. The first hour is warmup. Compare final hour median endpoint RSS with hour two, allowing 10% growth. Allow at most five extra timers (15 on the relay route, where finished reports leave short-lived timers behind), no disconnects or ledger errors, at least 10,000 acknowledged writes and exact final reconciliation. A continuous 72-hour run records checkpoint24h after an acknowledged matching write and resource checks. Neither is required before merging or release. If you do run them, restart affected groups after changes to connection, authorization, migration, replay or relay behavior.

Reserve three CPU cores and 4.5 GiB of RSS for the three groups plus OS headroom. Per group the watchdog aborts above 1536 MiB RSS or over one core for seven consecutive samples. Node old space is limited to 192 MiB per process. The young generation is limited to 16 MiB semi-spaces, because an idle one otherwise counts 128 MiB against that limit and keeps V8 collecting. Browser pages are limited to 64 MiB, so a leak ends the page, and exchange frames with Node over a local socket, because the debugging protocol leaves more garbage than the link itself. `memoryMiB` in status splits RSS into Node and the rest, mostly Chromium, once a minute. Allow 1 GiB of temporary disk for Chromium profiles and reports in addition to dependencies. The supervisor overwrites JSON reports and discards child console output. Sample counts are bounded by 72 hours.

The soak exercises DesktopPath and DesktopDelivery with synthetic authorization and transcripts over real loopback WebSocket, Chromium host UDP or local WebSocket forwarding. It does not measure public NAT traversal, mobile performance or the cloud control plane. The isolated workflow verifies external ICE candidates and symmetric fallback. Its direct, peer and udp scenarios also send a few messages of 1 MB. A transfer may take 30 seconds, or 90 on the weak udp network. Use `bash config/scripts/desktop-link/local.sh switch 1` for 600 directed migrations. Use the separate product scripts for authenticated encryption and a local production relay instance. They need the cloud workspace dependencies and a built relay contract. Set APIMES_STUDIO_BACKGROUND_LAUNCH=1 before launching them with Node and --import tsx. Run outage.mts with direct or peer and 60 or 1800 seconds, relay-restart.mts for interrupted receipts, and product-files.mts or drop-import.mts with direct, peer or relay. The --quick option on file scripts reduces payload size. Keep all test files under /tmp and check available space first.
