// Picking what to send: drop zone, file input, folder input; every route ends as {file, path}[].

/** A chosen file and its path inside the transfer (the bare name, or `folder/sub/name`). */
export interface PickedFile {
  file: File;
  path: string;
}

interface FsEntry {
  isFile: boolean;
  isDirectory: boolean;
  fullPath: string;
}
interface FsFileEntry extends FsEntry {
  file(ok: (f: File) => void, fail: (e: unknown) => void): void;
}
interface FsDirEntry extends FsEntry {
  createReader(): { readEntries(ok: (e: FsEntry[]) => void, fail: (e: unknown) => void): void };
}
/** The slice of DataTransferItem the drop walk uses. */
export interface DropItem {
  kind: string;
  webkitGetAsEntry?(): FsEntry | null;
  getAsFile(): File | null;
}

const stripSlash = (p: string) => p.replace(/^\/+/, "");

/** Files from an `<input type=file>`; a folder input keeps its relative paths. */
export function filesFromInput(files: ArrayLike<File>): PickedFile[] {
  return Array.from(files, (file) => ({ file, path: file.webkitRelativePath || file.name }));
}

async function walk(entry: FsEntry, out: PickedFile[]): Promise<void> {
  if (entry.isFile) {
    const file = await new Promise<File>((ok, fail) => (entry as FsFileEntry).file(ok, fail));
    out.push({ file, path: stripSlash(entry.fullPath) });
  } else if (entry.isDirectory) {
    const reader = (entry as FsDirEntry).createReader();
    // readEntries returns at most ~100 entries per call; an empty batch ends the directory.
    for (;;) {
      const batch = await new Promise<FsEntry[]>((ok, fail) => reader.readEntries(ok, fail));
      if (batch.length === 0) break;
      for (const child of batch) await walk(child, out);
    }
  }
}

/** Files and folders from a drop; entries are grabbed before the first await (the list dies after). */
export async function filesFromDrop(items: ArrayLike<DropItem>): Promise<PickedFile[]> {
  const all = Array.from(items).filter((i) => i.kind === "file");
  const entries = all.map((i) => i.webkitGetAsEntry?.() ?? null);
  const out: PickedFile[] = [];
  for (const [n, item] of all.entries()) {
    const entry = entries[n];
    if (entry) await walk(entry, out);
    else {
      const file = item.getAsFile();
      if (file) out.push({ file, path: file.name });
    }
  }
  return out;
}

/** Wire a drop zone and the two inputs to `onPick`; `data-over` marks the zone while dragging. */
export function bindPicker(opts: {
  zone: HTMLElement;
  files: HTMLInputElement;
  folder: HTMLInputElement;
  onPick(picked: PickedFile[]): void;
  /** A dropped folder could not be read. */
  onError(error: unknown): void;
}): void {
  const { zone, onPick } = opts;
  for (const input of [opts.files, opts.folder]) {
    input.addEventListener("change", () => {
      onPick(filesFromInput(input.files ?? []));
      input.value = ""; // picking the same thing again must fire change again
    });
  }
  zone.addEventListener("dragover", (e) => {
    e.preventDefault();
    zone.dataset.over = "";
  });
  // Moving between children fires dragleave too; only leaving the zone itself clears the mark.
  zone.addEventListener("dragleave", (e) => {
    if (!zone.contains(e.relatedTarget as Node | null)) delete zone.dataset.over;
  });
  zone.addEventListener("drop", (e) => {
    e.preventDefault();
    delete zone.dataset.over;
    const items = e.dataTransfer?.items;
    if (items) void filesFromDrop(items).then(onPick, opts.onError);
  });
}
