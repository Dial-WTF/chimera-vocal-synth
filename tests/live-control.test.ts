/**
 * Ownership and ordering of live control: the worklet applies messages in the order they arrive,
 * to the voice they were meant for (score messages right after a body change play on the new
 * voice; a beat stop cancels a hit sent just before it), and MIDI notes held on several
 * keyboards/channels end only when the last one lets go. (Tagged releases: crates/chimera/tests/live_control.rs.)
 */
import { describe, expect, test } from "bun:test";
import { wasmModule } from "./harness.ts";
import { fromUtf8 } from "../src/wasm/wire.ts";

/** the processor class, kept by the first test (the module registers it once per run) */
let shared: { Ctor: new (o: unknown) => unknown; posted: { type: string }[] } | null = null;

describe("worklet ordering", () => {
  test("a note scheduled right after a body change plays on the new voice; a stop cancels what came before it", async () => {
    type Proc = { port: { onmessage: ((e: { data: unknown }) => void) | null }; process: (i: unknown, o: Float32Array[][]) => boolean };
    let Ctor: (new (o: unknown) => Proc) | null = null;
    const posted: { type: string; body?: unknown; message?: string }[] = [];
    const g = globalThis as Record<string, unknown>;
    g.sampleRate = 48000;
    g.AudioWorkletProcessor = class {
      port = { onmessage: null as unknown, postMessage: (m: { type: string }) => posted.push(m) };
    };
    g.registerProcessor = (_name: string, ctor: typeof Ctor) => (Ctor = ctor);
    await import("../src/worklet/processor.ts");
    shared = { Ctor: Ctor as unknown as new (o: unknown) => unknown, posted };
    const p = new Ctor!({ processorOptions: { module: wasmModule } });
    const send = (data: unknown) => p.port.onmessage!({ data });
    const block = () => p.process([], [[new Float32Array(128)]]);
    // the processor's engine, for inspection
    const { x, h } = p as unknown as { x: Record<string, (...a: number[]) => number> & { memory: WebAssembly.Memory }; h: number };
    const scoreSize = () => {
      x.engine_score_json(h);
      return JSON.parse(fromUtf8(new Uint8Array(x.memory.buffer, x.chimera_result_ptr(), x.chimera_result_len()))).length;
    };
    const body = () => ({ female: x.engine_body_female(h), child: x.engine_body_child(h) });
    const FEMALE = { female: 1, child: 0 }, MALE = { female: 0, child: 0 }, CHILD = { female: 0, child: 1 };

    const breath = { t0: 0, t1: 1, rampIn: 0.04, rampOut: 0.05, strength: 1, targets: { breath: 1 }, label: "breath" };
    send({ type: "body", body: FEMALE });
    send({ type: "schedule", gestures: [breath], segments: [], end: 1, id: 1, replace: false, lead: 0.006 });
    block();
    expect(body()).toEqual(FEMALE); // the new voice
    expect(posted.filter((m) => m.type === "ready").at(-1)?.body).toEqual(FEMALE);
    expect(scoreSize()).toBe(1); // holding the note

    // a beat stop sent after a hit, around a body change, still cancels that hit
    send({ type: "beat", steps: [{ id: "B" }, null, null, null], bpm: 96, playing: true });
    for (let i = 0; i < 20; i++) block();
    send({ type: "body", body: MALE });
    send({ type: "beatHit", id: "B" });
    send({ type: "beat", playing: false });
    block();
    expect(body()).toEqual(MALE);
    expect(scoreSize()).toBe(0);

    // three full-size schedules, then a stop: the stop comes after all three
    const big = Array.from({ length: 4000 }, (_, i) => ({ ...breath, t0: 1 + i * 1e-3, t1: 1.5 + i * 1e-3, label: `g${i}` }));
    send({ type: "body", body: CHILD });
    for (let k = 0; k < 3; k++) send({ type: "schedule", gestures: big, segments: [], end: 1, id: 10 + k, replace: false });
    expect(scoreSize()).toBe(12000);
    send({ type: "stopSpeech" });
    block();
    expect(scoreSize()).toBe(0);
    expect(posted.filter((m) => m.type === "error")).toEqual([]);
  });
  test("a queued plan starts where the last one ends, so a reply said sentence by sentence isn't cut off; a stop clears the queue", () => {
    type Proc = { port: { onmessage: ((e: { data: unknown }) => void) | null }; process: (i: unknown, o: Float32Array[][]) => boolean };
    const { Ctor, posted } = shared!;
    const p = new Ctor({ processorOptions: { module: wasmModule } }) as Proc;
    const send = (data: unknown) => p.port.onmessage!({ data });
    const block = () => p.process([], [[new Float32Array(128)]]);
    const { x, h } = p as unknown as { x: Record<string, (...a: number[]) => number>; h: number };
    const seg = { ipa: "a", t0: 0, t1: 1 };
    const breath = { t0: 0, t1: 1, rampIn: 0.04, rampOut: 0.05, strength: 1, targets: { breath: 1 }, label: "breath" };
    const t0 = (id: number) => (posted.filter((m) => m.type === "planned") as unknown as { id: number; t0: number }[]).find((m) => m.id === id)!.t0;

    send({ type: "schedule", gestures: [breath], segments: [seg], end: 1.2, id: 101, replace: true, queue: true });
    for (let i = 0; i < 40; i++) block(); // about 0.1 s in
    send({ type: "schedule", gestures: [breath], segments: [seg], end: 0.8, id: 102, replace: true, queue: true });
    send({ type: "schedule", gestures: [breath], segments: [seg], end: 0.5, id: 103, replace: true, queue: true });
    expect(t0(102)).toBeCloseTo(t0(101) + 1.2, 6);
    expect(t0(103)).toBeCloseTo(t0(102) + 0.8, 6);
    x.engine_score_json(h);
    expect(x.chimera_result_len()).toBeGreaterThan(2); // all three still in the score

    // after a stop, the next sentence starts now rather than after what was stopped
    send({ type: "stopSpeech" });
    block();
    const clock = x.engine_clock(h);
    send({ type: "schedule", gestures: [breath], segments: [seg], end: 1, id: 104, replace: true, queue: true });
    expect(t0(104)).toBeCloseTo(clock + 0.03, 6);

    // a new body is a new voice whose clock starts again: what was queued on the old one is gone,
    // and the next plan starts now (not where the old voice's last plan would have ended)
    send({ type: "schedule", gestures: [breath], segments: [seg], end: 5, id: 105, replace: true, queue: true });
    send({ type: "body", body: { female: 1, child: 0 } });
    block();
    const clock2 = x.engine_clock(h);
    send({ type: "schedule", gestures: [breath], segments: [seg], end: 1, id: 106, replace: true, queue: true });
    expect(t0(106)).toBeCloseTo(clock2 + 0.03, 6);
  });
});

