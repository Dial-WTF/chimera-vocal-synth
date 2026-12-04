/** CHIMERA Talk cuts a streamed reply into sentences the voice can start on before the reply ends. */
import { expect, test } from "bun:test";
import { SentenceCutter } from "../src/talk/sentences.ts";

test("each sentence is said once it is complete, however the tokens split it", () => {
  const c = new SentenceCutter();
  const said: string[] = [];
  for (const tok of ["Hel", "lo there", ". How", " are you", "? I'm", " fine", "."]) said.push(...c.push(tok));
  expect(said).toEqual(["Hello there.", "How are you?"]);
  expect(c.flush()).toEqual(["I'm fine."]);
});

test("a full stop at the end of what has arrived waits: it may be a decimal point", () => {
  const c = new SentenceCutter();
  expect(c.push("It is 3.")).toEqual([]);
  expect(c.push("5 metres long. Yes")).toEqual(["It is 3.5 metres long."]);
});

test("a closing quote stays with its sentence", () => {
  const c = new SentenceCutter();
  expect(c.push('She said "hi." Then')).toEqual(['She said "hi."']);
});

test("a long clause is said at its comma instead of waiting for the sentence to end", () => {
  const c = new SentenceCutter();
  const said = c.push("When the air leaves the lungs and passes the vocal folds, they start to shake and buzz");
  expect(said).toEqual(["When the air leaves the lungs and passes the vocal folds,"]);
});

import { isEcho } from "../agent/src/echo.ts";

test("the voice heard back through the microphone is its own reply, not the caller", () => {
  const reply = "The mollusk is a type of animal that has a soft body, often protected by a shell.";
  expect(isEcho("the mollusk is a type", reply)).toBe(true);
  expect(isEcho("soft body often protected", reply)).toBe(true);
  expect(isEcho("wait stop tell me about carrots", reply)).toBe(false);
  expect(isEcho("", reply)).toBe(false);
  expect(isEcho("hello there", "")).toBe(false);
});

import { parseDuetNext, duetMessages, MAX_LINES, MAX_TEXT } from "../agent/src/duet.ts";

test("a duet request is checked before the agent writes from it (it comes off the wire)", () => {
  expect(parseDuetNext({ type: "duet_next", speaker: "Chimera", lines: [], topic: "rain", id: 1 })?.topic).toBe("rain");
  expect(parseDuetNext({ type: "duet_next", speaker: "Bob", lines: [], id: 1 })).toBeNull();
  expect(parseDuetNext({ type: "duet_next", speaker: "Sphinx", lines: [{ speaker: "Eve", text: "hi" }], id: 1 })).toBeNull();
  expect(parseDuetNext({ type: "carry_on" })).toBeNull();
  const long = parseDuetNext({ type: "duet_next", speaker: "Sphinx", lines: Array.from({ length: 50 }, () => ({ speaker: "Chimera", text: "x".repeat(5000) })), topic: "y".repeat(5000), id: 2 })!;
  expect(long.lines.length).toBe(MAX_LINES);
  expect(long.lines[0].text.length).toBe(MAX_TEXT);
  expect(long.topic.length).toBe(MAX_TEXT);
});

test("each voice reads the duet from its own side", () => {
  const next = parseDuetNext({ type: "duet_next", speaker: "Sphinx", lines: [{ speaker: "Chimera", text: "Hello." }], topic: "", id: 3 })!;
  const m = duetMessages(next, "");
  expect(m[0].role).toBe("system");
  expect(m.at(-1)).toEqual({ role: "user", content: "Hello." });
});

test("a duet's mode comes from a fixed list; anything else is a chat", () => {
  expect(parseDuetNext({ type: "duet_next", speaker: "Chimera", lines: [], mode: "rap", id: 4 })?.mode).toBe("rap");
  expect(parseDuetNext({ type: "duet_next", speaker: "Chimera", lines: [], mode: "toString", id: 5 })?.mode).toBe("chat");
  expect(parseDuetNext({ type: "duet_next", speaker: "Chimera", lines: [], id: 6 })?.mode).toBe("chat");
});
