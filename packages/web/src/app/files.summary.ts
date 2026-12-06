// What the file list shows: a kind (for the icon) per file and a one-line total (pure).
import { formatBytes } from "./view.ts";

/** Icon groups of the file list; each has an icon in the row template. */
export type FileKind = "image" | "video" | "audio" | "archive" | "text" | "file";

const ARCHIVE = /\.(zip|tar|gz|tgz|bz2|xz|7z|rar|zst)$/i;
const TEXT = /\.(txt|md|csv|json|ya?ml|toml|xml|html?|css|[jt]sx?|py|go|rs|sh|log|pdf|docx?)$/i;

/** The icon group for a file from its MIME type, falling back on the extension. */
export function fileKind(name: string, type = ""): FileKind {
  const major = type.split("/")[0];
  if (major === "image" || major === "video" || major === "audio") return major;
  if (ARCHIVE.test(name) || /zip|compressed|x-tar/.test(type)) return "archive";
  if (major === "text" || TEXT.test(name)) return "text";
  return "file";
}

/** "1 file · 12 B", "3 files · 4.2 MB". */
export function summarizeFiles(sizes: readonly number[]): string {
  const bytes = sizes.reduce((n, s) => n + s, 0);
  return `${sizes.length} file${sizes.length === 1 ? "" : "s"} · ${formatBytes(bytes)}`;
}

/** "photo.jpg", "photo.jpg and 2 more" — what is being sent, in a few words. */
export function describeFiles(paths: readonly string[]): string {
  const first = paths[0] ?? "";
  const top = first.includes("/") ? `${first.split("/")[0]}/` : first;
  if (paths.length <= 1) return top;
  // A single folder reads as the folder, not as its first file.
  if (top.endsWith("/") && paths.every((p) => p.startsWith(top))) return top;
  return `${top} and ${paths.length - 1} more`;
}
