#!/usr/bin/env bash
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted ]]
scenario=$1
outage=$2
base=config/scripts/desktop-link
dir=$(mktemp -d /tmp/desktop-link.XXXXXXXX)
namespaces=()
diagnostics(){
 for ns in r1 r2; do echo "namespace=$ns routes"; sudo ip -n "$ns" route; echo "namespace=$ns conntrack"; sudo ip netns exec "$ns" conntrack -L -p udp 2>&1 || true; echo "namespace=$ns nft"; sudo ip netns exec "$ns" nft -a list ruleset 2>&1 || true; echo "namespace=$ns nat"; sudo ip netns exec "$ns" iptables -t nat -nvx -L || true; echo "namespace=$ns filter"; sudo ip netns exec "$ns" iptables -nvx -L || true; done
}
cleanup(){
 for ns in "${namespaces[@]}"; do
   sudo ip netns pids "$ns" | xargs -r sudo kill -KILL 2>/dev/null || true
   sudo ip netns del "$ns" || true
 done
 rm -r "$dir"
}
trap 'code=$?; if [[ $code != 0 ]]; then diagnostics; fi; cleanup; exit $code' EXIT
trap 'exit 1' INT TERM
for ns in hub r1 r2 host device; do
 sudo ip netns add "$ns"
 namespaces+=("$ns")
 sudo ip -n "$ns" link set lo up
done
inside(){ local ns=$1; shift; sudo ip netns exec "$ns" "$@"; }
user_run(){ local ns=$1; shift; inside "$ns" sudo -u "$(id -un)" env PATH="$PATH" APIMES_STUDIO_BACKGROUND_LAUNCH=1 "$@"; }
pair(){
 sudo ip -n "$1" link add "$2" type veth peer name "$4" netns "$3"
 sudo ip -n "$1" link set "$2" up
 sudo ip -n "$3" link set "$4" up
}
sudo ip -n hub link add sw type bridge
sudo ip -n hub link set sw up
sudo ip -n hub addr add 198.18.0.1/24 dev sw
for n in 1 2; do
 side=host
 if [[ $n == 2 ]]; then side=device; fi
 pair hub "v$n" "r$n" wan
 pair "r$n" lan "$side" eth0
 sudo ip -n hub link set "v$n" master sw
 sudo ip -n "r$n" addr add "198.18.0.1$n/24" dev wan
 sudo ip -n "r$n" addr add "10.$n.0.1/24" dev lan
 sudo ip -n "$side" addr add "10.$n.0.2/24" dev eth0
 sudo ip -n "$side" route add default via "10.$n.0.1"
 inside "r$n" sysctl -q -w net.ipv4.ip_forward=1 net.ipv4.conf.all.rp_filter=0 net.ipv4.conf.default.rp_filter=0
 inside "r$n" iptables -P INPUT DROP
 inside "r$n" iptables -P FORWARD DROP
 inside "r$n" iptables -A INPUT -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
 inside "r$n" iptables -A FORWARD -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
 inside "r$n" iptables -A FORWARD -i lan -o wan -j ACCEPT
 if [[ $scenario == symmetric ]]; then
   inside "r$n" iptables -t nat -A POSTROUTING -o wan -p udp --dport 3478 -j SNAT --to-source "198.18.0.1$n:31000-31999"
   inside "r$n" iptables -t nat -A POSTROUTING -o wan -p udp -j SNAT --to-source "198.18.0.1$n:41000-41999"
 fi
 inside "r$n" iptables -t nat -A POSTROUTING -o wan -j SNAT --to-source "198.18.0.1$n"
done
iface=eth0
if [[ $scenario == direct || $scenario == tcp ]]; then
 pair host data device data
 sudo ip -n host addr add 10.8.0.1/24 dev data
 sudo ip -n device addr add 10.8.0.2/24 dev data
 iface=data
fi
node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64url'))" > "$dir/seed"
user_run hub python3 "$base/stun.py" &
user_run hub node --import tsx "$base/hub.mts" "$dir" 198.18.0.1 &
hub_pid=$!
wait_file(){
 for _ in {1..600}; do
   if [[ -e $1 ]]; then return; fi
   sleep .1
 done
 return 1
}
wait_file "$dir/port"
runtime=$((outage+12))
user_run host node --import tsx "$base/endpoint.mts" "$dir" host "$scenario" 198.18.0.1 10.8.0.1 "$runtime" &
host_pid=$!
user_run device node --import tsx "$base/endpoint.mts" "$dir" device "$scenario" 198.18.0.1 10.8.0.1 "$runtime" &
device_pid=$!
wait_file "$dir/device-ready"
wait_file "$dir/host-ready"
case "$scenario" in
 direct|peer)
   touch "$dir/stop-hub"
   wait "$hub_pid"
   rm "$dir/stop-hub"
   sleep "$outage"
   user_run hub node --import tsx "$base/hub.mts" "$dir" 198.18.0.1 &
   ;;
 tcp|udp)
   for loss in 1 5 100 0; do
     echo "scenario=$scenario loss=$loss%"
     for side in host device; do
       inside "$side" tc qdisc replace dev "$iface" root netem delay 75ms 75ms loss "$loss%"
     done
     if [[ $loss == 100 ]]; then sleep 2; else sleep 5; fi
   done
   if [[ $scenario == udp ]]; then
     for side in host device; do
       inside "$side" tc qdisc del dev "$iface" root
     done
     touch "$dir/upload"
     wait_file "$dir/upload-started"
     sleep 3
     echo "scenario=udp upload=500kbit"
     inside device tc qdisc add dev "$iface" root netem rate 500kbit
     sleep 12
     rm "$dir/upload"
     for side in host device; do
       inside "$side" tc qdisc replace dev "$iface" root netem delay 75ms 75ms
     done
   fi
   ;;
esac
wait "$device_pid"
wait "$host_pid"
mkdir -p "$RUNNER_TEMP/desktop-results"
cp "$dir"/{host,device}.json "$RUNNER_TEMP/desktop-results/"
