/** Re-chunks a byte stream into fixed-size pieces (WS frames, HTTP chunks). */
export class ChunkReader {
  private it: AsyncIterator<Uint8Array>;
  private rest: Uint8Array = new Uint8Array(0);
  private ended = false;

  constructor(source: ReadableStream<Uint8Array>) {
    this.it = source[Symbol.asyncIterator]();
  }

  /** Next piece of exactly `size` bytes (shorter only at the end); null when the stream is done. */
  async next(size: number): Promise<Uint8Array | null> {
    const out = new Uint8Array(size);
    let fill = 0;
    while (fill < size) {
      if (this.rest.length === 0) {
        if (this.ended) break;
        const { done, value } = await this.it.next();
        if (done) {
          this.ended = true;
          break;
        }
        this.rest = value;
      }
      const take = Math.min(size - fill, this.rest.length);
      out.set(this.rest.subarray(0, take), fill);
      this.rest = this.rest.subarray(take);
      fill += take;
    }
    if (fill === 0) return null;
    return fill === size ? out : out.slice(0, fill);
  }
}
