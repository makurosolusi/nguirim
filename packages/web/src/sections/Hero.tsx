import { ArrowRight, Lock, MonitorSmartphone, Wifi, Zap } from "lucide-react";
import { EXAMPLE_CODE, INSTALL_COMMAND } from "../site.ts";
import { Badge } from "../ui/badge.tsx";
import { buttonVariants } from "../ui/button.tsx";
import { Command, container } from "../ui/layout.tsx";
import { Demo } from "./Demo.tsx";
import { StatsStrip } from "./Live.tsx";

const facts = [
  { icon: Lock, text: "End-to-end encrypted" },
  { icon: Wifi, text: "Direct over your LAN" },
  { icon: Zap, text: "No account, no setup" },
];

export function Hero() {
  return (
    <div id="top" className="border-b">
      <div className={`${container} pt-14 pb-16 sm:pt-20 sm:pb-24`}>
        <div className="mx-auto flex max-w-3xl flex-col items-center text-center">
          <a href="/app/" className="rounded-md">
            <Badge variant="secondary" className="h-7 gap-1.5 px-3 text-sm font-normal">
              <MonitorSmartphone aria-hidden="true" />
              New: send and receive right in the browser
              <ArrowRight aria-hidden="true" />
            </Badge>
          </a>
          <h1 className="mt-6 text-4xl leading-tight font-semibold tracking-tight text-balance sm:text-5xl lg:text-6xl">
            Send anything to any device with <span>three words</span>.
          </h1>
          <p className="mt-5 max-w-2xl text-base text-pretty text-muted-foreground sm:text-lg">
            <strong className="font-medium text-foreground">nguirim</strong> moves files between
            your laptop, server and phone. You get a code like{" "}
            <code className="font-mono text-foreground">{EXAMPLE_CODE}</code>, the other side types
            it, and the data goes straight across, encrypted end to end.
          </p>
          <div className="mt-8 flex w-full flex-col items-stretch justify-center gap-3 sm:w-auto sm:flex-row">
            <a href="/app/" className={buttonVariants("default", "lg")}>
              Open web app
              <ArrowRight aria-hidden="true" />
            </a>
            <a href="#install" className={buttonVariants("outline", "lg")}>
              Install the CLI
            </a>
          </div>
          <div className="mt-6 w-full max-w-xl text-left">
            <Command cmd={INSTALL_COMMAND} label="Copy install command" />
          </div>
          <ul className="mt-5 flex flex-wrap justify-center gap-x-6 gap-y-2 text-sm text-muted-foreground">
            {facts.map(({ icon: Icon, text }) => (
              <li key={text} className="inline-flex items-center gap-1.5">
                <Icon aria-hidden="true" className="size-4" />
                {text}
              </li>
            ))}
          </ul>
          <StatsStrip />
        </div>
        <div className="mt-12 sm:mt-16">
          <Demo />
        </div>
      </div>
    </div>
  );
}
