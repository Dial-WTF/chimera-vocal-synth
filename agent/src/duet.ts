/**
 * Two CHIMERA voices talking to each other: the page asks for the next line of one of them, given
 * the lines so far, and says it in that voice. The wire format is shared with the page
 * (src/talk/duet.ts), so it is defined once, here.
 */
export const SPEAKERS = ["Chimera", "Sphinx"] as const;
export type Speaker = (typeof SPEAKERS)[number];

/** what the two voices are doing */
export const MODES = {
  chat: {
    label: "Chat",
    lines: 10,
    rate: 1,
    maxTokens: 100,
    rule: "Have a friendly conversation. Write only your next line: one or two short sentences, warm and natural, building on what was just said. Sometimes ask a question back.",
  },
  rap: {
    label: "Rap battle",
    lines: 6,
    rate: 1.15,
    maxTokens: 140,
    rule: "This is a rap battle. Write only your next verse: exactly four short lines that rhyme in pairs, with punchy rhythm, answering and playfully roasting your opponent's last verse. Keep it clean and good natured: no swearing, no cruelty about real people. Put each line on its own line.",
  },
  debate: {
    label: "Debate",
    lines: 8,
    rate: 1.02,
    maxTokens: 110,
    rule: "This is a friendly debate. You take the opposite side from your opponent. Write only your next point: two short sentences that answer their last point and make one of your own.",
  },
  story: {
    label: "Story together",
    lines: 10,
    rate: 0.95,
    maxTokens: 100,
    rule: "Tell a story together, taking turns. Write only the next part: one or two short sentences that carry on from exactly where the story stopped, adding something new. Never end the story before the last turns.",
  },
} as const;
export type Mode = keyof typeof MODES;
export const isMode = (v: unknown): v is Mode => typeof v === "string" && Object.hasOwn(MODES, v);

export interface DuetLine {
  speaker: Speaker;
  text: string;
}

/** page → agent: write the next line for `speaker` */
export interface DuetNext {
  type: "duet_next";
  speaker: Speaker;
  lines: DuetLine[];
  topic: string;
  mode: Mode;
  /** echoed back, so a stale answer (a stopped or restarted duet) can be told apart */
  id: number;
}

/** agent → page */
export interface DuetReply {
  type: "duet_line";
  id: number;
  line: DuetLine | null;
}

/** the most lines the agent reads back (older ones are dropped) and the longest a line or topic may be */
export const MAX_LINES = 12;
export const MAX_TEXT = 400;

const isSpeaker = (v: unknown): v is Speaker => SPEAKERS.includes(v as Speaker);

/** A duet_next message from the page, checked (it comes off the wire), or null. */
export function parseDuetNext(v: unknown): DuetNext | null {
  if (typeof v !== "object" || v === null) return null;
  const m = v as Record<string, unknown>;
  if (m.type !== "duet_next" || !isSpeaker(m.speaker) || typeof m.id !== "number" || !Array.isArray(m.lines)) return null;
  const lines: DuetLine[] = [];
  for (const l of m.lines.slice(-MAX_LINES)) {
    const line = l as Record<string, unknown>;
    if (!isSpeaker(line.speaker) || typeof line.text !== "string") return null;
    lines.push({ speaker: line.speaker, text: line.text.slice(0, MAX_TEXT) });
  }
  const topic = typeof m.topic === "string" ? m.topic.slice(0, MAX_TEXT) : "";
  const mode = isMode(m.mode) ? m.mode : "chat";
  return { type: "duet_next", speaker: m.speaker, lines, topic, mode, id: m.id };
}

const PERSONA: Record<Speaker, string> = {
  Chimera: "You are Chimera, a calm, curious voice with a low male voice, fond of how things work.",
  Sphinx: "You are Sphinx, a quick, playful voice with a higher female voice, fond of riddles and big questions.",
};

/** The messages for the model: the lines so far from `speaker`'s side (theirs as assistant). */
export function duetMessages(next: DuetNext, spoken: string): { role: "system" | "user" | "assistant"; content: string }[] {
  const other = SPEAKERS.find((s) => s !== next.speaker)!;
  const system = [
    PERSONA[next.speaker],
    `You and ${other} are two voices of CHIMERA, a synthesizer that speaks by simulating lungs, vocal folds, a throat and a mouth in a web browser, talking with each other while a listener overhears.`,
    next.topic ? `The subject: ${next.topic}.` : "Pick something fun as the subject and keep to it.",
    MODES[next.mode].rule,
    spoken,
  ].join(" ");
  const messages: { role: "system" | "user" | "assistant"; content: string }[] = [{ role: "system", content: system }];
  for (const l of next.lines) messages.push({ role: l.speaker === next.speaker ? "assistant" : "user", content: l.text });
  if (!next.lines.length || next.lines.at(-1)!.speaker === next.speaker) messages.push({ role: "user", content: `(${other} is listening. Say your line.)` });
  return messages;
}
