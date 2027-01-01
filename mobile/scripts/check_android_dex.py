"""Verify actual class_data definitions, not method references, in release APKs."""

import re
import struct
import sys
import zipfile

APP = "expo.modules.apimesmobilewebshell."
WORKER = "(Landroid/content/Context;Landroidx/work/WorkerParameters;)V"
REQUIRED = {
    "androidx.work.impl.WorkDatabase_Impl": "()V",
    "androidx.work.OverwritingInputMerger": "()V",
    "androidx.work.ArrayCreatingInputMerger": "()V",
    "androidx.work.impl.background.systemjob.SystemJobService": "()V",
    "androidx.work.impl.background.systemalarm.RescheduleReceiver": "()V",
    APP + "DownloadWorker": WORKER,
    APP + "DownloadJob": "()V",
    APP + "CancelDownload": "()V",
    APP + "DownloadFolderActivity": "()V",
    APP + "DownloadSourceActivity": "()V",
    APP + "DownloadModule": "()V",
}
for worker in ("ConstraintTrackingWorker", "CombineContinuationsWorker", "DiagnosticsWorker"):
    REQUIRED["androidx.work.impl.workers." + worker] = WORKER


def constructors(data, required):
    if not data.startswith(b"dex\n"):
        raise ValueError("Invalid DEX header")

    def uint(offset):
        return struct.unpack_from("<I", data, offset)[0]

    def uleb(offset):
        value = 0
        for shift in range(0, 35, 7):
            byte = data[offset]
            offset += 1
            value |= (byte & 127) << shift
            if byte < 128:
                return value, offset
        raise ValueError("Invalid ULEB128")

    def string(index):
        _, start = uleb(uint(uint(60) + index * 4))
        return data[start:data.index(b"\0", start)].decode("ascii", "replace")

    def descriptor(index):
        return string(uint(uint(68) + index * 4))

    def signature(index):
        proto = uint(76) + 12 * index
        params = uint(proto + 8)
        args = ""
        if params:
            for i in range(uint(params)):
                args += descriptor(struct.unpack_from("<H", data, params + 4 + i * 2)[0])
        return "(" + args + ")" + descriptor(uint(proto + 4))

    for i in range(uint(96)):
        entry = uint(100) + i * 32
        owner = uint(entry)
        name = descriptor(owner)[1:-1].replace("/", ".")
        offset = uint(entry + 24)
        if name not in required or not offset or not uint(entry + 4) & 1:
            continue
        static, offset = uleb(offset)
        instance, offset = uleb(offset)
        direct, offset = uleb(offset)
        _, offset = uleb(offset)
        for _ in range(2 * (static + instance)):
            _, offset = uleb(offset)
        method = 0
        for _ in range(direct):
            delta, offset = uleb(offset)
            method += delta
            flags, offset = uleb(offset)
            code, offset = uleb(offset)
            clazz, proto, label = struct.unpack_from("<HHI", data, uint(92) + method * 8)
            if (clazz == owner and flags & 1 and code and string(label) == "<init>"
                    and signature(proto) == required[name]):
                yield name


def check(apk, required=REQUIRED):
    missing = set(required)
    with zipfile.ZipFile(apk) as archive:
        for filename in archive.namelist():
            if re.fullmatch(r"classes[0-9]*\.dex", filename):
                missing.difference_update(constructors(archive.read(filename), required))
    if missing:
        raise ValueError("Missing public constructors: " + ", ".join(
            name + required[name] for name in sorted(missing)))


if __name__ == "__main__":
    check(sys.argv[1])
