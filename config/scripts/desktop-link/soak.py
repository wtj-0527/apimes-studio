"""Run a bounded desktop link qualification on macOS or Linux."""

import argparse
import json
import os
from pathlib import Path
import secrets
import shutil
import signal
import statistics
import subprocess
import sys
import tempfile
import time

base = Path(__file__).resolve().parent
parser = argparse.ArgumentParser()
parser.add_argument("action", choices=["start", "run", "status", "clean"])
parser.add_argument("target")
parser.add_argument("seconds", type=int, nargs="?", default=900)
parser.add_argument("--fault", choices=["loss", "duplicate", "leak"], default=None)
parser.add_argument("--mbps", type=int, choices=[3, 120], default=120)
parser.add_argument("--root")
args = parser.parse_args()
os.environ.update(APIMES_STUDIO_BACKGROUND_LAUNCH="1")
if args.action in ("status", "clean"):
    root = Path(args.target)
    if (
        root.parent != Path("/tmp")
        or not root.name.startswith("link-soak-")
        or root.is_symlink()
        or root.stat().st_uid != os.getuid()
    ):
        sys.exit("invalid directory")
    result = json.loads((root / "status.json").read_text())
    process = subprocess.run(
        ["ps", "-p", str(result["pid"]), "-o", "command="],
        capture_output=True,
        text=True,
    )
    running = "soak.py run " in process.stdout and str(root) in process.stdout
    if args.action == "clean":
        if running and result["state"] == "running":
            os.kill(result["pid"], signal.SIGTERM)
            for _ in range(100):
                if json.loads((root / "status.json").read_text())["state"] != "running":
                    break
                time.sleep(0.1)
            else:
                sys.exit("shutdown incomplete")
        shutil.rmtree(root)
        sys.exit(0)
    if not running and result["state"] == "running":
        result["state"] = "interrupted"
    print(json.dumps(result))
    sys.exit(0 if result["state"] in ("passed", "running") else 1)

