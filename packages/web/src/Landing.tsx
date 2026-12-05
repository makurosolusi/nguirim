import { Check, Clock, Copy, Lock, Radio, ShieldCheck, Wifi } from "lucide-react";
import type { ReactNode } from "react";
import { INSTALL_COMMAND, RELEASES_URL, REPO_URL } from "./site.ts";

const card = "rounded-xl border border-zinc-200 p-5 dark:border-zinc-800";
const muted = "text-zinc-600 dark:text-zinc-400";
const h2 = "mb-6 text-2xl font-bold tracking-tight";

function Code({ children }: { children: ReactNode }) {
  return (
    <code className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-sm dark:bg-zinc-800">
      {children}
    </code>
  );
}

function Terminal({ lines }: { lines: string[] }) {
  return (
    <pre className="overflow-x-auto rounded-xl bg-zinc-900 p-5 font-mono text-sm leading-7 text-zinc-100">
      {lines.join("\n")}
    </pre>
  );
}

function Hero() {
  return (
    <header className="py-16 text-center">
      <h1 className="text-5xl font-extrabold tracking-tight sm:text-6xl">nguirim</h1>
      <p className={`mx-auto mt-4 max-w-xl text-lg ${muted}`}>
        Send files, folders or text to another computer with a short code. No accounts, no
        confirmations, no flags on the receiving side.
      </p>
      <div className="mx-auto mt-10 max-w-xl text-left">
        <Terminal
          lines={[
            "$ nguirim send report.pdf",
            "code: sapi-jambu-kuda",
            "",
            "# on the other machine",
            "$ nguirim sapi-jambu-kuda",
          ]}
        />
      </div>
    </header>
  );
}

function Install() {
  return (
    <section aria-labelledby="install" className="py-10">
      <h2 id="install" className={h2}>
        Install
      </h2>
      <div className="flex items-center gap-2 rounded-xl bg-zinc-900 p-3 text-zinc-100">
        <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap px-2 font-mono text-sm">
          {INSTALL_COMMAND}
        </code>
        <button
          type="button"
          data-copy={INSTALL_COMMAND}
          aria-label="Copy install command"
          className="shrink-0 cursor-pointer rounded-lg p-2 hover:bg-zinc-700"
        >
          <Copy aria-hidden="true" className="size-4" />
          <Check aria-hidden="true" className="hidden size-4" />
        </button>
      </div>
      <ul className={`mt-4 list-disc space-y-1 pl-5 ${muted}`}>
        <li>macOS and Linux: run the command above. It installs to ~/.local/bin, no sudo.</li>
        <li>Android: runs natively in Termux, same command.</li>
        <li>
          Windows: download the binary from{" "}
          <a className="underline" href={RELEASES_URL}>
            Releases
          </a>
          , then run <Code>nguirim update</Code> to stay current.
        </li>
      </ul>
    </section>
  );
}

const ways = [
  { title: "Files and folders", cmd: "nguirim send a.pdf photos/" },
  { title: "Text", cmd: 'nguirim send -t "hello"' },
  { title: "Clipboard", cmd: "nguirim send -c" },
  { title: "Stdin", cmd: "cat log.txt | nguirim send" },
];

function HowItWorks() {
  return (
    <section aria-labelledby="how" className="py-10">
      <h2 id="how" className={h2}>
        How it works
      </h2>
      <div className="grid gap-4 sm:grid-cols-2">
        {ways.map((w) => (
          <div key={w.title} className={card}>
            <h3 className="font-semibold">{w.title}</h3>
            <p className="mt-2">
              <Code>{w.cmd}</Code>
            </p>
          </div>
        ))}
      </div>
      <div className={`mt-4 flex gap-3 ${card}`}>
        <Wifi aria-hidden="true" className="mt-1 size-5 shrink-0" />
        <p className={muted}>
          Both machines on the same network? The transfer goes directly between them. Otherwise it
          is relayed through the server, which only ever carries ciphertext.
        </p>
      </div>
    </section>
  );
}

const guarantees = [
  {
    icon: Lock,
    text: "End-to-end encrypted with a PAKE (CPace). The server never sees your data or keys.",
  },
  {
    icon: ShieldCheck,
    text: "One wrong guess cancels the transfer, so the short code cannot be brute-forced.",
  },
  { icon: Clock, text: "Codes expire after 10 minutes." },
  { icon: Radio, text: "Open source, so you can read exactly what runs." },
];

function Security() {
  return (
    <section aria-labelledby="security" className="py-10">
      <h2 id="security" className={h2}>
        Security
      </h2>
      <ul className="grid gap-4 sm:grid-cols-2">
        {guarantees.map(({ icon: Icon, text }) => (
          <li key={text} className={`flex gap-3 ${card}`}>
            <Icon aria-hidden="true" className="mt-1 size-5 shrink-0" />
            <span>{text}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The whole landing page; rendered once at build time, never hydrated. */
export function Landing() {
  return (
    <div className="mx-auto max-w-3xl px-5">
      <Hero />
      <main>
        <Install />
        <HowItWorks />
        <Security />
      </main>
      <footer className={`border-t border-zinc-200 py-8 text-sm dark:border-zinc-800 ${muted}`}>
        <a className="underline" href={REPO_URL}>
          GitHub
        </a>
      </footer>
    </div>
  );
}
