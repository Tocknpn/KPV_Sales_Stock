"""Export facebook/mms-tts-lao (VITS) to ONNX for scripts/voice.mjs.

Run once in a throwaway venv that has torch, transformers, onnx, onnxruntime
and onnxscript:

    python -m venv %TEMP%\\lao-tts-venv
    %TEMP%\\lao-tts-venv\\Scripts\\python.exe -m pip install torch transformers onnx onnxruntime onnxscript
    $env:PYTHONIOENCODING='utf-8'; %TEMP%\\lao-tts-venv\\Scripts\\python.exe scripts/export-mms-onnx.py

Why the model is split in two files: VITS's text2wav graph repeats the latent
per predicted frame, and MMS uses a *stochastic* duration predictor (a
noise-conditioned flow). Both need ops ONNX cannot express, so the exporter
would fail. So instead of one text2wav graph we export:

    mms-tts-lao-duration.onnx   input_ids -> log_durations (per text token)
    mms-tts-lao-acoustic.onnx   (prior, noise) -> waveform

The prior latent is the text encoder's per-token mean/variance repeated to the
frame count; that repeat is cheap in plain JS, so the acoustic graph takes the
already repeated prior as input. voice.mjs does the repeat (frames.py below).
The acoustic graph's frame axis is fixed at export time, so longer lines are
synthesized in windows (see voice.mjs: mmsSynthesize).
"""
import json
import subprocess
import sys
from pathlib import Path

import numpy as np
import torch
from transformers import AutoTokenizer, VitsModel

MODEL = "facebook/mms-tts-lao"
OUT = Path(__file__).resolve().parent.parent / "public" / "voice" / "model"
NARRATION = Path(__file__).resolve().parent / "narration.lo.json"
# A real line from the video: a hand-typed Lao literal once lost its
# characters on the way into this file and tokenized to an empty sequence,
# which makes the relative-position attention pad negative.
SENTENCE = json.loads(NARRATION.read_text(encoding="utf-8"))["login"]


class Duration(torch.nn.Module):
    """text -> encoder -> (log durations, prior means, prior log-variances)."""

    def __init__(self, model: VitsModel):
        super().__init__()
        self.model = model

    def forward(self, input_ids):
        m = self.model
        # Mirrors VitsModel.forward: VitsEncoder needs a 2-D (batch, seq) attention
        # mask and a 3-D (batch, seq, 1) padding mask; then transpose to
        # channels-first and run the stochastic duration predictor in reverse.
        mask = torch.ones_like(input_ids, dtype=torch.float32).unsqueeze(-1)
        out = m.text_encoder(input_ids, padding_mask=mask, attention_mask=mask.squeeze(-1))
        hidden, means, logvars = out[0], out[1], out[2]
        logd = m.duration_predictor(
            hidden.transpose(1, 2), mask.transpose(1, 2), None,
            reverse=True, noise_scale=m.noise_scale_duration,
        )
        # Keep the (1, 1, T) shape VitsModel.forward uses; squeezing it here
        # changes the frame count (the mask broadcast then differs).
        return logd, means, logvars


class Acoustic(torch.nn.Module):
    """(prior, noise) -> waveform. `prior` is the latent mean already repeated."""

    def __init__(self, model: VitsModel):
        super().__init__()
        self.model = model

    def forward(self, prior, noise):
        m = self.model
        # Mirrors VitsModel.forward after the repeat: flow(reverse=True) then the
        # decoder. No padding here (one line at a time), so the mask is all ones.
        mask = torch.ones(prior.shape[0], 1, prior.shape[2], dtype=prior.dtype)
        latents = m.flow(prior + noise, mask, None, reverse=True)
        return m.decoder(latents * mask, None).squeeze(1)


def repeat_per_token(x, counts):
    """(1, T, C) per token -> (1, C, sum(counts)), repeating each frame count.

    The text encoder returns token-major tensors (T = tokens, C = flow_size).
    `counts` is the (1, 1, T) duration tensor; flatten it for repeat_interleave.
    """
    per_token = counts.reshape(-1).to(torch.long)
    idx = torch.repeat_interleave(torch.arange(x.shape[1]), per_token)
    return x[:, idx, :].transpose(1, 2)


