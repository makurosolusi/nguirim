import { WORDLIST } from "./wordlist.data.ts";

/** Source of uniform random u32 values; injectable so tests can hit rejection boundaries. */
export type RandomU32 = () => number;

const U32_RANGE = 2 ** 32;
const SHAPE_MESSAGE = "Code must be three words like sapi-kuda-kerbau";
const WORD_SET: ReadonlySet<string> = new Set(WORDLIST);

const cryptoU32: RandomU32 = () => crypto.getRandomValues(new Uint32Array(1))[0] as number;

/** Invalid code input; `message` is the one-sentence text shown to the user. */
export class CodeError extends Error {
  constructor(
    message: string,
    readonly kind: "shape" | "unknown-word",
  ) {
    super(message);
    this.name = "CodeError";
  }
}

/** Uniform integer in [0, n) via rejection sampling (no modulo bias). */
function randomIndex(n: number, rng: RandomU32): number {
  const limit = U32_RANGE - (U32_RANGE % n);
  for (;;) {
    const x = rng();
    if (x < limit) return x % n;
  }
}

/** One uniformly random wordlist entry. */
export function pickWord(rng: RandomU32 = cryptoU32): string {
  return WORDLIST[randomIndex(WORDLIST.length, rng)] as string;
}

/** The PAKE password half of a code: "w2-w3". */
export function generateSecretWords(rng: RandomU32 = cryptoU32): string {
  return `${pickWord(rng)}-${pickWord(rng)}`;
}

/** True when a and b differ by at most one insertion, deletion or substitution. */
function withinOneEdit(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1);
  const [long, short] = a.length > b.length ? [a, b] : [b, a];
  return long.slice(i + 1) === short.slice(i);
}

// C0, DEL and C1 controls: user input is echoed in error messages and must not drive the terminal.
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching control characters is the point
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/g;
// Whitespace, '.', '_', '-', Unicode dashes U+2010-U+2015 and minus U+2212 (phone keyboards autocorrect '-').
const CODE_SEPARATORS = /[\s._\-\u2010-\u2015\u2212]+/;

function resolveWord(raw: string): string {
  const word = raw.replace(CONTROL_CHARS, "");
  if (WORD_SET.has(word)) return word;
  const near = WORDLIST.filter((w) => withinOneEdit(w, word));
  if (near.length === 1) return near[0] as string;
  if (near.length === 0) throw new CodeError(`Unknown word '${word}'`, "unknown-word");
  throw new CodeError(
    `Unknown word '${word}' — did you mean ${near.slice(0, -1).join(", ")} or ${near.at(-1)}?`,
    "unknown-word",
  );
}

/**
 * Parse user input like "Sapi kuda.kerbau" into nameplate and normalized password.
 * Words are corrected only when exactly one wordlist entry is within one edit.
 */
export function parseCode(input: string): { nameplate: string; password: string } {
  const words = input.trim().toLowerCase().split(CODE_SEPARATORS).filter(Boolean);
  if (words.length !== 3) throw new CodeError(SHAPE_MESSAGE, "shape");
  const [nameplate, w2, w3] = words.map(resolveWord) as [string, string, string];
  return { nameplate, password: `${w2}-${w3}` };
}
