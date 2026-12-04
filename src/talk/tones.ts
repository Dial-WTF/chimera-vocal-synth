/**
 * The voice Chimera talks in: a body and a few source settings, picked from a menu. Every tone
 * starts from the engine's default source, so nothing from the last tone carries over. Measured
 * on a spoken sentence (16 kHz render): breathy roughly doubles the share of high-frequency noise,
 * a whisper is unvoiced, bright is louder and sharper.
 */
import { create } from "zustand";
import { PRESETS } from "../ui/body.ts";
import { useStore } from "../ui/store.ts";
import { stopSpeaking } from "../ui/speech.ts";
import { DEFAULT_SOURCE } from "../wasm/engine.ts";
import type { BodyMix, VoiceSource } from "../wasm/types.ts";

export type ToneId = "natural" | "warm" | "bright" | "gravel" | "whisper" | "child" | "robot";

export interface Tone {
  id: ToneId;
  label: string;
  body: BodyMix;
  /** speaking pitch (Hz) */
  f0: number;
  /** speaking rate (1: as planned) */
  rate: number;
  source: Partial<VoiceSource>;
}

export const TONES: readonly Tone[] = [
  { id: "natural", label: "Natural", body: PRESETS.male, f0: 110, rate: 1, source: {} },
  { id: "warm", label: "Warm and soft", body: PRESETS.male, f0: 98, rate: 0.92, source: { breathiness: 0.35, tension: 0.35, brightness: 0.15 } },
  { id: "bright", label: "Bright", body: PRESETS.female, f0: 205, rate: 1.05, source: { tension: 0.6, brightness: 0.5 } },
  { id: "gravel", label: "Gravelly", body: PRESETS.male, f0: 88, rate: 0.95, source: { roughness: 0.6, fry: 0.45, tension: 0.7 } },
  { id: "whisper", label: "Whisper", body: PRESETS.female, f0: 180, rate: 0.95, source: { voiced: false, breathiness: 0.8 } },
  { id: "child", label: "Child", body: PRESETS.child, f0: 260, rate: 1.08, source: { brightness: 0.4 } },
  // the robotic, Vocaloid-like sound: no drift, glide or roughness, a hard bright buzz
  { id: "robot", label: "Robot", body: PRESETS.male, f0: 120, rate: 1, source: { drift: 0, glide: 0, roughness: 0, breathiness: 0, tension: 0.8, brightness: 0.6 } },
];

export const useTone = create<{ id: ToneId }>(() => ({ id: "natural" }));

export function currentTone(): Tone {
  const id = useTone.getState().id;
  return TONES.find((t) => t.id === id) ?? TONES[0];
}

/** Make the voice this tone (its body, then its source from the defaults up). */
export function applyTone(tone: Tone = currentTone()): void {
  const store = useStore.getState();
  if (store.body.female !== tone.body.female || store.body.child !== tone.body.child) {
    // a new body is a new voice whose clock starts again: what the old one was saying is over (left
    // as it was, the last plan read as sounding until the new clock passed its end: "Speaking" with
    // nothing heard, about 12 s after a rap battle)
    stopSpeaking();
    store.setBody(tone.body);
  }
  useStore.getState().setSource({ ...DEFAULT_SOURCE, ...tone.source, f0: tone.f0 });
}

export function pickTone(id: ToneId): void {
  useTone.setState({ id });
  if (useStore.getState().started) applyTone();
}
