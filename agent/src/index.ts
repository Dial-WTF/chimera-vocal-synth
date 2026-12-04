/**
 * CHIMERA Talk: a voice agent whose voice is CHIMERA.
 *
 * The Agents SDK's voice pipeline hears the caller (Workers AI Flux, which also decides when they
 * have finished a turn) and streams the LLM's reply to the page as text (`transcript_delta`). The
 * page says it with the physical voice, sentence by sentence. So the pipeline's own text-to-speech
 * is a stub that makes no audio: the words go out as text, and no audio comes back from here.
 */
import { Agent, routeAgentRequest } from "agents";
import { withVoice, WorkersAIFluxSTT, type TTSProvider, type VoiceTurnContext } from "agents/voice";
import type { Connection } from "agents";
import { isEcho } from "./echo.ts";

/** writes the replies: quick to its first words, which is what a conversation waits on */
const MODEL = "@cf/meta/llama-4-scout-17b-16e-instruct";

const SYSTEM = [
  "You are the voice of CHIMERA, a synthesizer that speaks by simulating lungs, vocal folds, a throat and a mouth.",
  "Everything you write is spoken aloud by that simulated voice, so write only words a person would say.",
  "Answer in one to three short sentences of plain English.",
  "Never use markdown, lists, emoji, symbols, URLs or code. Write numbers, units and abbreviations out as words.",
].join(" ");

/** The page speaks the reply itself: no audio is made here. */
class PageSpeaks implements TTSProvider {
  async synthesize(): Promise<ArrayBuffer | null> {
    return null;
  }
}

export class TalkAgent extends withVoice(Agent, { historyLimit: 12 })<Env> {
  transcriber = new WorkersAIFluxSTT(this.env.AI);
  tts = new PageSpeaks();

  /** The voice heard through the caller's microphone is not a turn (the page tries to cancel it first). */
  afterTranscribe(transcript: string, _connection: Connection): string | null {
    const last = this.getConversationHistory(2).findLast((m) => m.role === "assistant");
    return last && isEcho(transcript, last.content) ? null : transcript;
  }

  async onTurn(transcript: string, context: VoiceTurnContext) {
    // the raw Workers AI stream, read by the SDK's own parser: the AI SDK's Workers AI adapter
    // (workers-ai-provider 4.0.1) said every token twice with this model, whose chunks carry the
    // text both as `response` and as `choices[0].delta`
    return this.env.AI.run(MODEL, {
      messages: [{ role: "system", content: SYSTEM }, ...context.messages, { role: "user", content: transcript }],
      max_tokens: 200,
      stream: true,
    });
  }
}

/** Only the Worker's own page (or one listed in ALLOWED_ORIGINS) may open a call: each one spends Workers AI. */
function allowed(request: Request, env: Env): boolean {
  const origin = request.headers.get("Origin");
  if (!origin) return false;
  if (origin === new URL(request.url).origin) return true;
  return env.ALLOWED_ORIGINS.split(",").map((o) => o.trim()).filter(Boolean).includes(origin);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/agents/")) {
      if (!allowed(request, env)) return new Response("Forbidden", { status: 403 });
      return (await routeAgentRequest(request, env)) ?? new Response("Not found", { status: 404 });
    }
    // the page lives at /talk (talk.html); everything else not found among the assets goes there
    return env.ASSETS.fetch(new Request(new URL("/talk", url), request));
  },
} satisfies ExportedHandler<Env>;
