// Live hint under the receive code input: word count, autocorrect preview or the parser's error (pure).
import { CodeError, parseCode } from "@nguirim/shared";

/** How the hint is shown: muted guidance, success, a correction note or an error. */
export type HintTone = "muted" | "ok" | "info" | "error";

/** One hint line. */
export interface CodeHint {
  tone: HintTone;
  text: string;
}

/** Shown on an empty input. */
export const HINT_EMPTY = "Three words from the sender, like sapi-kuda-kerbau.";
// Same separators the shared parser accepts (whitespace, . _ - and Unicode dashes).
const SEPARATORS = /[\s._\-‐-―−]+/;

/** The hint for what is typed so far; errors only once three words are there. */
export function codeHint(input: string): CodeHint {
  const words = input.trim().toLowerCase().split(SEPARATORS).filter(Boolean);
  if (words.length === 0) return { tone: "muted", text: HINT_EMPTY };
  if (words.length < 3) return { tone: "muted", text: `${words.length} of 3 words…` };
  try {
    const { nameplate, password } = parseCode(input);
    const code = `${nameplate}-${password}`;
    return code === words.join("-")
      ? { tone: "ok", text: "Looks good. Press Receive." }
      : { tone: "info", text: `Did you mean ${code}? It will be corrected.` };
  } catch (err) {
    if (!(err instanceof CodeError)) throw err;
    return { tone: "error", text: `${err.message}.`.replace(/\?\.$/, "?") };
  }
}
