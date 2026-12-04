/**
 * The beatboxer in the corner: a second CHIMERA voice, on an engine of its own (one voice can't
 * rap and beatbox at once), playing one of the engine's beat patterns under the duet. It starts by
 * itself with a rap battle and stops when the round ends; its corner box plays and stops it too.
 */
import { create } from "zustand";
import { AudioEngine } from "../audio/AudioEngine.ts";
import { PRESETS } from "../ui/body.ts";
import { BEAT_PRESETS, beatReady, parseBeat } from "../wasm/engine.ts";

/** under the words, not over them, until the corner's slider says otherwise */
const VOLUME = 0.45;

export const BEATS: readonly string[] = BEAT_PRESETS.map((p) => p.name);

export const useBeatbox = create<{ playing: boolean; preset: string; volume: number; error: string | null }>(() => ({
  playing: false,
  volume: VOLUME,
  preset: BEAT_PRESETS.find((p) => p.name === "Breakbeat")?.name ?? BEAT_PRESETS[0].name,
  error: null,
}));

let voice: AudioEngine | null = null;

/** The beatboxer's own engine (its loudness, for the corner's pulse); null before it first plays. */
export function beatVoice(): AudioEngine | null {
  return voice;
}

function sendPattern(v: AudioEngine, playing: boolean): void {
  const p = BEAT_PRESETS.find((x) => x.name === useBeatbox.getState().preset) ?? BEAT_PRESETS[0];
  v.setBeat({ steps: parseBeat(p.text), bpm: p.bpm, swing: p.swing, playing, preset: p.name });
}

export async function playBeat(): Promise<void> {
  if (useBeatbox.getState().playing) return;
  useBeatbox.setState({ playing: true, error: null });
  try {
    if (!voice) {
      const v = new AudioEngine();
      await v.start();
      v.setBody(PRESETS.male);
      // a beatboxer waits with the jaw nearly closed; the sounds bring their own breath
      v.setArtic(beatReady(PRESETS.male));
      v.setVolume(useBeatbox.getState().volume);
      voice = v;
    } else await voice.start();
    // stopped while starting
    if (!useBeatbox.getState().playing) return;
    sendPattern(voice, true);
  } catch (e) {
    useBeatbox.setState({ playing: false, error: e instanceof Error ? e.message : String(e) });
  }
}

export function stopBeat(): void {
  useBeatbox.setState({ playing: false });
  voice?.setBeat({ playing: false });
}

export function pickBeat(name: string): void {
  useBeatbox.setState({ preset: name });
  if (voice && useBeatbox.getState().playing) sendPattern(voice, true);
}

export function setBeatVolume(volume: number): void {
  useBeatbox.setState({ volume });
  voice?.setVolume(volume);
}
