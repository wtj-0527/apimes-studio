# Qwen3-ASR helper for Apple silicon

Run in this directory on arm64 macOS with uv and a managed, relocatable Python build.

```sh
uv python install 3.12.16
uv run --no-project --python 3.12.16 python -B -m unittest
uv run --no-project --python 3.12.16 python build.py
unzip qwen-asr-arm64.zip
qwen-asr/bin/python3.12 -IB qwen-asr/worker.py /absolute/path/to/verified/model
```

The ZIP is an unsigned input for release engineering. Keep it out of git.
Sign nested native code and the interpreter, notarize, verify offline launch
on a clean Mac and provide the final archive length, SHA-256 and Team ID.
The build uses the tested inference subset of mlx-audio dependencies.
Update the wheel hashes and review the local-only tokenizer patch together.
The build copies the interpreter from uv's managed distribution. Record its
build revision alongside the signed artifact.

Launch with a minimal environment and a verified local model directory.
Wait for one JSON line with ready equal to 1. Write one UTF-8 JSON header
per request, terminated by LF, immediately followed by the declared bytes
of mono 16 kHz signed little-endian PCM16. Example header for one second:

```json
{ "id": 1, "bytes": 32000, "language": "zh", "vocabulary": ["pnpm"] }
```

Language and vocabulary are optional. Keep headers within 16 KiB including
LF. Send at most 30 seconds per frame and wait for each reply. The host
must segment longer recordings, reject stale results and apply voice
activity detection before supplying vocabulary. The peak floor only covers
very quiet input. Background noise can still trigger invented transcripts.

Responses carry the request id and text or an error. A token_limit error
requires smaller chunks. A malformed frame, startup or decode failure
terminates the process. Close stdin for normal shutdown. Discard stderr
and never log frames or results.
