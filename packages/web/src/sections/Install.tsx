import { Apple, Download, Monitor, Smartphone, Terminal } from "lucide-react";
import type { ReactNode } from "react";
import { INSTALL_COMMAND, RELEASES_URL } from "../site.ts";
import { buttonVariants } from "../ui/button.tsx";
import { Code, Command, card, Section } from "../ui/layout.tsx";
import { Tabs } from "../ui/tabs.tsx";

function Notes({ children }: { children: ReactNode }) {
  return <ul className="mt-4 space-y-2 text-sm text-muted-foreground">{children}</ul>;
}

function Note({ children }: { children: ReactNode }) {
  return (
    <li className="flex gap-2">
      <span aria-hidden="true" className="mt-2 size-1 shrink-0 rounded-full bg-muted-foreground" />
      <span>{children}</span>
    </li>
  );
}

const verify = (
  <Note>
    The script checks the SHA-256 of the download, and the minisign signature too when{" "}
    <Code>minisign</Code> is installed.
  </Note>
);

const unix = (where: ReactNode, extra: ReactNode) => (
  <>
    <Command cmd={INSTALL_COMMAND} label="Copy install command" />
    <Notes>
      <Note>
        Installs to {where}, no sudo. Set <Code>NGUIRIM_INSTALL_DIR</Code> to change that.
      </Note>
      {verify}
      {extra}
    </Notes>
  </>
);

const tabs = [
  {
    key: "macos",
    label: (
      <>
        <Apple aria-hidden="true" className="size-4" /> macOS
      </>
    ),
    content: unix(<Code>~/.local/bin</Code>, <Note>Apple Silicon and Intel.</Note>),
  },
  {
    key: "linux",
    label: (
      <>
        <Terminal aria-hidden="true" className="size-4" /> Linux
      </>
    ),
    content: unix(
      <Code>~/.local/bin</Code>,
      <Note>
        x64 and arm64. For <Code>-c</Code> (clipboard) install <Code>wl-clipboard</Code>,{" "}
        <Code>xclip</Code> or <Code>xsel</Code>.
      </Note>,
    ),
  },
  {
    key: "android",
    label: (
      <>
        <Smartphone aria-hidden="true" className="size-4" /> Android (Termux)
      </>
    ),
    content: unix(
      <Code>$PREFIX/bin</Code>,
      <Note>
        Runs natively in Termux. For the clipboard, run <Code>pkg install termux-api</Code> and
        install the Termux:API app.
      </Note>,
    ),
  },
  {
    key: "windows",
    label: (
      <>
        <Monitor aria-hidden="true" className="size-4" /> Windows
      </>
    ),
    content: (
      <div className={`${card} p-5`}>
        <ol className="list-decimal space-y-2 pl-5 text-sm text-muted-foreground marker:text-muted-foreground">
          <li>
            Download <Code>nguirim-windows-x64.exe</Code> (or <Code>-arm64.exe</Code>) from the
            latest release.
          </li>
          <li>
            Rename it to <Code>nguirim.exe</Code> and put it in a folder on your <Code>PATH</Code>.
          </li>
          <li>
            Later, <Code>nguirim update</Code> keeps it current (signed, never downgrades).
          </li>
        </ol>
        <a href={RELEASES_URL} className={`${buttonVariants()} mt-5`}>
          <Download aria-hidden="true" className="size-4" />
          Latest release
        </a>
      </div>
    ),
  },
];

const platforms = [
  ["macOS", "arm64 · x64"],
  ["Linux", "x64 · arm64"],
  ["Android", "arm64 · x64"],
  ["Windows", "x64 · arm64"],
];

export function Install() {
  return (
    <Section
      id="install"
      eyebrow="Install"
      title="One line. No sudo, no runtime."
      lead="A single native binary. We picked your platform; switch tabs if we guessed wrong."
      split
    >
      <Tabs id="os" label="Operating system" tabs={tabs} detectOs />
      <dl className="mt-8 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {platforms.map(([os, arch]) => (
          <div key={os} className="rounded-lg border px-4 py-3">
            <dt className="text-sm font-semibold">{os}</dt>
            <dd className="mt-0.5 font-mono text-xs text-muted-foreground">{arch}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-6 text-sm text-muted-foreground">
        Already installed? <Code>nguirim update</Code> fetches the newest signed release.
      </p>
    </Section>
  );
}
