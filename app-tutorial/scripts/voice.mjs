// Lao voiceover for the walkthrough: one clip per step of scripts/narration.lo.json,
// plus public/voice/durations.json ({id: seconds}) which record-demo.mjs reads to
// hold each step long enough for its line, and voice/files.json, the manifest
// HowTo.tsx uses so a missing clip can never break the render.
//
// Usage (in app-tutorial):
//   node scripts/voice.mjs --provider google   # free endpoint (proves there is no Lao voice)
//   node scripts/voice.mjs --provider mms      # facebook/mms-tts-lao, on device
//   node scripts/voice.mjs --provider say      # Windows voice, placeholder only
//
// Every provider is synthesize(text) -> { audio: Buffer, ext: "mp3" | "wav" }.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "public/voice");
const TEXT = JSON.parse(readFileSync(join(ROOT, "scripts/narration.lo.json"), "utf8"));

const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : fallback;
};
const PROVIDER = arg("provider", "google");
const LANG = arg("lang", "lo");

// ---------------------------------------------------------------- durations
// ffprobe is not installed; Playwright ships an ffmpeg build that reads a local
// file and prints its duration on stderr ("Duration: 00:00:02.34").
function ffmpegPath() {
  const base = process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, "ms-playwright") : "";
  if (!base || !existsSync(base)) return null;
  for (const dir of readdirSync(base).filter((d) => d.startsWith("ffmpeg-"))) {
    const exe = join(base, dir, process.platform === "win32" ? "ffmpeg-win64.exe" : "ffmpeg");
    if (existsSync(exe)) return exe;
  }
  return null;
}

