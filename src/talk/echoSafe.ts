/**
 * Plays CHIMERA's output through a WebRTC loopback inside the page, so the browser's echo canceller
 * hears what the speakers play and takes it out of the microphone. Chrome's canceller ignores Web
 * Audio's own output, so without this the voice reaches the agent as if the caller had said it,
 * and cuts itself off.
 */
import { engine } from "../audio/AudioEngine.ts";

/** Opus at a music bitrate: the default (about 32 kbit/s) is tuned for speech and dulls the voice */
function richOpus(sdp: string): string {
  const pt = /a=rtpmap:(\d+) opus\/48000/.exec(sdp)?.[1];
  if (!pt) return sdp;
  return sdp.replace(new RegExp(`a=fmtp:${pt} ([^\\r\\n]*)`), (_m, params: string) => `a=fmtp:${pt} ${params};maxaveragebitrate=128000;stereo=0`);
}

/** how long the loopback may take to carry audio before the voice stays on the direct path */
const FLOWING_WITHIN_MS = 3000;

export interface EchoSafeOutput {
  close(): void;
}

/** Route the engine's output through the loopback; on failure the voice stays on the direct path. */
export async function playEchoSafe(): Promise<EchoSafeOutput | null> {
  const stream = engine.recordStream();
  if (!stream || typeof RTCPeerConnection === "undefined") return null;
  const a = new RTCPeerConnection();
  const b = new RTCPeerConnection();
  const el = new Audio();
  el.autoplay = true;
  const close = () => {
    engine.setDirectOutput(true);
    el.srcObject = null;
    a.close();
    b.close();
  };
  try {
    a.onicecandidate = (e) => e.candidate && void b.addIceCandidate(e.candidate);
    b.onicecandidate = (e) => e.candidate && void a.addIceCandidate(e.candidate);
    // the received track unmutes when audio actually arrives; until then (or if the two ends never
    // connect: without microphone permission Chrome hides local addresses behind .local names that
    // may not resolve) the voice stays on the direct path
    const heard = new Promise<MediaStream>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("the loopback never carried audio")), FLOWING_WITHIN_MS);
      b.ontrack = (e) => {
        const ms = e.streams[0] ?? new MediaStream([e.track]);
        el.srcObject = ms;
        const flowing = () => {
          clearTimeout(timer);
          resolve(ms);
        };
        if (!e.track.muted) flowing();
        else e.track.addEventListener("unmute", flowing, { once: true });
      };
    });
    for (const t of stream.getAudioTracks()) a.addTrack(t, stream);
    const offer = await a.createOffer();
    await a.setLocalDescription(offer);
    await b.setRemoteDescription({ type: "offer", sdp: richOpus(offer.sdp ?? "") });
    const answer = await b.createAnswer();
    await b.setLocalDescription(answer);
    await a.setRemoteDescription({ type: "answer", sdp: richOpus(answer.sdp ?? "") });
    await heard;
    await el.play();
    // only now: until the element plays, the direct path is the only one sounding
    engine.setDirectOutput(false);
    return { close };
  } catch {
    close();
    return null;
  }
}
