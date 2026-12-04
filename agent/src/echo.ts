/**
 * Whether what the microphone heard is CHIMERA's own reply coming back from the speakers: nearly
 * all its words are words of the reply. Used by the page (a heard echo doesn't interrupt the
 * voice) and by the agent (a heard echo isn't a turn). Shared, so both judge the same way.
 */
const words = (text: string): string[] => text.toLowerCase().match(/[a-z0-9']+/g) ?? [];

/** at least this share of the heard words must be in the reply */
const SHARE = 0.75;

export function isEcho(heard: string, reply: string): boolean {
  const h = words(heard);
  if (!h.length) return false;
  const said = new Set(words(reply));
  if (!said.size) return false;
  const inReply = h.filter((w) => said.has(w)).length;
  return inReply / h.length >= SHARE;
}