route = args.target
assert route in ("direct", "peer", "relay") and 1 <= args.seconds <= 259200
if args.action == "start":
    root = Path(tempfile.mkdtemp(prefix="link-soak-", dir="/tmp"))
    runner = subprocess.Popen(
        [
            sys.executable,
            str(base / "soak.py"),
            "run",
            *sys.argv[2:],
            "--root",
            str(root),
        ],
        start_new_session=True,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    for _ in range(100):
        if (root / "status.json").exists():
            break
        if runner.poll() is not None:
            sys.exit("startup failed")
        time.sleep(0.1)
    else:
        runner.terminate()
        sys.exit("startup timeout")
    print(root)
    sys.exit(0)
if not args.root:
    root = tempfile.mkdtemp(prefix="link-soak-", dir="/tmp")
    os.execv(
        sys.executable,
        [sys.executable, str(base / "soak.py"), *sys.argv[1:], "--root", root],
    )
root = Path(args.root)
assert (
    root.parent == Path("/tmp")
    and root.name.startswith("link-soak-")
    and not root.is_symlink()
    and root.stat().st_uid == os.getuid()
    and not any(root.iterdir())
)
print(root, flush=True)
result = {
    "state": "running",
    "route": route,
    "pid": os.getpid(),
    "commit": subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip(),
    "uncommitted": subprocess.check_output(
        ["git", "status", "--porcelain"], text=True
    ).splitlines(),
    "seconds": args.seconds,
    "fault": args.fault,
    "mbps": args.mbps if route == "relay" else None,
}


def publish():
    result["updated"] = time.time()
    for side in ("host", "device"):
        try:
            result[side] = json.loads((root / (side + ".json")).read_text())
        except (FileNotFoundError, json.JSONDecodeError):
            pass
    (root / "status.tmp").write_text(json.dumps(result))
    (root / "status.tmp").replace(root / "status.json")


publish()
children = []


def launch(name, *params):
    log = (root / f"{name}.log").open("ab")
    proc = subprocess.Popen(
        [
            "node",
            "--max-old-space-size=192",
            # An idle young generation otherwise keeps 128 MiB, which counts against the cap
            # above and leaves V8 collecting without pause.
            "--max-semi-space-size=16",
            "--import",
            "tsx",
            str(base / (name + ".mts")),
            str(root),
            *params,
        ],
        start_new_session=True,
        stdout=log,
        stderr=subprocess.STDOUT,
    )
    children.append(proc)
    return proc

def rotate_logs():
    for path in root.glob("*.log"):
        if path.stat().st_size > 2 * 1024 * 1024:
            data = path.read_bytes()[-1024 * 1024 :]
            path.write_bytes(data)


def interrupt(*_):
    raise KeyboardInterrupt


signal.signal(signal.SIGTERM, interrupt)
start = time.monotonic()
state = "failed"
try:
    os.nice(10)
    (root / "seed").write_text(secrets.token_urlsafe(32))
    if route == "relay":
        launch("relay-soak", str(args.seconds), str(args.mbps), args.fault or "")
    else:
        relay = launch("hub", "127.0.0.1")
        while not (root / "port").exists():
            if relay.poll() != None or time.monotonic() - start > 20:
                raise RuntimeError("environment: hub unavailable")
            time.sleep(0.1)
    for side in () if route == "relay" else ("host", "device"):
        launch(
            "endpoint",
            side,
            route,
            "127.0.0.1",
            "127.0.0.1",
            str(args.seconds),
            args.fault or "",
        )
    high = 0
    result.update(memoryMiB=[], cpu=[])
    while True:
        exits = [p.poll() for p in children]
        publish()
        rotate_logs()
        if "checkpoint24h" not in result and all(
            result.get(side, {}).get("checkpoint", 0) > 0 for side in ("device", "host")
        ):
            host, device = result["host"], result["device"]
            for endpoint in (host, device):
                memory = endpoint["memory"]
                timers = endpoint["timers"]
                if (
                    len(memory) < 120
                    or statistics.median(memory[-60:])
                    > statistics.median(memory[60:120]) * 1.1
                    or statistics.median(timers[-60:]) > statistics.median(timers[60:120]) + 5
                    or any(endpoint["counters"].values())
                ):
                    raise RuntimeError("24h resources or ledger")
            if (
                device["checkpoint"] < 10000
                or device["checkpoint"] != host["checkpoint"]
            ):
                raise RuntimeError("24h reconciliation")
            result["checkpoint24h"] = {
                "completed": device["checkpoint"],
                "writes": host["checkpoint"],
                "time": time.time(),
            }
        hub, ends = ([None], exits) if route == "relay" else (exits[:1], exits[1:])
        if hub != [None] or any(code not in (None, 0) for code in ends):
            raise RuntimeError("endpoint failure")
        if all(code == 0 for code in ends):
            if (
                result["host"]["writes"] != result["device"]["completed"]
                or not result["host"]["writes"]
            ):
                raise RuntimeError("reconciliation")
            state = "passed"
            break
        if time.monotonic() - start > args.seconds + (180 if args.mbps == 3 else 90):
            raise RuntimeError("deadline")
        rows = subprocess.check_output(
            ["ps", "-axo", "pid=,ppid=,rss=,%cpu=,comm="], text=True
        )
        table = [line.split(None, 4) for line in rows.splitlines()]
        ids = {str(p.pid) for p in children}
        for _ in range(8):
            ids.update(pid for pid, parent, *_ in table if parent in ids)
        rss, cpu = [
            sum(float(row[i]) for row in table if row[0] in ids) for i in (2, 3)
        ]
        result["peakKiB"] = max(rss, result.get("peakKiB", 0))
        result["peakCpu"] = max(cpu, result.get("peakCpu", 0))
        # One sample a minute shows whether Node or the rest, mostly Chromium, grows.
        if time.monotonic() - start > 60 * len(result["memoryMiB"]) + 30:
            node = sum(
                float(row[2])
                for row in table
                if row[0] in ids and Path(row[4]).name == "node"
            )
            result["memoryMiB"].append(
                {"node": round(node / 1024), "other": round((rss - node) / 1024)}
            )
            result["cpu"].append(round(cpu))
        high = high + 1 if cpu > 100 else 0
        if high > 6 or rss > 1536 * 1024:
            raise RuntimeError("resource budget")
        time.sleep(2)
except KeyboardInterrupt:
    state = "interrupted"
except RuntimeError as error:
    result["reason"] = str(error)
    if str(error).startswith("environment:"):
        state = "environment"
finally:
    for child in children:
        try:
            os.killpg(child.pid, signal.SIGTERM)
        except ProcessLookupError:
            pass
    for child in children:
        try:
            child.wait(timeout=5)
        except subprocess.TimeoutExpired:
            os.killpg(child.pid, signal.SIGKILL)
            child.wait()
    (root / "seed").unlink(missing_ok=True)
    result["state"] = state
    publish()
sys.exit(0 if state == "passed" else 1)
