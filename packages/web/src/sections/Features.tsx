import {
  Clipboard,
  FolderOpen,
  type LucideIcon,
  MonitorSmartphone,
  RefreshCw,
  Server,
  SpellCheck,
  TerminalSquare,
  Type,
} from "lucide-react";
import { EXAMPLE_RELAY } from "../site.ts";
import { card, Section } from "../ui/layout.tsx";

const features: { icon: LucideIcon; title: string; body: string; cmd: string }[] = [
  {
    icon: FolderOpen,
    title: "Files and folders",
    body: "Several at once, up to 2 GiB. Existing names are kept: report.pdf becomes report (1).pdf.",
    cmd: "nguirim send photos/ notes.txt",
  },
  {
    icon: Type,
    title: "Text",
    body: "Send a note, a URL or a token without a file. It prints on the other side.",
    cmd: 'nguirim send -t "meeting at 3"',
  },
  {
    icon: Clipboard,
    title: "Clipboard",
    body: "Send what you copied, receive straight into the clipboard. Works on macOS, Linux, Windows, Termux.",
    cmd: "nguirim send -c",
  },
  {
    icon: TerminalSquare,
    title: "Pipes",
    body: "Pipe output in on one machine, redirect it out on the other. Unix-friendly both ways.",
    cmd: "git diff | nguirim send",
  },
  {
    icon: SpellCheck,
    title: "Forgiving codes",
    body: "Indonesian animal names. Any case, spaces instead of dashes, one typo per word fixed.",
    cmd: "nguirim SAPI kuda kerbaw",
  },
  {
    icon: Server,
    title: "Self-host the relay",
    body: "One binary, memory only, every setting optional. Point the CLI at it once.",
    cmd: `nguirim config -s ${EXAMPLE_RELAY}`,
  },
  {
    icon: MonitorSmartphone,
    title: "Every platform",
    body: "Native binaries for macOS, Linux, Windows and Android (Termux), x64 and arm64.",
    cmd: "nguirim --version",
  },
  {
    icon: RefreshCw,
    title: "Signed updates",
    body: "Self-updates from GitHub Releases, verifies the minisign signature, never downgrades.",
    cmd: "nguirim update",
  },
];

export function Features() {
  return (
    <Section
      id="features"
      eyebrow="Features"
      title="Small tool, sharp edges filed off."
      lead="Everything you would reach for scp, a chat app or a USB stick to do, in one command."
    >
      <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {features.map((f) => (
          <li
            key={f.title}
            className={`${card} group flex flex-col p-5 transition-colors hover:bg-accent/50`}
          >
            <f.icon aria-hidden="true" className="size-5 text-muted-foreground" />
            <h3 className="mt-4 font-semibold">{f.title}</h3>
            <p className="mt-1.5 flex-1 text-sm text-muted-foreground">{f.body}</p>
            <code className="mt-4 block overflow-x-auto rounded-lg bg-muted px-3 py-2 font-mono text-xs whitespace-nowrap">
              {f.cmd}
            </code>
          </li>
        ))}
      </ul>
    </Section>
  );
}
