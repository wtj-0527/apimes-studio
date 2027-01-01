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
- Invites for shared computers made while switched name the forwarder's domain. Before retiring the machine, point that domain at the scheduling relay.
