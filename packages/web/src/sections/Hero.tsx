import { ArrowRight, Lock, Wifi, Zap } from "lucide-react";
import { INSTALL_COMMAND, REPO_URL } from "../site.ts";
import { Command, container } from "../ui.tsx";
import { Demo } from "./Demo.tsx";
import { GitHubIcon } from "./Header.tsx";
import { StatsStrip } from "./Live.tsx";

const facts = [
  { icon: Lock, text: "End-to-end encrypted" },
  { icon: Wifi, text: "Direct over your LAN" },
  { icon: Zap, text: "No account, no setup" },
];

export function Hero() {
  return (
    <div id="top" className="hero-glow border-b border-line">
      <div className={`${container} pt-12 pb-20 sm:pt-16 sm:pb-28`}>
        <div className="mx-auto max-w-3xl text-center">
          <h1 className="text-4xl leading-[1.05] font-extrabold tracking-tight text-balance sm:text-6xl lg:text-7xl">
            Send anything to any device with <span className="text-accent">three words</span>.
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-lg text-pretty text-muted sm:text-xl">
            <strong className="font-semibold text-fg">nguirim</strong> moves files between your
            laptop, server and phone. You get a code like{" "}
            <code className="font-mono text-fg">sapi-jambu-kuda</code>, the other side types it, and
            the data goes straight across, encrypted end to end.
          </p>
          <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <a
              href="#install"
              className="inline-flex h-12 items-center gap-2 rounded-xl bg-fg px-6 font-semibold text-bg transition-transform hover:-translate-y-0.5"
            >
              Install nguirim
              <ArrowRight aria-hidden="true" className="size-4" />
            </a>
            <a
              href="/app/"
              className="inline-flex h-12 items-center gap-2 rounded-xl border border-line bg-card px-6 font-semibold transition-colors hover:bg-soft"
            >
              Use in browser
            </a>
            <a
              href={REPO_URL}
              className="inline-flex h-12 items-center gap-2 rounded-xl border border-line bg-card px-6 font-semibold transition-colors hover:bg-soft"
            >
              <GitHubIcon className="size-5" />
              Source on GitHub
            </a>
          </div>
          <div className="mx-auto mt-5 max-w-xl text-left">
            <Command cmd={INSTALL_COMMAND} label="Copy install command" />
          </div>
          <ul className="mt-4 flex flex-wrap justify-center gap-x-6 gap-y-2 text-sm text-muted">
            {facts.map(({ icon: Icon, text }) => (
              <li key={text} className="inline-flex items-center gap-1.5">
                <Icon aria-hidden="true" className="size-4 text-accent" />
                {text}
              </li>
            ))}
          </ul>
          <StatsStrip />
        </div>
        <div className="mt-10 sm:mt-12">
          <Demo />
        </div>
      </div>
    </div>
  );
}
