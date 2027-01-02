# Forwarder

A second relay machine that carries traffic for the scheduling relay. It keeps no pairing or message store. With v1 enabled it retains pending usage and the latest receipt locally. For live authorization it asks the scheduling relay, which checks every request against the accounts switched to this machine. An administrator switches accounts in APIMes; everyone stays on the scheduling relay until then.

The only secret the two share is the forwarder key. Changing it on the scheduling relay revokes this machine.

## Install

1. Point a domain at the machine and open TCP 80 and 443. Docker with Compose is required.
2. `./deploy.sh root@host <git ref>` builds and uploads without starting anything.
3. Fill in `/opt/apimes-forwarder/.env` on the machine, then `docker compose -f /opt/apimes-forwarder/compose.yml up -d`.
4. On the scheduling relay, set `APIMES_STUDIO_RELAY_FORWARDER_URL` (this machine's https origin) and `APIMES_STUDIO_RELAY_FORWARDER_KEY` (`APIMES_STUDIO_RELAY_FORWARD_KEY` from `.env`), and restart it.
5. APIMes shows the machine as working within about a minute. Both machines need synchronised clocks, because sign-in tokens expire.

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
3. On the forwarder set `BATCH_V1=1` and its own `MAINTENANCE_SECRET`. It uses the existing forwarder key to reach the scheduler. Website secrets stay on the scheduler. Compose persists `JOURNAL_DIR=/reports` in `./reports` owned by uid 1000. Elsewhere the journal defaults to `DATA_DIR`. Keep the same mount and path even when disabling v1. Monitor disk space and back up the journal together with route state. An unavailable or mismatched capability blocks v1 startup.

The journal seals each timed report before sending. The oldest batch retries first, up to three deliveries per tick. An outage grows the queue. A missing, conflicting or invalid receipt keeps the original batch. If an account is no longer authorized or a batch exceeds the website limit, stop maintenance and investigate without editing the journal. Unsealed increments remain in memory between ticks and are vulnerable to an unexpected crash.

### Stop one enabled node

Run the following commands inside the service environment. On Compose prefix each Node command with `docker compose exec -T relay`. Keep the scheduler available while the forwarder has any connections or unsettled reports. Verify the forwarder's own status before servicing its scheduler, including desktop activity. Do not change routing to force users off.

1. Run `node dist/maintenance.js pause`. Existing connections, pending data legs, matching desktop companions, renewals and timed reports continue. Use `node dist/maintenance.js resume` to cancel, including after preparation.
2. Run `node dist/maintenance.js status`. Wait for natural closure and a confirmed empty activity snapshot after pause. Check connection, bridge, reservation, queue, request and pending byte counts, plus `batches`, `pendingPeer` and `reporting`. Compare `receipt` and `peerReceipt` with the matching website GET `/receipt?cell=...&generation=...&sequence=...` under the report URL. Verify cell, generation, sequence, digest and day against each node's own receipt. Any gap, unknown legacy state or persistent user means cancel the stop.
3. Gate the service manager **before** requesting a stop. For Compose use `docker compose exec -T relay node dist/maintenance.js prepare && docker compose stop relay`. For systemd run `node dist/maintenance.js prepare && systemctl stop "$unit"` from the installed app directory with the service environment. Never rely on an ExecStop failure to veto a stop. Prepare requires zero work and seals admission and timers. The process rechecks on SIGTERM/SIGINT, but cannot prevent a supervisor from escalating to SIGKILL. Serialize operator commands.
4. To roll back, clear and verify the forwarder first, then the scheduler. Disable v1 only with the original journal mounted and both receipts reconciled. New code refuses a pending downgrade. Older binaries cannot enforce this check. Preserve website receipts and all live data. Never rewind a journal or replace the live database with a snapshot.

A missing host stays protected until repeated heartbeats show it absent, the in-flight window has elapsed and the website accepts a current snapshot without active phones or hosts for that account. Historical retries cannot retire it. The scheduler remembers website-approved desktop accounts across restarts. That permission covers desktop usage only and expires after a current settled snapshot shows no active desktop beyond the lease and in-flight window. Keep both relays available until this is confirmed. Policy refresh can continue when delivery fails and does not acknowledge a failed batch.
