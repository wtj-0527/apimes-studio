"""Offline Qwen3-ASR worker. One bounded JSON header and raw PCM per request."""

import json
import os
import re
import sys
from pathlib import Path

MAX_HEADER = 16384
MAX_PCM = 16000 * 2 * 30


def read_request(stream):
    line = stream.readline(MAX_HEADER + 1)
    if not line:
        return None
    if len(line) > MAX_HEADER or not line.endswith(b"\n"):
        raise ValueError
    header = json.loads(line.decode("utf-8"))
    if not isinstance(header, dict):
        raise ValueError
    key = header.get("id")
    size = header.get("bytes")
    language = header.get("language")
    words = header.get("vocabulary", [])
    if type(key) is not int or not 0 <= key < 2**53:
        raise ValueError
    if type(size) is not int or not 0 < size <= MAX_PCM or size % 2:
        raise ValueError
    if language is not None and (
        not isinstance(language, str) or not re.fullmatch("[A-Za-z-]{2,24}", language)
    ):
        raise ValueError
    if not isinstance(words, list) or not all(isinstance(w, str) for w in words):
        raise ValueError
    terms = list(
        dict.fromkeys(
            w.strip()
            for w in words
            if w.strip()
            and len(w) <= 48
            and w.isprintable()
            and "<" not in w
            and ">" not in w
        )
    )[:32]
    pcm = stream.read(size)
    if len(pcm) != size:
        raise ValueError
    return key, pcm, language, terms


def serve(directory, output):
    os.environ.update(
        HF_HUB_OFFLINE="1",
        HF_HUB_DISABLE_TELEMETRY="1",
        TRANSFORMERS_OFFLINE="1",
        TOKENIZERS_PARALLELISM="false",
    )
    import numpy as np
    from mlx_audio.stt.utils import load_model

    model = load_model(directory.resolve(strict=True))
    output({"ready": 1})
    while True:
        try:
            request = read_request(sys.stdin.buffer)
        except (ValueError, RecursionError):
            output({"error": "invalid_frame"})
            return 2
        if request is None:
            return 0
        key, pcm, language, terms = request
        try:
            samples = np.frombuffer(pcm, dtype="<i2").astype(np.float32) / 32768
            if np.max(np.abs(samples)) < 0.001:  # Below -60 dBFS peak, prompts can echo.
                output({"id": key, "text": ""})
                continue
            result = model.generate(
                samples,
                language=language,
                hotwords=terms,
                temperature=0,
                max_tokens=512,
            )
            if result.generation_tokens >= 512:
                output({"id": key, "error": "token_limit"})
                continue
            output({"id": key, "text": result.text})
        except Exception:
            output({"id": key, "error": "decode_failed"})
            return 3


if __name__ == "__main__":
    pipe = sys.stdout
    sys.stdout = sys.stderr

    def send(message):
        print(json.dumps(message), file=pipe, flush=True)

    try:
        sys.exit(serve(Path(sys.argv[1]), send))
    except Exception:
        send({"error": "startup_failed"})
        sys.exit(1)
