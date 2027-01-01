# Forwarder

A second relay machine that carries traffic for the scheduling relay. It keeps no accounts, pairings or messages: it asks the scheduling relay, which checks every request against the accounts switched to this machine. An administrator switches accounts in APIMes; everyone stays on the scheduling relay until then.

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