function durationSeconds(file) {
  const buf = readFileSync(file);
  // WAV from the MMS provider: byteRate is at offset 28, data size at offset 40.
  if (buf.length > 44 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WAVE") {
    const byteRate = buf.readUInt32LE(28);
    const dataSize = buf.readUInt32LE(40);
    if (byteRate > 0) return dataSize / byteRate;
  }
  // mp3 (google / SAPI placeholder): let Playwright's ffmpeg report the duration.
  const ff = ffmpegPath();
  if (!ff) throw new Error("no ffmpeg found under %LOCALAPPDATA%/ms-playwright (playwright installs one)");
  const res = spawnSync(ff, ["-hide_banner", "-i", file], { encoding: "utf8" });
  const m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(`${res.stderr ?? ""}${res.stdout ?? ""}`);
  if (!m) throw new Error(`could not read the duration of ${file}`);
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

// ---------------------------------------------------------------- providers
// Google Translate TTS. Lao is NOT a voice this free endpoint has: it answers
// 400 with an HTML page for tl=lo. We ask anyway (cheapest path), but reject
// anything that is not audio so an HTML error never gets saved as an "mp3".
function google() {
  return async (text) => {
    const url = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${LANG}&ttsspeed=0.9&q=${encodeURIComponent(text)}`;
    const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0", Referer: "https://translate.google.com/" } });
    const type = res.headers.get("content-type") ?? "";
    const body = Buffer.from(await res.arrayBuffer());
    if (!res.ok || !type.startsWith("audio/")) {
      const hint = LANG === "lo" ? " — the free endpoint has no Lao voice, use --provider mms" : "";
      throw new Error(`google tts: HTTP ${res.status} ${type}, ${body.length} bytes${hint}`);
    }
    return { audio: body, ext: "mp3" };
  };
}

// facebook/mms-tts-lao, exported to two ONNX graphs by scripts/export-mms-onnx.py.
// transformers.js's own VITS pipeline wants one text2wav graph, which cannot be
// exported (the dynamic repeat and the stochastic duration predictor need ops
// ONNX lacks), so this provider drives the split graphs itself:
//
//   duration graph  input_ids -> log_durations, prior_means, prior_log_variances
//   acoustic graph  (prior, noise) [flow_size x 256 frames] -> waveform
//
// Frames = ceil(exp(log_durations) * 1/speaking_rate) per token; the prior is
// repeated over those frames, and long lines are synthesized window by window.
const WINDOW = 256;

async function mms() {
  const dir = join(OUT, "model");
  const cfgPath = join(dir, "export.json");
  if (!existsSync(cfgPath)) throw new Error(`mms: ${dir} is incomplete — run scripts/export-mms-onnx.py first`);
  const cfg = JSON.parse(readFileSync(cfgPath, "utf8"));
  const { AutoTokenizer, env } = await import("@huggingface/transformers");
  env.localModelPath = join(ROOT, "public");
  env.allowRemoteModels = false;
  const { InferenceSession, Tensor } = await import("onnxruntime-node");

  const tok = await AutoTokenizer.from_pretrained(`voice/model`, { local_files_only: true });
  const graphDur = await InferenceSession.create(join(dir, "mms-tts-lao-duration.onnx"));
  const graphAco = await InferenceSession.create(join(dir, "mms-tts-lao-acoustic.onnx"));
  const flow = cfg.flow_size;
  const scale = 1 / cfg.speaking_rate;

  // Deterministic noise: a re-run must produce the same audio.
  let seed = 0x9e3779b9;
  const randn = () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    const u = ((t ^ (t >>> 14)) >>> 0) / 4294967296 || 1e-7;
    seed = (seed + 0x6d2b79f5) >>> 0;
    let s2 = seed;
    s2 = Math.imul(s2 ^ (s2 >>> 15), s2 | 1);
    s2 ^= s2 + Math.imul(s2 ^ (s2 >>> 7), s2 | 61);
    const v = ((s2 ^ (s2 >>> 14)) >>> 0) / 4294967296;
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };

  return async (text) => {
    // Only input_ids: some lines make transformers.js emit undefined extras
    // (attention_mask) for the char-level Split tokenizer, and tensoring them
    // throws "Cannot convert undefined to a BigInt".
    const enc = await tok(text.replace(/\s+/g, " ").trim(), { return_tensor: false });
    // transformers.js returns a Tensor for one line; accept a plain array too.
    const raw = enc.input_ids?.data ?? enc.input_ids;
    const ids = Array.from(raw ?? [], Number).filter((v) => Number.isFinite(v));
    if (!ids.length) throw new Error("mms: the line tokenized to nothing");
    const { log_durations, prior_means, prior_log_variances } = await graphDur.run({
      input_ids: new Tensor("int64", BigInt64Array.from(ids, (v) => BigInt(v)), [1, ids.length]),
    });

    // per-token frame counts, then the repeated prior
    const nTok = log_durations.data.length;
    const counts = [];
    for (let i = 0; i < nTok; i++) counts.push(Math.max(0, Math.ceil(Math.exp(log_durations.data[i]) * scale)));
    const frames = counts.reduce((a, b) => a + b, 0);
    if (frames < 1) throw new Error("mms: the line produced no frames");
    const mean = new Float32Array(flow * frames);
    const std = new Float32Array(flow * frames);
    for (let t = 0, f = 0; t < nTok; t++) {
      for (let k = 0; k < counts[t]; k++, f++) {
        for (let c = 0; c < flow; c++) {
          mean[c * frames + f] = prior_means.data[t * flow + c];
          std[c * frames + f] = Math.exp(prior_log_variances.data[t * flow + c]) * cfg.noise_scale;
        }
      }
    }

    const audio = new Float32Array(frames * cfg.hop_length);
    for (let start = 0; start < frames; start += WINDOW) {
      const len = Math.min(WINDOW, frames - start);
      const prior = new Float32Array(flow * WINDOW);
      const noise = new Float32Array(flow * WINDOW);
      for (let c = 0; c < flow; c++) {
        for (let f = 0; f < WINDOW; f++) {
          const src = c * frames + Math.min(start + f, frames - 1);
          prior[c * WINDOW + f] = mean[src];
          noise[c * WINDOW + f] = f < len ? std[src] * randn() : 0;
        }
      }
      const { waveform } = await graphAco.run({
        prior: new Tensor("float32", prior, [1, flow, WINDOW]),
        noise: new Tensor("float32", noise, [1, flow, WINDOW]),
      });
      audio.set(new Float32Array(waveform.data).subarray(0, len * cfg.hop_length), start * cfg.hop_length);
    }
    return { audio: wav(audio, cfg.sampling_rate), ext: "wav" };
  };
}

function wav(samples, sampleRate) {
  const buf = Buffer.alloc(44 + samples.length * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + samples.length * 2, 4); buf.write("WAVE", 8);
  buf.write("fmt ", 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24); buf.writeUInt32LE(sampleRate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write("data", 36); buf.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) {
    buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), 44 + i * 2);
  }
  return buf;
}

// Windows SAPI. There is no Lao voice installed (David/Mark/Zira are en-US), so
// this is a placeholder that only proves the clip -> durations -> timing chain.
function say() {
  const ps = (out) =>
    `Add-Type -AssemblyName System.Speech; $s=New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.SetOutputToWaveFile('${out}'); $s.Speak([Console]::In.ReadToEnd()); $s.Dispose()`;
  const dir = mkdtempSync(join(tmpdir(), "kpv-say-"));
  return async (text) => {
    const out = join(dir, `line-${Date.now()}.wav`);
    execFileSync("powershell.exe", ["-NoProfile", "-Command", ps(out)], { input: text, stdio: ["pipe", "ignore", "ignore"] });
    const audio = readFileSync(out);
    rmSync(out, { force: true });
    return { audio, ext: "wav" };
  };
}

// ---------------------------------------------------------------- run
mkdirSync(OUT, { recursive: true });
let make;
if (PROVIDER === "mms") make = await mms();
else if (PROVIDER === "say") make = say();
else if (PROVIDER === "google") make = google();
else throw new Error(`unknown provider "${PROVIDER}" (google | mms | say)`);

const durations = {};
const files = {};
const ids = Object.keys(TEXT);
for (const [n, id] of ids.entries()) {
  const { audio, ext } = await make(TEXT[id]);
  const name = `${id}.${ext}`;
  writeFileSync(join(OUT, name), audio);
  const secs = Number(durationSeconds(join(OUT, name)).toFixed(2));
  if (!secs || secs < 0.2) throw new Error(`empty clip for "${id}" (${secs} s) — the provider returned no speech`);
  durations[id] = secs;
  files[id] = name;
  console.log(`  ${n + 1}/${ids.length} ${id} → ${name} (${secs} s)`);
}

writeFileSync(join(OUT, "durations.json"), JSON.stringify(durations, null, 2));
writeFileSync(join(OUT, "files.json"), JSON.stringify(files, null, 2));
const total = Object.values(durations).reduce((a, b) => a + b, 0);
console.log(`voice: ${ids.length} clips, ${total.toFixed(1)} s of speech, provider ${PROVIDER}`);

