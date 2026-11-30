#!/usr/bin/env python3
"""Convert shunyalabs/zero-stt-hinglish (HF Whisper) → ggml for on-device STT.

Requires: torch, transformers, safetensors, numpy, openai-whisper

Usage (from repo root):
  python scripts/dev/convert_shunya_stt_to_ggml.py

Outputs:
  tmp/stt-convert/ggml-shunya-zero-stt-hinglish.bin

Then upload to HF/CDN and set backend env:
  STT_SHUNYA_GGML_URL=https://.../ggml-shunya-zero-stt-hinglish.bin
"""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WORK = ROOT / "tmp" / "stt-convert"
HF_MODEL = "shunyalabs/zero-stt-hinglish"
MODEL_DIR = WORK / "zero-stt-hinglish"
WHISPER_REPO = WORK / "openai-whisper"
WHISPER_CPP = WORK / "whisper.cpp"
OUT_DIR = WORK / "out"


def run(cmd: list[str], cwd: Path | None = None) -> None:
    print("+", " ".join(cmd), flush=True)
    subprocess.check_call(cmd, cwd=str(cwd) if cwd else None)


def main() -> int:
    WORK.mkdir(parents=True, exist_ok=True)
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    if not (
        (MODEL_DIR / "model.safetensors").exists()
        or (MODEL_DIR / "pytorch_model.bin").exists()
    ):
        MODEL_DIR.mkdir(parents=True, exist_ok=True)
        downloaded = False
        for cmd in (
            ["hf", "download", HF_MODEL, "--local-dir", str(MODEL_DIR)],
            [
                sys.executable,
                "-c",
                (
                    "from huggingface_hub import snapshot_download; "
                    f"snapshot_download('{HF_MODEL}', local_dir=r'{MODEL_DIR}')"
                ),
            ],
        ):
            try:
                run(cmd)
                downloaded = True
                break
            except Exception as e:
                print("download attempt failed:", e, flush=True)
        if not downloaded:
            run(["git", "lfs", "install"])
            if MODEL_DIR.exists():
                # incomplete dir — remove and reclone
                import shutil

                shutil.rmtree(MODEL_DIR, ignore_errors=True)
            run(
                [
                    "git",
                    "clone",
                    f"https://huggingface.co/{HF_MODEL}",
                    str(MODEL_DIR),
                ]
            )

    if not WHISPER_REPO.exists():
        run(
            [
                "git",
                "clone",
                "--depth",
                "1",
                "https://github.com/openai/whisper",
                str(WHISPER_REPO),
            ]
        )

    if not WHISPER_CPP.exists():
        run(
            [
                "git",
                "clone",
                "--depth",
                "1",
                "https://github.com/ggml-org/whisper.cpp",
                str(WHISPER_CPP),
            ]
        )

    convert = WHISPER_CPP / "models" / "convert-h5-to-ggml.py"
    if not convert.exists():
        print("Missing", convert, file=sys.stderr)
        return 1

    # Ensure max_length exists in config (whisper.cpp converter requirement)
    cfg_path = MODEL_DIR / "config.json"
    if cfg_path.exists():
        import json

        cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
        if "max_length" not in cfg:
            cfg["max_length"] = int(cfg.get("max_target_positions", 448))
            cfg_path.write_text(json.dumps(cfg, indent=2), encoding="utf-8")
            print("Patched config.json max_length=", cfg["max_length"])

    run(
        [
            sys.executable,
            str(convert),
            str(MODEL_DIR),
            str(WHISPER_REPO),
            str(OUT_DIR),
        ]
    )

    produced = OUT_DIR / "ggml-model.bin"
    final = WORK / "ggml-shunya-zero-stt-hinglish.bin"
    if not produced.exists():
        print("Conversion did not produce", produced, file=sys.stderr)
        return 1
    produced.replace(final)
    print("OK:", final, "size=", final.stat().st_size)
    print(
        "Upload this file and set STT_SHUNYA_GGML_URL to the public HTTPS URL."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
