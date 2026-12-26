# Desktop link rollout and rollback

## Release order

1. Upgrade every authorization service instance with STUDIO_DESKTOP_RENEW_ENABLED unset. Wait for old processes to leave rotation. Verify that legacy desktop lease, consume and watch still succeed. Keep the existing mobile endpoints. Studio and relay require no database migration. Check authorization service migrations separately.
2. From cloud build the relay image with `docker build -f apps/relay/Dockerfile -t desktop-link-candidate .`. Record the previous image digest and configuration. Use the existing private deployment pipeline for a staging cell, then drain and replace one cell at a time, including every instance serving /v1/desktop. Keep STUDIO_DESKTOP_CONTINUITY_DISABLED unset. Verify desktopRenewV1 on internal consume and watch, correlated lease acknowledgements, 4006 on natural expiry and 4005 on device_limit. Check old desktop pairs and a phone session before increasing traffic.
3. Enable STUDIO_DESKTOP_RENEW_ENABLED=1 uniformly on the authorization service. STUDIO_DESKTOP_OFFLINE_SECONDS defaults to 300 and may be 0 or 30–300. A reduction affects future grants only. Verify a paired renewal, a pending peer and a revocation with synthetic staging accounts. Watch rejection rates, timeouts, account occupancy, memory, relay backlog and phone latency. Exclude credentials, payloads and device identifiers from logs.
4. Release Studio with both endpoints negotiating capabilities. Mixed versions or an old relay retain legacy leases. Independent authorization never replaces a relay ticket. Monitor reconnect duration, duplicate operations, unknown results and authorization failures. Stop expansion on any unauthorized dispatch or duplicate write.

## Disable and roll back

Studio reads APIMES_STUDIO_DISABLED_DESKTOP_FEATURES at startup. Comma-separated switches are renew, grace, resume, migration, heartbeat and notice. Disabling a prerequisite can also disable dependent features. Stop new negotiation and independent renewals in the client rollout first. Retain revocation monitoring and server support until no active renewals remain and at least 300 seconds have elapsed since the last grant. If renewals continue, keep the compatible backend. An unreachable process may retain its existing direct or peer connection until the earlier of the original joint offline deadline and subscription expiry.

Disable the backend feature uniformly, then drain the relay cells and restore the recorded digest or restart with STUDIO_DESKTOP_CONTINUITY_DISABLED=1. Roll back authorization service binaries last. Cell shutdown discards all in-memory pairs and forwarding queues, including mobile connections on that cell. Legacy clients reconnect under their original rules. Negotiated desktop sessions require both endpoints alive, valid authorization and a compatible replacement path within 90 seconds to resume. Otherwise reconnect with fresh authentication and reconcile unknown writes manually. No relay database can recover pending operations.

## Isolation checks

Run the Desktop link isolation workflow including the desktop-link-30m label before merging. Only use disposable GitHub-hosted runners for network faults. For a separate local soak use `bash config/scripts/desktop-link/local.sh soak 86400` or 259200 seconds. It uses synthetic authority and local transports. It cannot establish NAT traversal or production service availability.