describe("MIDI ownership", () => {
  type Listener = ((e: { data: Uint8Array }) => void) | null;
  function fakeMidi() {
    const inputs = new Map<string, { id: string; name: string; state: string; onmidimessage: Listener }>();
    const access = { inputs, onstatechange: null as null | (() => void) };
    let resolve!: (a: typeof access) => void;
    let requests = 0;
    Object.defineProperty(globalThis.navigator, "requestMIDIAccess", {
      configurable: true,
      value: () => {
        requests++;
        return new Promise((r) => (resolve = r));
      },
    });
    const plug = (id: string) => inputs.set(id, { id, name: id, state: "connected", onmidimessage: null });
    const msg = (id: string, ...bytes: number[]) => inputs.get(id)!.onmidimessage?.({ data: Uint8Array.from(bytes) });
    return { access, plug, msg, grant: () => resolve(access), requests: () => requests };
  }

  test("one note per pitch across keyboards and channels; unplugging releases; disconnect cancels a pending request", async () => {
    const midi = await import("../src/ui/midi.ts");
    const f = fakeMidi();
    f.plug("A");
    f.plug("B");
    const log: string[] = [];
    let names: string[] = [];
    const h = { noteOn: (n: number) => log.push(`on ${n}`), noteOff: (n: number) => log.push(`off ${n}`), inputs: (x: string[]) => (names = x) };
    const c = midi.connectMidi(h);
    void midi.connectMidi(h); // a second click while the browser is asking
    expect(f.requests()).toBe(1);
    f.grant();
    await c;
    expect(names).toEqual(["A", "B"]);
    f.msg("A", 0x90, 60, 100); // A holds C4
    f.msg("B", 0x90, 60, 90); // B holds C4 too
    f.msg("A", 0x91, 60, 80); // and A again, on channel 2
    f.msg("A", 0x80, 60, 0);
    f.msg("A", 0x91, 60, 0); // note-on with velocity 0 = note-off
    expect(log).toEqual(["on 60"]); // B still holds it
    f.msg("B", 0x90, 64, 70);
    f.access.inputs.delete("B"); // B unplugged
    f.access.onstatechange!();
    expect(log).toEqual(["on 60", "on 64", "off 60", "off 64"]);
    midi.disconnectMidi();

    // disconnect while the browser is still asking: the late grant must not connect
    const g2 = fakeMidi();
    g2.plug("C");
    let late: string[] | null = null;
    const pending = midi.connectMidi({ ...h, inputs: (x) => (late = x) });
    midi.disconnectMidi();
    g2.grant();
    await pending;
    expect(late).toBeNull();
    expect(g2.access.inputs.get("C")!.onmidimessage).toBeNull();
  });
});
