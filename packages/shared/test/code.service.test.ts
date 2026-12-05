import { describe, expect, test } from "bun:test";
import {
  CodeError,
  generateSecretWords,
  parseCode,
  pickWord,
  type RandomU32,
  WORDLIST,
} from "../src/index.ts";

const U32_RANGE = 2 ** 32;

function seq(...values: number[]): RandomU32 {
  let i = 0;
  return () => {
    const v = values[i++];
    if (v === undefined) throw new Error("fake RNG exhausted");
    return v;
  };
}

function parseError(input: string): CodeError {
  try {
    parseCode(input);
  } catch (e) {
    if (e instanceof CodeError) return e;
    throw e;
  }
  throw new Error(`expected parseCode(${JSON.stringify(input)}) to throw`);
}

describe("generation", () => {
  test("pickWord maps rng output to wordlist index", () => {
    expect(pickWord(seq(0))).toBe(WORDLIST[0] as string);
    expect(pickWord(seq(5))).toBe(WORDLIST[5] as string);
  });

  test("pickWord rejects values in the biased tail and retries", () => {
    const n = WORDLIST.length;
    const limit = U32_RANGE - (U32_RANGE % n);
    // limit-1 is the last accepted value; limit and above are rejected.
    expect(pickWord(seq(limit - 1))).toBe(WORDLIST[(limit - 1) % n] as string);
    expect(pickWord(seq(limit, U32_RANGE - 1, 7))).toBe(WORDLIST[7] as string);
  });

  test("generateSecretWords returns two wordlist words joined by '-'", () => {
    const [a, b, ...rest] = generateSecretWords().split("-");
    expect(rest).toEqual([]);
    expect(WORDLIST).toContain(a as string);
    expect(WORDLIST).toContain(b as string);
  });

  test("default CSPRNG covers many distinct words", () => {
    const seen = new Set(Array.from({ length: 2000 }, () => pickWord()));
    expect(seen.size).toBeGreaterThan(WORDLIST.length * 0.9);
  });
});

describe("parseCode", () => {
  const expected = { nameplate: "sapi", password: "jambu-kuda" };

  test("accepts the canonical form", () => {
    expect(parseCode("sapi-jambu-kuda")).toEqual(expected);
  });

  test("is case-insensitive and trims whitespace", () => {
    expect(parseCode("  SAPI-Jambu-KUDA \n")).toEqual(expected);
  });

  test("accepts dash, space and dot separators, mixed", () => {
    expect(parseCode("sapi jambu kuda")).toEqual(expected);
    expect(parseCode("sapi.jambu.kuda")).toEqual(expected);
    expect(parseCode("sapi  jambu.-kuda")).toEqual(expected);
  });

  test("accepts underscore and Unicode dashes as separators", () => {
    expect(parseCode("sapi_jambu_kuda")).toEqual(expected);
    expect(parseCode("sapi\u2010jambu\u2011kuda")).toEqual(expected);
    expect(parseCode("sapi\u2013jambu\u2014kuda")).toEqual(expected);
    expect(parseCode("sapi\u2212jambu\u2015kuda")).toEqual(expected);
  });

  test("strips control characters from echoed words", () => {
    const err = parseError("sapi-qq\u001b[31mqq-kuda");
    expect(err.message).toBe("Unknown word 'qq[31mqq'");
    expect(err.message).not.toMatch(/[\u0000-\u001f\u007f-\u009f]/);
  });

  test("autocorrects a single typo when exactly one word matches", () => {
    expect(parseCode("sapx-jambu-kuda")).toEqual(expected); // substitution
    expect(parseCode("sap-jambu-kuda")).toEqual(expected); // deletion
    expect(parseCode("sapi-jambuu-kuda")).toEqual(expected); // insertion
    expect(parseCode("sapi-jmbu-kuda")).toEqual(expected); // deletion mid-word
  });

  test("ambiguous typo throws 'did you mean A or B?'", () => {
    const err = parseError("bapi-jambu-kuda"); // one edit from both sapi and babi
    expect(err.kind).toBe("unknown-word");
    expect(err.message).toMatch(
      /^Unknown word 'bapi' — did you mean (sapi or babi|babi or sapi)\?$/,
    );
  });

  test("typo too far from every word throws a plain unknown-word error", () => {
    const err = parseError("sapi-qqqqqq-kuda");
    expect(err.message).toBe("Unknown word 'qqqqqq'");
  });

  test.each(["", "sapi", "sapi-jambu", "sapi-jambu-kuda-apel", "---", "   "])(
    "wrong word count %p throws the shape error",
    (input) => {
      const err = parseError(input);
      expect(err.kind).toBe("shape");
      expect(err.message).toBe("Code must be three words like sapi-jambu-kuda");
    },
  );

  test("every wordlist word parses to itself", () => {
    for (const w of WORDLIST) {
      expect(parseCode(`${w}-${w}-${w}`)).toEqual({ nameplate: w, password: `${w}-${w}` });
    }
  });
});
