/**
 * Two CHIMERA voices talking to each other: Chimera (the male body) and Sphinx (the female body).
 * The agent writes each line in character (agent/src/duet.ts); the page says it in that voice,
 * switching the body between turns, and asks for the next line while this one is being said.
 * A round is a fixed number of lines, started by a press: two bots never talk unattended.
 */
import { create } from "zustand";
import { PRESETS } from "../ui/body.ts";
import { useStore } from "../ui/store.ts";
import { speakText, speakingNow, stopSpeaking } from "../ui/speech.ts";
import type { BodyMix } from "../wasm/types.ts";
import { MODES, SPEAKERS, type DuetLine, type DuetNext, type DuetReply, type Mode, type Speaker } from "../../agent/src/duet.ts";
import { DEFAULT_SOURCE } from "../wasm/engine.ts";
import { applyTone } from "./tones.ts";
import { playBeat, stopBeat, useBeatbox } from "./beatbox.ts";

/** whether this page started the beat for the round (a beat the user started stays on) */
let beatForRound = false;

/** a breath between turns */
const TURN_GAP_MS = 350;
/** an answer that hasn't come by then won't (the round ends) */
const LINE_WITHIN_MS = 20000;

const BODY: Record<Speaker, BodyMix> = { Chimera: PRESETS.male, Sphinx: PRESETS.female };

export interface SaidLine extends DuetLine {
  at: number;
}

interface DuetState {
  running: boolean;
  lines: SaidLine[];
  /** who is saying their line now */
  saying: Speaker | null;
  error: string | null;
  mode: Mode;
  /** a round ended by itself: pressing Duet again carries it on */
  over: boolean;
}

export const useDuet = create<DuetState>(() => ({ running: false, lines: [], saying: null, error: null, mode: "chat", over: false }));

/** the last round's mode and topic: a press with the same ones carries that duet on */
let lastKey = "";

export function pickMode(mode: Mode): void {
  useDuet.setState({ mode });
}

/** the round being run; a stop or a new round makes the old one's answers stale */
let round = 0;
let socket: WebSocket | null = null;
let asked = 0;
const waiting = new Map<number, (line: DuetLine | null) => void>();

function connect(): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/agents/talk-agent/duet-${crypto.randomUUID()}`);
    ws.onopen = () => resolve(ws);
    ws.onerror = () => reject(new Error("Couldn't reach the voice agent."));
    ws.onmessage = (e) => {
      if (typeof e.data !== "string") return;
      let m: Partial<DuetReply>;
      try {
        m = JSON.parse(e.data) as Partial<DuetReply>;
      } catch {
        return;
      }
      if (m.type !== "duet_line" || typeof m.id !== "number") return;
      waiting.get(m.id)?.(m.line ?? null);
      waiting.delete(m.id);
    };
    ws.onclose = () => {
      for (const done of waiting.values()) done(null);
      waiting.clear();
      if (socket === ws) socket = null;
    };
  });
}

function ask(ws: WebSocket, speaker: Speaker, lines: DuetLine[], topic: string, mode: Mode): Promise<DuetLine | null> {
  const id = ++asked;
  const msg: DuetNext = { type: "duet_next", speaker, lines, topic, mode, id };
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      waiting.delete(id);
      resolve(null);
    }, LINE_WITHIN_MS);
    waiting.set(id, (line) => {
      clearTimeout(timer);
      resolve(line);
    });
    ws.send(JSON.stringify(msg));
  });
}

/** past the plan's end: the scheduling lead and the last sound's release */
const TAIL_MS = 150;

/**
 * Resolves when a line of this length has been said. Timed from the plan, not from the voice's
 * clock: each turn changes the body, which starts the clock again, and until fresh telemetry
 * arrives the old voice's (much later) clock made the new line look over at once, so the next
 * voice cut in 0.35 s later ("sometimes they interrupt the other one's verse").
 */
function said(seconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, seconds * 1000 + TAIL_MS));
}

const other = (s: Speaker): Speaker => SPEAKERS.find((x) => x !== s)!;

async function say(line: DuetLine, mode: Mode): Promise<void> {
  const store = useStore.getState();
  const body = BODY[line.speaker];
  // the other voice: a new body (its pitch comes with it)
  if (store.body.female !== body.female || store.body.child !== body.child) {
    // the last line is over; on the new voice's clock it would read as sounding (see applyTone)
    stopSpeaking();
    store.setBody(body);
  }
  const { source } = useStore.getState();
  useDuet.setState({ saying: line.speaker });
  // a verse's lines (one per line) are said as phrases of one breath group, not run together
  const text = line.text.replace(/\s*\n+\s*/g, ", ");
  const spoken = await speakText(text, { ipa: false, lang: "en", body, rate: MODES[mode].rate, f0: source.f0 });
  if (spoken) await said(spoken.plan.end);
}

/** Run a round of the duet, about `topic` (or one they pick). */
export async function startDuet(topic: string): Promise<void> {
  const mine = ++round;
  const mode = useDuet.getState().mode;
  const count = MODES[mode].lines;
  const key = `${mode}\n${topic.trim()}`;
  // same mode and topic: carry the duet on from where it stopped, otherwise a fresh one
  const carry = key === lastKey ? useDuet.getState().lines.map(({ speaker, text }): DuetLine => ({ speaker, text })) : [];
  lastKey = key;
  useDuet.setState((s) => ({ running: true, lines: carry.length ? s.lines : [], saying: null, error: null, over: false }));
  const store = useStore.getState();
  await store.start();
  if (!useStore.getState().started) return endRound(mine, useStore.getState().startError ?? "The audio could not start.");
  try {
    socket ??= await connect();
  } catch (e) {
    return endRound(mine, e instanceof Error ? e.message : String(e));
  }
  const ws = socket;
  // a rap battle has a beatboxer in the corner
  if (mode === "rap" && !useBeatbox.getState().playing) {
    beatForRound = true;
    void playBeat();
  }
  // the two voices in their plain sound (a talking tone like Whisper would carry over)
  useStore.getState().setSource({ ...DEFAULT_SOURCE });
  let lines: DuetLine[] = carry;
  const first: Speaker = carry.length ? other(carry[carry.length - 1].speaker) : "Chimera";
  let next: Promise<DuetLine | null> | null = ask(ws, first, lines, topic.trim(), mode);
  for (let i = 0; i < count && next; i++) {
    const line: DuetLine | null = await next;
    if (mine !== round) return;
    if (!line) return endRound(mine, "The other voice didn't answer. Press Duet to try again.");
    lines = [...lines, line];
    useDuet.setState((s) => ({ lines: [...s.lines, { ...line, at: Date.now() }] }));
    // the next line is written while this one is said
    next = i + 1 < count ? ask(ws, other(line.speaker), lines, topic.trim(), mode) : null;
    await say(line, mode);
    if (mine !== round) return;
    await new Promise((r) => setTimeout(r, TURN_GAP_MS));
    if (mine !== round) return;
  }
  endRound(mine, null, true);
}

function endRound(mine: number, error: string | null, over = false): void {
  if (mine !== round) return;
  round++;
  useDuet.setState({ running: false, saying: null, error, over });
  if (beatForRound) stopBeat();
  beatForRound = false;
  // back to the voice picked for talking
  if (useStore.getState().started) applyTone();
}

export function stopDuet(): void {
  if (speakingNow()) stopSpeaking();
  endRound(round, null);
}
