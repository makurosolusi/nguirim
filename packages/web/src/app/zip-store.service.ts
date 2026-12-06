// Store-only (no compression) zip writer as a TransformStream: data descriptors, UTF-8 names, no zip64.

/** Most entries a non-zip64 archive can hold. */
export const ZIP_MAX_ENTRIES = 0xffff;
/** Largest archive without zip64 (4 GiB - 1). */
export const ZIP_MAX_BYTES = 0xffffffff;

/** One step of the input: open an entry, feed its bytes, close it. */
export type ZipPart =
  | { kind: "start"; name: string }
  | { kind: "data"; chunk: Uint8Array }
  | { kind: "end" };

/** Archive limit hit; `code` follows the protocol ErrorCode names. */
export class ZipError extends Error {
  override name = "ZipError";
  constructor(
    readonly code: "UNSAFE_ARCHIVE" | "TOO_LARGE",
    message: string,
  ) {
    super(message);
  }
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

/** CRC-32 (IEEE) of `bytes`, continuing from `crc` (the previous return value) for streaming. */
export function crc32(bytes: Uint8Array, crc = 0): number {
  let c = ~crc;
  for (let i = 0; i < bytes.length; i++)
    c = (CRC_TABLE[(c ^ (bytes[i] as number)) & 0xff] as number) ^ (c >>> 8);
  return ~c >>> 0;
}

// Flags: bit 3 = sizes/CRC follow the data, bit 11 = names are UTF-8.
const FLAGS = 0x0808;
const VERSION = 20;
const SIG = { local: 0x04034b50, desc: 0x08074b50, central: 0x02014b50, end: 0x06054b50 };

/** MS-DOS date and time words for `d` (years before 1980 clamp to 1980). */
function dosStamp(d: Date): { time: number; date: number } {
  const year = Math.max(d.getFullYear(), 1980) - 1980;
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: (year << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

interface Entry {
  name: Uint8Array;
  crc: number;
  size: number;
  offset: number;
}

/** A TransformStream turning start/data/end parts into a store-only zip; errors with ZipError at the limits (`maxBytes` is lowered by tests). */
export function zipStore(
  now: Date = new Date(),
  maxBytes: number = ZIP_MAX_BYTES,
): TransformStream<ZipPart, Uint8Array> {
  const stamp = dosStamp(now);
  const done: Entry[] = [];
  const encoder = new TextEncoder();
  let offset = 0;
  let open: Entry | undefined;

  const emit = (c: TransformStreamDefaultController<Uint8Array>, bytes: Uint8Array) => {
    offset += bytes.length;
    if (offset > maxBytes) throw new ZipError("TOO_LARGE", "The archive is over 4 GiB.");
    c.enqueue(bytes);
  };
  const record = (size: number) => {
    const view = new DataView(new ArrayBuffer(size));
    return { view, bytes: new Uint8Array(view.buffer) };
  };

  return new TransformStream<ZipPart, Uint8Array>({
    transform(part, c) {
      if (part.kind === "start") {
        if (open)
          throw new ZipError(
            "UNSAFE_ARCHIVE",
            "A zip entry was started before the last one ended.",
          );
        if (done.length >= ZIP_MAX_ENTRIES) {
          throw new ZipError("UNSAFE_ARCHIVE", `More than ${ZIP_MAX_ENTRIES} entries.`);
        }
        const name = encoder.encode(part.name);
        if (name.length > 0xffff) throw new ZipError("UNSAFE_ARCHIVE", "A file name is too long.");
        open = { name, crc: 0, size: 0, offset };
        const { view, bytes } = record(30 + name.length);
        view.setUint32(0, SIG.local, true);
        view.setUint16(4, VERSION, true);
        view.setUint16(6, FLAGS, true);
        view.setUint16(10, stamp.time, true);
        view.setUint16(12, stamp.date, true);
        view.setUint16(26, name.length, true);
        bytes.set(name, 30);
        emit(c, bytes);
      } else if (part.kind === "data") {
        if (!open) throw new ZipError("UNSAFE_ARCHIVE", "Zip data arrived outside an entry.");
        open.crc = crc32(part.chunk, open.crc);
        open.size += part.chunk.length;
        emit(c, part.chunk);
      } else {
        if (!open) throw new ZipError("UNSAFE_ARCHIVE", "A zip entry ended without starting.");
        const { view, bytes } = record(16);
        view.setUint32(0, SIG.desc, true);
        view.setUint32(4, open.crc, true);
        view.setUint32(8, open.size, true);
        view.setUint32(12, open.size, true);
        emit(c, bytes);
        done.push(open);
        open = undefined;
      }
    },
    flush(c) {
      if (open) throw new ZipError("UNSAFE_ARCHIVE", "The archive ended inside an entry.");
      const start = offset;
      for (const e of done) {
        const { view, bytes } = record(46 + e.name.length);
        view.setUint32(0, SIG.central, true);
        view.setUint16(4, VERSION, true);
        view.setUint16(6, VERSION, true);
        view.setUint16(8, FLAGS, true);
        view.setUint16(12, stamp.time, true);
        view.setUint16(14, stamp.date, true);
        view.setUint32(16, e.crc, true);
        view.setUint32(20, e.size, true);
        view.setUint32(24, e.size, true);
        view.setUint16(28, e.name.length, true);
        view.setUint32(42, e.offset, true);
        bytes.set(e.name, 46);
        emit(c, bytes);
      }
      const { view, bytes } = record(22);
      view.setUint32(0, SIG.end, true);
      view.setUint16(8, done.length, true);
      view.setUint16(10, done.length, true);
      view.setUint32(12, offset - start, true);
      view.setUint32(16, start, true);
      emit(c, bytes);
    },
  });
}
