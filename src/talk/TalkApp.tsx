/**
 * CHIMERA Talk: one page for a spoken conversation with an agent whose voice is CHIMERA. The head
 * shows the voice saying the reply; the transcript shows both sides.
 */
import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { AnatomyView } from "../ui/components/AnatomyView.tsx";
import { Screen, Chip } from "../ui/components/Screen.tsx";
import { speechSlots, speechInfo, speechWords } from "../ui/components/SpeakPanel.tsx";
import { speakingNow } from "../ui/speech.ts";
import { useStore } from "../ui/store.ts";
import { endTalk, sendLine, startTalk, toggleCarryOn, toggleMute, useTalk, voiceFinished } from "./session.ts";
import { pickMode, startDuet, stopDuet, useDuet } from "./duet.ts";
import { BEATS, beatVoice, pickBeat, playBeat, setBeatVolume, stopBeat, useBeatbox } from "./beatbox.ts";
import { pickTone, TONES, useTone, type ToneId } from "./tones.ts";
import { MODES, type Mode } from "../../agent/src/duet.ts";
import { Menu, Slider } from "../ui/components/Controls.tsx";

const PHASE_TEXT: Record<string, string> = {
  off: "Press Talk and say something.",
  connecting: "Connecting…",
  typing: "Type to talk",
  listening: "Listening",
  thinking: "Thinking…",
  speaking: "Answering",
};

/** Whether the voice is sounding, checked each frame (re-renders only when it changes). */
function useVoiceSounding(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let raf = 0;
    let was = false;
    const loop = () => {
      const now = speakingNow();
      // the voice just finished: the caller's silence starts now
      if (was && !now) voiceFinished();
      was = now;
      setOn(now);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);
  return on;
}

function Transcript() {
  const lines = useTalk((s) => s.lines);
  const hearing = useTalk((s) => s.hearing);
  const duet = useDuet((s) => s.lines);
  const end = useRef<HTMLDivElement>(null);
  // braces: scrollIntoView returns a promise in newer browsers, which React would take for a clean-up
  useEffect(() => {
    void end.current?.scrollIntoView({ block: "end" });
  }, [lines, hearing, duet]);
  return (
    <div className="talk-lines" aria-live="polite">
      {lines.map((l, i) => (
        <p key={i} className={`talk-line ${l.role}`}>
          <span className="talk-who">{l.role === "user" ? "You" : "Chimera"}</span>
          {l.text}
        </p>
      ))}
      {hearing && (
        <p className="talk-line user hearing">
          <span className="talk-who">You</span>
          {hearing}
        </p>
      )}
      {duet.map((l) => (
        <p key={l.at} className={`talk-line duet ${l.speaker.toLowerCase()}`}>
          <span className="talk-who">{l.speaker}</span>
          {l.text}
        </p>
      ))}
      {!lines.length && !hearing && !duet.length && <p className="talk-empty">The conversation shows here.</p>}
      <div ref={end} />
    </div>
  );
}

