import { Video } from "@remotion/media";
import { loadFont as loadLao } from "@remotion/google-fonts/NotoSansLao";
import React from "react";
import {
  AbsoluteFill,
  Easing,
  Sequence,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import data from "./demo-steps.json";

// Noto Sans Lao for every line, so vowels and tone marks stack cleanly.
const { fontFamily: lao } = loadLao("normal", { weights: ["400", "600", "700", "800"] });

type Click = { tMs: number; x: number; y: number; label: string };
type Step = { id: string; text: string; startMs: number; endMs: number; clicks: Click[]; voice?: boolean };
const steps = data.steps as Step[];

export const FPS = 30;
export const INTRO_S = 3;
export const OUTRO_S = 4;
// 2x speed. The recording is played faster (playbackRate 2 x 25/30), so the
// walkthrough occupies half its recorded length. The caption windows are scaled
// with it so text and screen stay in step.
export const SPEED = 2;
const walkMs = data.totalMs / SPEED;
export const totalFrames = Math.ceil((INTRO_S + walkMs / 1000 + OUTRO_S) * FPS);

// The recorder's webm is 1080 x 1920, but the picture inside it is only the
// 432 x 768 CSS viewport at the top-left corner (Playwright paints the page at
// CSS size; deviceScaleFactor does not scale the recording on this Chrome).
// So the clip is cropped to that corner and blown up to fill the frame.
const RAW_W = 432;
const RAW_H = 768;
const ZOOM = 1080 / RAW_W;
const SUBS = 240; // caption overlay height, in output pixels
const CAPTION_TOP = 1920 - SUBS;

// Playwright records at 25 fps, the composition runs at 30. Media time advances
// by frame/fps * playbackRate, so 2 x 25/30 is 2x the clip's true speed.
const RAW_FPS = 25;
const PLAYBACK = (SPEED * RAW_FPS) / FPS;

const BRAND = "#9b0000";
const GOLD = "#f5c542";

const roleOf = (id: string) =>
  id.startsWith("sup") ? "Sales Sup" : id.startsWith("admin") ? "ແອດມິນ" : "ພະນັກງານ";

const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

export const HowTo: React.FC = () => {
  const { fps } = useVideoConfig();
  const introFrames = INTRO_S * fps;
  // The walkthrough is played at SPEED x, so it lasts walkMs, not data.totalMs.
  const videoFrames = Math.ceil((walkMs / 1000) * fps);
  return (
    <AbsoluteFill style={{ background: `linear-gradient(170deg, #2a0606 0%, #160303 55%, #0d0d0d 100%)`, fontFamily: lao }}>
      <Sequence name="Intro" durationInFrames={introFrames}>
        <TitleCard
          kicker="KPV ສະຕັອກ"
          title="ວິທີໃຊ້ງານ ແບບຂັ້ນຕອນ"
          sub="ພະນັກງານ · Sales Sup · ແອດມິນ"
        />
      </Sequence>

      <Sequence name="Walkthrough" from={introFrames} durationInFrames={videoFrames}>
        {/* Crop to the real 432 x 768 picture, then zoom it 2.5x to 1080 x 1920:
            a full-bleed screen. Taps use the same ZOOM. */}
        <div style={{ position: "relative", width: 1080, height: 1920, overflow: "hidden", backgroundColor: "#000" }}>
          <div
            style={{
              position: "absolute",
              left: 0,
              top: 0,
              width: RAW_W * ZOOM,
              height: RAW_H * ZOOM,
              overflow: "hidden",
            }}
          >
            <Video
              src={staticFile("raw-demo.webm")}
              muted
              playbackRate={PLAYBACK}
              style={{
                position: "absolute",
                left: 0,
                top: 0,
                width: 1080 * ZOOM,
                height: 1920 * ZOOM,
                transform: "scale(1)",
              }}
            />
          </div>
          {steps.flatMap((s) =>
            s.clicks.map((c, i) => (
              <Sequence
                key={`${s.id}-${i}`}
                name={`Tap ${s.id} ${i + 1}`}
                from={Math.round((c.tMs / SPEED / 1000) * fps)}
                durationInFrames={Math.round((1.9 * fps) / SPEED)}
                layout="none"
              >
                <TapCallout x={c.x * ZOOM} y={c.y * ZOOM} label={c.label} />
              </Sequence>
            ))
          )}
        </div>
        {steps.map((s, i) => {
          const from = Math.round((s.startMs / SPEED / 1000) * fps);
          const nextStart = steps[i + 1]?.startMs ?? data.totalMs;
          const dur = Math.max(1, Math.round((nextStart / SPEED / 1000) * fps) - from);
          return (
            <Sequence key={s.id} name={`Caption ${s.id}`} from={from} durationInFrames={dur}>
              <Caption text={s.text} index={i + 1} total={steps.length} role={roleOf(s.id)} />
            </Sequence>
          );
        })}
      </Sequence>

      <Sequence name="Outro" from={introFrames + videoFrames}>
        <TitleCard
          kicker="ຈື່ໄວ້ 3 ຂໍ້"
          title="ນັບຂອງຈິງ ແລ້ວປິດມື້ທຸກແລງ"
          sub="① ກວດຍອດເປີດທຸກເຊົ້າ  ② ໃສ່ຍອດໃຫ້ຄົບ ກ່ອນ ✓ ປິດມື້  ③ ອອກຈາກລະບົບ ທຸກຄັ້ງທີ່ປ່ຽນຄົນໃຊ້"
        />
      </Sequence>
    </AbsoluteFill>
  );
};

// A clean ring that lands on the tap point, a ripple, and a label pill.
const TapCallout: React.FC<{ x: number; y: number; label: string }> = ({ x, y, label }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pop = spring({ frame, fps, config: { damping: 14, stiffness: 180 } });
  const fadeOut = interpolate(frame, [1.4 * fps, 1.9 * fps], [1, 0], clamp);
  const ripple = interpolate(frame, [0.15 * fps, 1.1 * fps], [0, 1], { ...clamp, easing: Easing.out(Easing.cubic) });
  const labelIn = spring({ frame: frame - 4, fps, config: { damping: 200 } });

  // Label above the tap, or below when the tap is near the top; kept inside the screen.
  const below = y < 230;
  const labelW = Math.min(560, 70 + [...label].length * 30);
  const lx = Math.max(16, Math.min(1080 - labelW - 16, x - labelW / 2));
  const ly = below ? y + 70 : y - 70 - 76;

  return (
    <div style={{ position: "absolute", inset: 0, opacity: fadeOut, pointerEvents: "none" }}>
      <div
        style={{
          position: "absolute",
          left: x - 48,
          top: y - 48,
          width: 96,
          height: 96,
          borderRadius: "50%",
          border: `6px solid ${GOLD}`,
          boxShadow: `0 0 0 4px rgba(0,0,0,.25), 0 0 26px rgba(245,197,66,.8)`,
          scale: interpolate(pop, [0, 1], [1.8, 1]),
          opacity: pop,
        }}
      />
      <div
        style={{
          position: "absolute",
          left: x - 48,
          top: y - 48,
          width: 96,
          height: 96,
          borderRadius: "50%",
          border: `4px solid rgba(255,255,255,.9)`,
          scale: interpolate(ripple, [0, 1], [1, 2.6]),
          opacity: interpolate(ripple, [0, 1], [0.9, 0]),
        }}
      />
      <div
        style={{
          position: "absolute",
          left: lx,
          top: ly,
          width: labelW,
          height: 76,
          borderRadius: 38,
          background: "rgba(17,17,17,.92)",
          border: `3px solid ${GOLD}`,
          color: "#fff",
          fontSize: 38,
          fontWeight: 700,
          lineHeight: "70px",
          textAlign: "center",
          whiteSpace: "nowrap",
          opacity: labelIn,
          translate: `0px ${interpolate(labelIn, [0, 1], [below ? -14 : 14, 0])}px`,
        }}
      >
        {label}
      </div>
    </div>
  );
};

const Caption: React.FC<{ text: string; index: number; total: number; role: string }> = ({ text, index, total, role }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  // A short rise: the walkthrough is played at 2x, so a slow spring would leave
  // the line half transparent for a large part of its (short) window.
  const enter = spring({ frame, fps, config: { damping: 200 }, durationInFrames: Math.round(0.2 * fps) });
  return (
    <div
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        top: CAPTION_TOP,
        bottom: 0,
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        padding: "0 56px 24px",
        // The screen is now full-bleed, so the caption needs its own backing to
        // stay readable over whatever the app happens to show underneath.
        background: "linear-gradient(180deg, rgba(13,3,3,0) 0%, rgba(13,3,3,.88) 32%, rgba(13,3,3,.97) 100%)",
        opacity: enter,
        translate: `0px ${interpolate(enter, [0, 1], [16, 0])}px`,
      }}
    >
      <div style={{ display: "flex", gap: 12, marginBottom: 10, alignItems: "center" }}>
        <span style={{ background: BRAND, color: "#fff", fontSize: 26, fontWeight: 800, padding: "3px 18px", borderRadius: 999 }}>{role}</span>
        <span style={{ color: "rgba(255,255,255,.6)", fontSize: 24, fontWeight: 600 }}>
          {index} / {total}
        </span>
      </div>
      <div
        lang="lo"
        style={{
          color: "#fff",
          fontSize: 40,
          fontWeight: 600,
          lineHeight: 1.45,
          textShadow: "0 2px 10px rgba(0,0,0,.6)",
        }}
      >
        {text}
      </div>
    </div>
  );
};

const TitleCard: React.FC<{ kicker: string; title: string; sub: string }> = ({ kicker, title, sub }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const a = spring({ frame, fps, config: { damping: 200 } });
  const b = spring({ frame: frame - 8, fps, config: { damping: 200 } });
  return (
    <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", padding: 90, textAlign: "center" }}>
      <div style={{ color: GOLD, fontSize: 56, fontWeight: 800, opacity: a, translate: `0px ${interpolate(a, [0, 1], [30, 0])}px` }}>{kicker}</div>
      <div
        lang="lo"
        style={{ color: "#fff", fontSize: 92, fontWeight: 800, lineHeight: 1.4, marginTop: 24, opacity: b, translate: `0px ${interpolate(b, [0, 1], [30, 0])}px` }}
      >
        {title}
      </div>
      <div style={{ width: interpolate(b, [0, 1], [0, 240]), height: 6, background: BRAND, borderRadius: 3, margin: "44px 0" }} />
      <div lang="lo" style={{ color: "rgba(255,255,255,.85)", fontSize: 46, fontWeight: 600, lineHeight: 1.7, opacity: b }}>
        {sub}
      </div>
    </AbsoluteFill>
  );
};
