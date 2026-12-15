"""Build an unsigned, relocatable Apple silicon runtime with uv."""

import platform
import shutil
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

HERE = Path(__file__).resolve().parent


def build(root):
    python = Path(
        subprocess.check_output(
            ["uv", "python", "find", "--managed-python", "3.12.16"], text=True
        ).strip()
    ).resolve()
    lib = python.parents[1] / "lib"
    (root / "bin").mkdir(parents=True)
    shutil.copy2(python, root / "bin/python3.12")
    stdlib = root / "lib/python3.12"
    shutil.copytree(
        lib / "python3.12",
        stdlib,
        ignore=shutil.ignore_patterns(
            "site-packages", "__pycache__", "_tkinter*.so", "tkinter", "idlelib"
        ),
    )
    shutil.copy2(lib / "libpython3.12.dylib", root / "lib")
    site = stdlib / "site-packages"
    subprocess.run(
        [
            "uv",
            "pip",
            "install",
            "--python",
            str(python),
            "--target",
            str(site),
            "--link-mode",
            "copy",
            "--no-deps",
            "--only-binary",
            ":all:",
            "--require-hashes",
            "-r",
            str(HERE / "requirements.txt"),
        ],
        check=True,
    )
    shutil.rmtree(site / "bin", ignore_errors=True)
    source = site / "mlx_audio/stt/models/qwen3_asr/qwen3_asr.py"
    code = source.read_text()
    if code.count("trust_remote_code=True") != 1:
        raise RuntimeError("Review tokenizer loading before packaging")
    source.write_text(
        code.replace(
            "trust_remote_code=True", "trust_remote_code=False, local_files_only=True"
        )
    )
    shutil.copy2(HERE / "worker.py", root)
    if any(p.is_symlink() for p in root.rglob("*")):
        raise RuntimeError("Unexpected link in runtime")


if __name__ == "__main__":
    if sys.platform != "darwin" or platform.machine() != "arm64":
        sys.exit("Requires Apple silicon macOS")
    with TemporaryDirectory() as tmp:
        root = Path(tmp) / "qwen-asr"
        build(root)
        archive = shutil.make_archive("qwen-asr-arm64", "zip", tmp, root.name)
        print(archive, Path(archive).stat().st_size, "bytes compressed")
        print(
            sum(p.stat().st_size for p in root.rglob("*") if p.is_file()),
            "bytes expanded",
        )
