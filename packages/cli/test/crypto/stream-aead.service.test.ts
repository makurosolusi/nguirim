import { describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { MAX_TRANSFER_BYTES, RECORD_SIZE as R } from "@nguirim/shared";
import { IntegrityError } from "../../src/crypto/integrity.error.ts";
import {
  createOpenStream,
  createSealStream,
  wireBytes,
} from "../../src/crypto/stream-aead.service.ts";

const isk = new Uint8Array(randomBytes(64));
const ODD_SIZES = [1, 7, 4093, R + 3, 13, 2 * R - 1]; // test-only chunking pattern

/** Split bytes into chunks cycling through ODD_SIZES. */
function chop(b: Uint8Array): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (let off = 0, k = 0; off < b.length; k++) {
    const n = ODD_SIZES[k % ODD_SIZES.length] ?? 1;
    out.push(b.subarray(off, off + n));
    off += n;
  }
  return out;
}

function run(ts: TransformStream<Uint8Array, Uint8Array>, input: Uint8Array): Promise<Uint8Array> {
  const src = new ReadableStream<Uint8Array>({
    start(c) {
      for (const x of chop(input)) c.enqueue(x);
      c.close();
    },
  });
  return new Response(src.pipeThrough(ts)).bytes();
}

const seal = (plain: Uint8Array) => run(createSealStream(isk, BigInt(plain.length)), plain);
const open = (wire: Uint8Array, expected: number, key = isk) =>
  run(createOpenStream(key, BigInt(expected)), wire);

async function expectIntegrity(p: Promise<unknown>, msg: RegExp): Promise<void> {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(IntegrityError);
  expect((err as IntegrityError).code).toBe("INTEGRITY");
  expect((err as Error).message).toMatch(msg);
}

describe("STREAM round-trip", () => {
  for (const size of [0, 1, R - 1, R, R + 1, 3 * R + 5]) {
    test(`size ${size}`, async () => {
      const plain = new Uint8Array(randomBytes(size));
      const wire = await seal(plain);
      expect(BigInt(wire.length)).toBe(wireBytes(BigInt(size)));
      expect(await open(wire, size)).toEqual(plain);
    });
  }

  test("wireBytes formula", () => {
    expect(wireBytes(0n)).toBe(52n + 16n);
    expect(wireBytes(BigInt(R))).toBe(52n + BigInt(R) + 16n);
    expect(wireBytes(BigInt(R + 1))).toBe(52n + BigInt(R + 1) + 32n);
  });

  test("header layout", async () => {
    const wire = await seal(new Uint8Array(5));
    const v = new DataView(wire.buffer, wire.byteOffset);
    expect(new TextDecoder().decode(wire.subarray(0, 4))).toBe("NGRM");
    expect([wire[4], wire[5], wire[6], wire[7]]).toEqual([1, 0, 0, 0]);
    expect(v.getUint32(8)).toBe(65536);
    expect(v.getBigUint64(12)).toBe(5n);
  });

  test("fresh salt per stream", async () => {
    const plain = new Uint8Array(100);
    expect(await seal(plain)).not.toEqual(await seal(plain));
  });
});

describe("STREAM tampering", () => {
  const size = 3 * R + 5;
  const plain = new Uint8Array(randomBytes(size));
  const frame = R + 16;
  const wireP = seal(plain);
  const mutate = async (f: (w: Uint8Array) => Uint8Array) => f(Uint8Array.from(await wireP));

  test("drop final record", async () => {
    const w = await mutate((w) => w.subarray(0, w.length - 21));
    await expectIntegrity(open(w, size), /ended early at record 3/);
  });

  test("swap two records", async () => {
    const w = await mutate((w) => {
      const a = w.slice(52, 52 + frame);
      w.copyWithin(52, 52 + frame, 52 + 2 * frame);
      w.set(a, 52 + frame);
      return w;
    });
    await expectIntegrity(open(w, size), /record 0\/4: authentication failed/);
  });

  test("bit flip in a record, in the salt, and in the last tag", async () => {
    for (const pos of [52 + frame + 10, 40, -1]) {
      const w = await mutate((w) => {
        const i = pos < 0 ? w.length + pos : pos;
        w[i] = (w[i] ?? 0) ^ 0x80;
        return w;
      });
      await expectIntegrity(open(w, size), /authentication failed/);
    }
  });

  test("truncated header", async () => {
    const w = await mutate((w) => w.subarray(0, 30));
    await expectIntegrity(open(w, size), /ended early in header/);
  });

  test("trailing bytes", async () => {
    const w = await mutate((w) => Uint8Array.from([...w, 0]));
    await expectIntegrity(open(w, size), /trailing bytes/);
  });

  test("total mismatch (expected differs, or header edited)", async () => {
    await expectIntegrity(open(await wireP, size - 1), /totalPlain/);
    const w = await mutate((w) => {
      new DataView(w.buffer).setBigUint64(12, BigInt(size - 1));
      return w;
    });
    await expectIntegrity(open(w, size - 1), /authentication failed/);
  });

  test("bad magic, version, reserved, recordSize", async () => {
    const cases: [number, number, RegExp][] = [
      [0, 0x41, /bad magic/],
      [4, 2, /unsupported version/],
      [6, 1, /reserved/],
      [10, 0x02, /recordSize/],
    ];
    for (const [i, val, msg] of cases) {
      const w = await mutate((w) => {
        w[i] = val;
        return w;
      });
      await expectIntegrity(open(w, size), msg);
    }
  });

  test("wrong ISK", async () => {
    await expectIntegrity(open(await wireP, size, new Uint8Array(64)), /authentication failed/);
  });

  test("empty payload: dropping its only record is caught", async () => {
    const w = (await seal(new Uint8Array(0))).subarray(0, 52);
    await expectIntegrity(open(w, 0), /ended early at record 0/);
  });
});

test("open rejects expectedPlain outside 0..MAX_TRANSFER_BYTES", () => {
  for (const bad of [-1n, BigInt(MAX_TRANSFER_BYTES) + 1n, 2n ** 64n]) {
    expect(() => createOpenStream(isk, bad)).toThrow(IntegrityError);
  }
  expect(() => createOpenStream(isk, BigInt(MAX_TRANSFER_BYTES))).not.toThrow();
});

describe("seal input length", () => {
  test("too few or too many bytes errors", async () => {
    const short = run(createSealStream(isk, 10n), new Uint8Array(9));
    await expect(short).rejects.toThrow(/ended at 9 bytes, expected 10/);
    const long = run(createSealStream(isk, 10n), new Uint8Array(11));
    await expect(long).rejects.toThrow(/exceeds totalPlain/);
  });
});

test("throughput sanity: seal+open 64 MiB", async () => {
  const MiB = 1 << 20;
  const total = 64 * MiB;
  const block = new Uint8Array(randomBytes(MiB));
  let sent = 0;
  const src = new ReadableStream<Uint8Array>({
    pull(c) {
      if (sent === total) return c.close();
      c.enqueue(block);
      sent += MiB;
    },
  });
  const t0 = performance.now();
  let got = 0;
  const out = src
    .pipeThrough(createSealStream(isk, BigInt(total)))
    .pipeThrough(createOpenStream(isk, BigInt(total)));
  for await (const chunk of out) got += chunk.length;
  const s = (performance.now() - t0) / 1000;
  expect(got).toBe(total);
  console.log(`STREAM seal+open 64 MiB: ${(64 / s).toFixed(0)} MiB/s (${s.toFixed(2)} s)`);
}, 10_000);
