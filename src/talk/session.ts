/**
 * A conversation with the Talk agent (agent/): the Agents SDK's voice client sends the microphone to
 * the agent, which transcribes it and streams its reply back as text. CHIMERA says the reply here,
 * a sentence at a time, each queued after the one sounding. The agent makes no audio.
 */
import { create } from "zustand";
import { VoiceClient, WebSocketVoiceTransport, type VoiceTransport, type VoiceTransportCloseInfo } from "agents/voice/client";
import { useStore } from "../ui/store.ts";
import { speakText, stopSpeaking, speakingNow } from "../ui/speech.ts";
import { SentenceCutter } from "./sentences.ts";
import { applyTone, currentTone } from "./tones.ts";
import { playEchoSafe, type EchoSafeOutput } from "./echoSafe.ts";
import { isEcho } from "../../agent/src/echo.ts";

export interface Line {
  role: "user" | "assistant";
  text: string;
}

/** "typing": connected without the microphone (blocked or missing), so the caller types */
type Phase = "off" | "connecting" | "typing" | "listening" | "thinking" | "speaking";

interface TalkState {
  phase: Phase;
  lines: Line[];
  /** what the caller is saying, as heard so far */
  hearing: string | null;
  error: string | null;
  muted: boolean;
  /** the microphone's loudness (RMS, 0 to about 0.3) */
  level: number;
  /** when the caller stays quiet after a reply, the voice carries the conversation on */
  carryOn: boolean;
}

export const useTalk = create<TalkState>(() => ({ phase: "off", lines: [], hearing: null, error: null, muted: false, level: 0, carryOn: true }));

/** The SDK's WebSocket transport, with the agent's messages seen here first (to speak the reply's text). */
class TappedTransport implements VoiceTransport {
  onopen: (() => void) | null = null;
  onclose: ((info?: VoiceTransportCloseInfo) => void) | null = null;
  onerror: ((error?: unknown) => void) | null = null;
  onmessage: ((data: string | ArrayBuffer | Blob) => void) | null = null;
  private readonly inner: WebSocketVoiceTransport;

  constructor(options: ConstructorParameters<typeof WebSocketVoiceTransport>[0], tap: (msg: { type?: string; text?: string; role?: string }) => void) {
    this.inner = new WebSocketVoiceTransport(options);
    this.inner.onopen = () => this.onopen?.();
    this.inner.onclose = (info) => this.onclose?.(info);
    this.inner.onerror = (e) => this.onerror?.(e);
    this.inner.onmessage = (data) => {
      if (typeof data === "string") {
        try {
          tap(JSON.parse(data) as { type?: string; text?: string; role?: string });
        } catch {
          // not JSON: the client decides what it is
        }
      }
      this.onmessage?.(data);
    };
  }
  get connected(): boolean {
    return this.inner.connected;
  }
  sendJSON(data: Record<string, unknown>): void {
    this.inner.sendJSON(data);
  }
  sendBinary(data: ArrayBuffer): void {
    this.inner.sendBinary(data);
  }
  connect(): void {
    this.inner.connect();
  }
  disconnect(): void {
    this.inner.disconnect();
  }
}

let client: VoiceClient | null = null;
let cutter = new SentenceCutter();
/** the reply being said; a newer one (or an interruption) makes its remaining sentences unsaid */
let replyId = 0;
/** the reply's text so far: words heard that are its own are the voice's echo, not the caller */
let replyText = "";
let output: EchoSafeOutput | null = null;

/** how long the caller may stay quiet after the voice finishes before it carries on */
const QUIET_MS = 6000;
/** follow-ups in a row with no word from the caller: then it waits for them (nobody may be there) */
const MAX_CARRY_ON = 2;
let quietTimer: ReturnType<typeof setTimeout> | null = null;
let carriedOn = 0;

function cancelQuiet(): void {
  if (quietTimer) clearTimeout(quietTimer);
  quietTimer = null;
}

/** The caller said something: the next silence may be carried on again. */
function callerSpoke(): void {
  cancelQuiet();
  carriedOn = 0;
}

/** The voice has finished what it was saying (TalkApp sees it stop sounding). */
export function voiceFinished(): void {
  cancelQuiet();
  const { carryOn, hearing, phase } = useTalk.getState();
  if (!client || !carryOn || hearing || carriedOn >= MAX_CARRY_ON || phase === "off" || phase === "connecting") return;
  const c = client;
  quietTimer = setTimeout(() => {
    quietTimer = null;
    if (client !== c || speakingNow() || useTalk.getState().hearing) return;
    carriedOn++;
    c.sendJSON({ type: "carry_on" });
  }, QUIET_MS);
}

export function toggleCarryOn(): void {
  const on = !useTalk.getState().carryOn;
  useTalk.setState({ carryOn: on });
  if (!on) cancelQuiet();
}

function say(piece: string, id: number): void {
  if (id !== replyId) return;
  const tone = currentTone();
  void speakText(piece, { ipa: false, lang: "en", body: tone.body, rate: tone.rate, f0: tone.f0, queue: true });
}

