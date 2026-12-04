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
import { SPEAKERS, type DuetLine, type DuetNext, type DuetReply, type Speaker } from "../../agent/src/duet.ts";

/** lines in one round */
const LINES_PER_ROUND = 10;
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
}

export const useDuet = create<DuetState>(() => ({ running: false, lines: [], saying: null, error: null }));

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

function ask(ws: WebSocket, speaker: Speaker, lines: DuetLine[], topic: string): Promise<DuetLine | null> {
  const id = ++asked;
  const msg: DuetNext = { type: "duet_next", speaker, lines, topic, id };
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

/** Resolves once the voice has finished what it is saying (checked each frame). */
function finished(): Promise<void> {
  return new Promise((resolve) => {
    const check = () => (speakingNow() ? requestAnimationFrame(check) : resolve());
    requestAnimationFrame(check);
  });
}

const other = (s: Speaker): Speaker => SPEAKERS.find((x) => x !== s)!;

async function say(line: DuetLine): Promise<void> {
  const store = useStore.getState();
  const body = BODY[line.speaker];
  // the other voice: a new body (its pitch comes with it)
  if (store.body.female !== body.female || store.body.child !== body.child) store.setBody(body);
  const { source } = useStore.getState();
  useDuet.setState({ saying: line.speaker });
  await speakText(line.text, { ipa: false, lang: "en", body, rate: 1, f0: source.f0 });
  await finished();
}

/** Run a round of the duet, about `topic` (or one they pick). */
export async function startDuet(topic: string): Promise<void> {
  const mine = ++round;
  useDuet.setState({ running: true, lines: [], saying: null, error: null });
  const store = useStore.getState();
  await store.start();
  if (!useStore.getState().started) return endRound(mine, useStore.getState().startError ?? "The audio could not start.");
  try {
    socket ??= await connect();
  } catch (e) {
    return endRound(mine, e instanceof Error ? e.message : String(e));
  }
  const ws = socket;
  let lines: DuetLine[] = [];
  let next: Promise<DuetLine | null> | null = ask(ws, "Chimera", lines, topic.trim());
  for (let i = 0; i < LINES_PER_ROUND && next; i++) {
    const line: DuetLine | null = await next;
    if (mine !== round) return;
    if (!line) return endRound(mine, "The other voice didn't answer. Press Duet to try again.");
    lines = [...lines, line];
    useDuet.setState((s) => ({ lines: [...s.lines, { ...line, at: Date.now() }] }));
    // the next line is written while this one is said
    next = i + 1 < LINES_PER_ROUND ? ask(ws, other(line.speaker), lines, topic.trim()) : null;
    await say(line);
    if (mine !== round) return;
    await new Promise((r) => setTimeout(r, TURN_GAP_MS));
    if (mine !== round) return;
  }
  endRound(mine, null);
}

function endRound(mine: number, error: string | null): void {
  if (mine !== round) return;
  round++;
  useDuet.setState({ running: false, saying: null, error });
  // back to the usual voice for talking
  const store = useStore.getState();
  if (store.body.female !== 0 || store.body.child !== 0) store.setBody(PRESETS.male);
}

export function stopDuet(): void {
  if (speakingNow()) stopSpeaking();
  endRound(round, null);
}