function TalkApp() {
  const phase = useTalk((s) => s.phase);
  const error = useTalk((s) => s.error);
  const muted = useTalk((s) => s.muted);
  const carryOn = useTalk((s) => s.carryOn);
  const level = useTalk((s) => (s.phase === "off" || s.muted ? 0 : s.level));
  const starting = useStore((s) => s.starting);
  const sounding = useVoiceSounding();
  const [typed, setTyped] = useState("");
  const duetOn = useDuet((s) => s.running);
  const mode = useDuet((s) => s.mode);
  const tone = useTone((s) => s.id);
  const saying = useDuet((s) => s.saying);
  const duetError = useDuet((s) => s.error);
  const duetOver = useDuet((s) => s.over);
  const inCall = phase !== "off";
  const status = duetOn
    ? saying
      ? `${saying} is speaking`
      : "The two voices are thinking…"
    : sounding
      ? "Speaking"
      : duetOver && !inCall
        ? "Round over. Press Duet to keep going."
        : PHASE_TEXT[phase];

  return (
    <div className="talk">
      <header className="talk-head">
        <h1>CHIMERA Talk</h1>
        <p className="talk-status" role="status">
          {status}
        </p>
      </header>
      <div className="talk-controls">
        <button type="button" className={`act-primary${inCall ? " on" : ""}`} disabled={starting || duetOn} onClick={() => (inCall ? endTalk() : void startTalk())}>
          <span className={`act-icon ${inCall ? "stop" : "play"}`} aria-hidden="true" />
          {inCall ? "End" : "Talk"}
        </button>
        <Menu<ToneId> label="Voice" value={tone} options={TONES.map((t) => ({ value: t.id, label: t.label }))} onChange={pickTone} />
        <span className="talk-meter" role="meter" aria-label="Microphone level" aria-valuemin={0} aria-valuemax={1} aria-valuenow={Math.round(Math.min(1, level * 5) * 100) / 100}>
          <span style={{ transform: `scaleX(${Math.min(1, level * 5)})` }} />
        </span>
        <Chip on={muted} disabled={!inCall || phase === "typing"} onClick={toggleMute}>
          Mute
        </Chip>
        <Chip on={carryOn} onClick={toggleCarryOn} title="When you stay quiet after an answer, Chimera carries the conversation on">
          Keep talking
        </Chip>
        <Menu<Mode> label="Duet mode" value={mode} options={(Object.keys(MODES) as Mode[]).map((m) => ({ value: m, label: MODES[m].label, disabled: duetOn }))} onChange={pickMode} />
        <Chip
          on={duetOn}
          disabled={starting}
          onClick={() => {
            if (duetOn) return stopDuet();
            // the duet takes over from a call: one thing speaks at a time
            if (inCall) endTalk();
            void startDuet(typed);
          }}
          title="Two voices, Chimera and Sphinx, take turns in the chosen mode (about the words in the box, if any)"
        >
          {duetOn ? "Stop duet" : "Duet"}
        </Chip>
        <form
          className="talk-type"
          onSubmit={(e) => {
            e.preventDefault();
            // in a call, a line to the agent; otherwise the duet's topic
            if (inCall) {
              sendLine(typed);
              setTyped("");
            } else if (!duetOn) void startDuet(typed);
          }}
        >
          <input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            disabled={duetOn}
            aria-label={inCall ? "Type instead of talking" : "A topic for the duet"}
            placeholder={inCall ? "Or type here" : "A topic for Duet (optional)"}
          />
        </form>
      </div>
      {duetError && (
        <p className="talk-error" role="alert">
          {duetError}
        </p>
      )}
      {error && (
        <p className="talk-error" role="alert">
          {error}
        </p>
      )}
      <Screen className="talk-face" title="Voice" watch>
        <AnatomyView slots={speechSlots} info={speechInfo} overlay={speechWords} showFormants={false} />
      </Screen>
      <Screen className="talk-convo" title="Conversation">
        <Transcript />
      </Screen>
      <BeatCorner />
      <p className="talk-build" title="The commit this page was built from, and when">
        Build {typeof __TALK_BUILD__ === "string" ? __TALK_BUILD__ : "dev"}
      </p>
      <p className="talk-note">Every sound of the answer comes from a simulated airway, made in this page. Headphones keep the voice out of the microphone.</p>
    </div>
  );
}

/** The beatboxer's corner: play or stop, the pattern, and a light that hits with each sound. */
function BeatCorner() {
  const playing = useBeatbox((s) => s.playing);
  const preset = useBeatbox((s) => s.preset);
  const error = useBeatbox((s) => s.error);
  const volume = useBeatbox((s) => s.volume);
  const light = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      const level = beatVoice()?.level() ?? 0;
      if (light.current) light.current.style.opacity = String(Math.min(1, 0.15 + level * 25));
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <aside className="talk-beat" aria-label="Beatbox">
      <span ref={light} className="talk-beat-light" aria-hidden="true" />
      <Chip on={playing} onClick={() => (playing ? stopBeat() : void playBeat())} title="A second voice beatboxing (it joins a rap battle by itself)">
        {playing ? "Stop beat" : "Beatbox"}
      </Chip>
      <Menu label="Beat pattern" value={preset} options={BEATS.map((b) => ({ value: b, label: b }))} onChange={pickBeat} />
      <div className="talk-beat-volume">
        <Slider label="Volume" value={volume} min={0} max={1} onChange={setBeatVolume} format={(v) => `${Math.round(v * 100)}%`} />
      </div>
      {error && <span className="talk-error">{error}</span>}
    </aside>
  );
}

export function mountTalk(root: HTMLElement): void {
  root.replaceChildren();
  createRoot(root).render(
    <StrictMode>
      <TalkApp />
    </StrictMode>,
  );
}