/** The caller spoke over the voice: stop saying the rest of the reply. */
function hush(): void {
  replyId++;
  replyText = "";
  cutter = new SentenceCutter();
  if (speakingNow()) stopSpeaking();
}

function onAgentMessage(msg: { type?: string; text?: string; role?: string }): void {
  switch (msg.type) {
    case "transcript":
      if (msg.role === "user") callerSpoke();
      break;
    case "transcript_start":
      cancelQuiet();
      hush();
      break;
    case "transcript_delta":
      replyText += msg.text ?? "";
      for (const piece of cutter.push(msg.text ?? "")) say(piece, replyId);
      break;
    case "transcript_end":
      // a reply the agent says whole (a follow-up through speak()) comes with no deltas
      if (!replyText && msg.text) {
        replyText = msg.text;
        cutter.push(msg.text);
      }
      for (const piece of cutter.flush()) say(piece, replyId);
      break;
    // no case for playback_interrupt: the agent sends it when it hears speech start, which may be
    // the voice's own echo; the words heard (interimtranscript) decide whether the caller spoke
  }
}

/** Start a call: the audio first (it needs the tap that called this), then the microphone and the agent. */
export async function startTalk(): Promise<void> {
  if (client) return;
  useTalk.setState({ phase: "connecting", error: null });
  const store = useStore.getState();
  await store.start();
  if (!useStore.getState().started) {
    useTalk.setState({ phase: "off", error: useStore.getState().startError ?? "The audio could not start." });
    return;
  }
  applyTone();
  // ask for the microphone here, so a refusal can be told apart from a slow connection (the SDK
  // asks again in startCall; a granted permission makes that one silent)
  const mic = await micAllowed();
  // the voice through WebRTC, so the browser's echo canceller keeps it out of the microphone (after
  // the microphone: with its permission, the loopback's two ends can find each other)
  if (mic && !output) {
    void playEchoSafe().then((o) => {
      // the call ended while it was being set up
      if (!client) o?.close();
      else output = o;
    });
  }
  const options = { agent: "TalkAgent", name: crypto.randomUUID() };
  const c = new VoiceClient({ ...options, transport: new TappedTransport(options, onAgentMessage) });
  client = c;
  // a call that has ended (or failed to start) says nothing more: its events would read as the next call's
  const mine = <T,>(f: (v: T) => void) => (v: T) => {
    if (client === c) f(v);
  };
  c.addEventListener("statuschange", mine((s) => useTalk.setState({ phase: s === "idle" ? (mic ? "connecting" : "typing") : s })));
  c.addEventListener("transcriptchange", mine((t) => useTalk.setState({ lines: t.map((m) => ({ role: m.role, text: m.text })) })));
  c.addEventListener(
    "interimtranscript",
    mine((text) => {
      useTalk.setState({ hearing: text });
      if (text && !isEcho(text, replyText)) cancelQuiet();
      // the caller started talking (two words that aren't the reply's own): the voice gives way
      if (text && speakingNow() && text.trim().split(/\s+/).length >= 2 && !isEcho(text, replyText)) hush();
    }),
  );
  c.addEventListener("error", mine((e) => useTalk.setState({ error: e })));
  c.addEventListener("mutechange", mine((m) => useTalk.setState({ muted: m })));
  c.addEventListener("audiolevelchange", mine((level) => useTalk.setState({ level })));
  // startCall gives up (with only an error event) unless the socket is open: wait for it
  const open = new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(false), 15000);
    c.addEventListener("connectionchange", (up) => {
      if (up) {
        clearTimeout(timer);
        resolve(true);
      }
    });
  });
  c.connect();
  if (!(await open) || client !== c) {
    if (client === c) {
      endTalk();
      useTalk.setState({ error: "Couldn't reach the voice agent. Try again in a moment." });
    }
    return;
  }
  if (!mic) {
    useTalk.setState({ phase: "typing", error: "The microphone is blocked or missing. Allow it in the browser and press Talk again, or type below." });
    return;
  }
  try {
    await c.startCall();
  } catch (e) {
    endTalk();
    useTalk.setState({ error: `Couldn't reach the voice agent (${e instanceof Error ? e.message : String(e)}). Try again in a moment.` });
  }
}

/** Whether the page may use a microphone (the stream is let go at once). */
async function micAllowed(): Promise<boolean> {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    for (const t of stream.getTracks()) t.stop();
    return true;
  } catch {
    return false;
  }
}

export function endTalk(): void {
  const c = client;
  client = null;
  callerSpoke();
  hush();
  output?.close();
  output = null;
  if (c) {
    c.endCall();
    c.disconnect();
  }
  useTalk.setState({ phase: "off", hearing: null, error: null, level: 0 });
}

export function toggleMute(): void {
  client?.toggleMute();
}

/** Type instead of talking (the agent answers the same way). */
export function sendLine(text: string): void {
  if (!client || !text.trim()) return;
  callerSpoke();
  client.sendText(text.trim());
}
