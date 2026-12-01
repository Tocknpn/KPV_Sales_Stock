# Remotion video

Lao walkthrough of KPV Stock Tracking: `scripts/record.mjs` records the local
demo app, `scripts/voice.mjs` writes the Lao narration, and the `HowToLao`
composition (1080 x 1920) renders `out/how-to-lao.mp4`.

## The pipeline

```console
# 1. Lao narration -> public/voice/*.wav + durations.json + files.json
node scripts/voice.mjs --provider mms

# 2. record the app (starts its own demo server on :8799) -> public/raw-demo.webm
node scripts/record.mjs

# 3. render
npx remotion render HowToLao out/how-to-lao.mp4
```

Order matters: step 1 must run before step 2, because `record-demo.mjs` holds
each step long enough for its voice line to finish. Voices must also exist
before step 3, because `HowTo.tsx` reads `public/voice/files.json`.

## Voice

`--provider mms` is the real one: `facebook/mms-tts-lao` (a Lao VITS voice) run
on CPU through onnxruntime. The model is exported once by
`scripts/export-mms-onnx.py` into `public/voice/model/` (about 110 MB); that
needs a throwaway Python venv with torch, transformers, onnx, onnxruntime and
onnxscript. The export script's docstring has the exact commands.

Other providers: `--provider google` asks the free Translate endpoint (it has no
Lao voice and answers 400, kept as a check) and `--provider say` uses a Windows
SAPI voice (en-US only — a placeholder that proves the timing chain, not real
narration). To render silently, run without voices: the composition then simply
has no audio track.

## Recording notes

- `record.mjs` refuses to run when `.dev.vars` exists, so it can never record
  against a real database, and it stops the server when the tour ends.
- Playwright records at 25 fps while the composition runs at 30, so `HowTo.tsx`
  sets `playbackRate={RAW_FPS / FPS}`; without it the captions drift ahead of
  the screen.
- A broken tour writes `record-error.png` and leaves the wrangler log in
  `.wrangler-demo.log`.

<p align="center">
  <a href="https://github.com/remotion-dev/logo">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://github.com/remotion-dev/logo/raw/main/animated-logo-banner-dark.apng">
      <img alt="Animated Remotion Logo" src="https://github.com/remotion-dev/logo/raw/main/animated-logo-banner-light.gif">
    </picture>
  </a>
</p>

Welcome to your Remotion project!

## Commands

**Install Dependencies**

```console
npm i --loglevel=error
```

**Start Preview**

```console
npm run dev
```

**Render video**

```console
npx remotion render
```

**Upgrade Remotion**

```console
npx remotion upgrade
```

## Docs

Get started with Remotion by reading the [fundamentals page](https://www.remotion.dev/docs/the-fundamentals).

## Help

We provide help on our [Discord server](https://discord.gg/6VzzNDwUwV).

## Issues

Found an issue with Remotion? [File an issue here](https://github.com/remotion-dev/remotion/issues/new).

## License

Note that for some entities a company license is needed. [Read the terms here](https://github.com/remotion-dev/remotion/blob/main/LICENSE.md).