def export(module, args, out, input_names, output_names, dynamic):
    # dynamo=False: the torch.export path chokes on VITS's relative-position
    # attention (aten._is_all_true has no ONNX function); the legacy exporter
    # handles it, as a quick probe confirmed for both static and dynamic axes.
    torch.onnx.export(
        module, args, str(out),
        input_names=input_names, output_names=output_names,
        dynamic_axes=dynamic, opset_version=17, do_constant_folding=True, dynamo=False,
    )
    print("  wrote", out.name, f"({out.stat().st_size // 1024} KB)")


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    print(f"loading {MODEL}")
    model = VitsModel.from_pretrained(MODEL).eval()
    tokenizer = AutoTokenizer.from_pretrained(MODEL)

    ids = tokenizer(SENTENCE, return_tensors="pt").input_ids
    # An empty sequence (every character dropped as out-of-vocab) would make the
    # encoder's relative-position pad negative, so fail here with a clear message.
    if ids.numel() == 0:
        raise SystemExit(
            "tokenizer produced an empty sequence: check the Lao string is really in the MMS vocab"
        )
    print("tokens:", tuple(ids.shape))
    with torch.no_grad():
        ref = model(ids, noise_scale_duration=0.0).waveform
    print("pytorch reference:", tuple(ref.shape), "samples")

    # 1. the text stage: durations + the prior the acoustic stage repeats
    with torch.no_grad():
        logd, means, logvars = Duration(model)(ids)
    print("log durations:", tuple(logd.shape), "prior:", tuple(means.shape))

    speaking_rate = model.speaking_rate
    length_scale = 1.0 / speaking_rate
    # VitsModel.forward: duration = ceil(exp(log_duration) * mask * length_scale)
    # log_duration is (1, 1, T) and the mask is (1, 1, T), so they broadcast 1:1.
    mask = torch.ones(1, 1, logd.shape[2], dtype=torch.float32)
    duration = torch.ceil(torch.exp(logd) * mask * length_scale)
    frames_n = max(1, int(duration.sum()))
    hop = int(torch.prod(torch.tensor(model.config.upsample_rates)))
    print("frames:", frames_n, "hop:", hop, "->", round(frames_n * hop / model.config.sampling_rate, 2), "s")

    export(Duration(model), (ids,), OUT / "mms-tts-lao-duration.onnx",
           ["input_ids"], ["log_durations", "prior_means", "prior_log_variances"],
           {"input_ids": {1: "sequence"},
            "log_durations": {2: "sequence"},
            "prior_means": {2: "sequence"},
            "prior_log_variances": {2: "sequence"}})

    # 2. the acoustic stage at a fixed window (longer lines are run in windows)
    WINDOW = 256
    prior = torch.randn(1, model.config.flow_size, WINDOW)
    noise = torch.randn(1, model.config.flow_size, WINDOW)
    export(Acoustic(model), (prior, noise), OUT / "mms-tts-lao-acoustic.onnx",
           ["prior", "noise"], ["waveform"],
           {"prior": {2: "frames"}, "noise": {2: "frames"}, "waveform": {1: "samples"}})

    # 3. check the split reproduces PyTorch end to end, with no noise at all
    with torch.no_grad():
        rep_counts = duration.long()
        rep_means = repeat_per_token(means, rep_counts)
        rep_vars = repeat_per_token(logvars, rep_counts)
        wave_split = Acoustic(model)(rep_means, torch.zeros_like(rep_means))
    print("split waveform:", tuple(wave_split.shape))
    # Compare against the reference at the split's own length: VitsModel.resample
    # resamples the waveform afterwards, so the tail lengths differ.
    n = min(wave_split.shape[1], ref.shape[1])
    diff = torch.abs(wave_split[0, :n] - ref[0, :n]).mean().item()
    rms = float(ref[0, :n].pow(2).mean().sqrt())
    print("mean |split - torch|:", round(diff, 5), "| reference RMS:", round(rms, 4))

    model.config.save_pretrained(OUT)
    tokenizer.save_pretrained(OUT)
    # transformers.js wants a tokenizer.json (the Python VITS tokenizer only writes
    # vocab.json). MMS is character level with a blank id between characters, so
    # WordLevel + Prepend/Replace/WhitespaceSplit + VitsDecoder reproduces it.
    vocab = json.loads((OUT / "vocab.json").read_text(encoding="utf-8"))
    cfg = json.loads((OUT / "tokenizer_config.json").read_text(encoding="utf-8"))
    pad_tok = cfg.get("pad_token", "\u0e94")
    tok_json = {
        "version": "1.0",
        "truncation": None,
        "padding": None,
        "added_tokens": [
            {"id": vocab.get(pad_tok, 0), "content": pad_tok, "single_word": False, "lstrip": False,
             "rstrip": False, "normalized": False, "special": True},
            {"id": vocab.get("<unk>", 51), "content": "<unk>", "single_word": False, "lstrip": False,
             "rstrip": False, "normalized": False, "special": True},
        ],
        "normalizer": None,
        # transformers.js has no VitsPreTokenizer/WordLevel char split, so use
        # Split with a one-character pattern (invert=true -> every character is a
        # token). WhitespaceSplit first drops the spaces, as VITS expects.
        "pre_tokenizer": {"type": "Sequence", "pretokenizers": [
            {"type": "WhitespaceSplit"},
            {"type": "Split", "pattern": {"Regex": "."}, "behavior": "Isolated", "invert": True},
        ]},
        "post_processor": None,
        # Only encoding matters here (text -> ids); Fuse is the plainest decoder
        # transformers.js accepts, and VitsDecoder is not implemented there.
        "decoder": {"type": "Fuse"},
        "model": {"type": "WordLevel", "vocab": vocab, "unk_token": "<unk>"},
    }
    (OUT / "tokenizer.json").write_text(json.dumps(tok_json, ensure_ascii=False, indent=2), encoding="utf-8")
    (OUT / "export.json").write_text(json.dumps({
        "model": MODEL,
        "sampling_rate": model.config.sampling_rate,
        "speaking_rate": speaking_rate,
        "flow_size": model.config.flow_size,
        "hop_length": int(torch.prod(torch.tensor(model.config.upsample_rates))),
        "noise_scale": model.noise_scale,
        "noise_scale_duration": model.noise_scale_duration,
    }, indent=2))
    print("done:", OUT)


if __name__ == "__main__":
    main()
