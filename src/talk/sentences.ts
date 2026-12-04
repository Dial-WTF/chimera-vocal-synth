/**
 * Cuts a reply streaming in as text into pieces the voice can say as soon as each is complete:
 * sentences, or a long clause at a comma, so the first words sound before the reply is finished.
 */
const END = /[.!?](?=["')\]]*(\s|$))/;
/** a clause this long is said at its comma rather than waiting for the sentence's end */
const LONG_CLAUSE = 60;

export class SentenceCutter {
  private buf = "";

  /** Add streamed text; returns the pieces it completed. */
  push(text: string): string[] {
    this.buf += text;
    const out: string[] = [];
    for (;;) {
      const end = this.buf.search(END);
      let cut = -1;
      if (end >= 0) {
        cut = end + 1;
        while (cut < this.buf.length && /["')\]]/.test(this.buf[cut])) cut++;
      } else if (this.buf.length > LONG_CLAUSE) {
        const comma = this.buf.lastIndexOf(", ");
        if (comma >= LONG_CLAUSE / 2) cut = comma + 1;
      }
      // the end of what has arrived might not be the end of the sentence ("3." of "3.5"): wait for what follows
      if (cut < 0 || cut >= this.buf.length) break;
      const piece = this.buf.slice(0, cut).trim();
      this.buf = this.buf.slice(cut);
      if (piece) out.push(piece);
    }
    return out;
  }

  /** The reply ended: whatever is left. */
  flush(): string[] {
    const rest = this.buf.trim();
    this.buf = "";
    return rest ? [rest] : [];
  }
}
