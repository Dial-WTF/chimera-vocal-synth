# CHIMERA Talk

A voice agent you talk with, whose voice is CHIMERA. One Cloudflare Worker serves the page
(`talk.html`, `src/talk/`) and the agent (`src/index.ts`).

```
microphone ──16 kHz PCM──▶ TalkAgent (Durable Object, Agents SDK withVoice)
                             Workers AI Flux: speech to text, and when you've finished a turn
                             Workers AI LLM: the reply, streamed
page ◀──reply text, token by token── (the SDK's own TTS is a stub: no audio is made here)
page: sentences cut as they complete → CHIMERA plans each → the worklet queues it after the last
```

The agent's speech-to-text decides when you've finished talking. The voice starts on the first
sentence of the reply while the rest is still streaming. Speak over it and it stops.

## Run and deploy

From the repo root:

```bash
bun run build:talk          # the page → dist-talk/
cd agent && bun install
bunx wrangler deploy        # needs a Cloudflare token that can edit Workers
```

`bun run dev:talk` serves the page on 127.0.0.1:5319 and proxies `/agents` to `wrangler dev` on
8787. `wrangler dev` runs Workers AI remotely, so it needs the same token.

## Cost

Workers AI bills every call (it isn't covered by our startup credits): Flux per minute of audio
heard, the LLM per token. The Worker and the Durable Object are covered by the credits. CHIMERA's
voice is made in the visitor's browser and costs nothing here.

Only the Worker's own page can open a call (the WebSocket's `Origin` must match). That stops other
sites from using it, but not someone who scripts the WebSocket directly. A public launch needs a
real gate (Cloudflare Access, or Turnstile before a call starts).

## Settings

- `MODEL` (src/index.ts): the Workers AI model that writes the replies.
- `ALLOWED_ORIGINS`: other pages that may open calls, comma-separated.
