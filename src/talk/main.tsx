/**
 * CHIMERA Talk's entry: load the engine (wasm) first, as the app does (src/main.tsx), then the page.
 */
import "../ui/styles.css";
import "./talk.css";
import { initChimera } from "../wasm/chimera.ts";

const root = document.getElementById("root")!;

async function boot(): Promise<void> {
  try {
    await initChimera();
    const { mountTalk } = await import("./TalkApp.tsx");
    mountTalk(root);
  } catch (err) {
    root.replaceChildren();
    const box = document.createElement("div");
    box.className = "boot-error";
    const msg = document.createElement("p");
    msg.textContent = `The voice engine could not load: ${err instanceof Error ? err.message : String(err)}`;
    const retry = document.createElement("button");
    retry.className = "primary";
    retry.textContent = "Try again";
    retry.onclick = () => void boot();
    box.append(msg, retry);
    root.append(box);
  }
}

void boot();
