// Hero centrepiece: two terminals and a transfer lane. The markup is the finished state, so it
// reads fine without JS or with reduced motion; scripts/demo.ts replays it as an animation.
import { FileImage, Laptop, Lock, RotateCcw, Smartphone, Wifi } from "lucide-react";
import type { ReactNode } from "react";
import { EXAMPLE_CODE } from "../site.ts";
import { buttonVariants } from "../ui/button.tsx";

function Window(props: { title: string; icon: ReactNode; children: ReactNode }) {
  return (
    <figure className="overflow-hidden rounded-xl border bg-card text-card-foreground shadow-sm">
      <figcaption className="flex items-center gap-2 border-b bg-muted/50 px-4 py-2.5 text-xs text-muted-foreground">
        <span aria-hidden="true" className="flex gap-1.5">
          <span className="size-2.5 rounded-full bg-border" />
          <span className="size-2.5 rounded-full bg-border" />
          <span className="size-2.5 rounded-full bg-border" />
        </span>
        <span className="ml-2 inline-flex items-center gap-1.5">
          {props.icon}
          {props.title}
        </span>
      </figcaption>
      <pre className="min-h-36 px-4 md:min-h-52 py-4 font-mono text-[12.5px] leading-6 whitespace-pre-wrap sm:text-[13px]">
        {props.children}
      </pre>
    </figure>
  );
}

function Prompt({ step, cmd }: { step: number; cmd: string }) {
  return (
    <span data-step={step} className="block">
      <span className="text-muted-foreground">$ </span>
      <span data-type>{cmd}</span>
    </span>
  );
}

function Out({ step, children, until }: { step: number; children: ReactNode; until?: number }) {
  return (
    <span data-step={step} data-until={until} hidden={until !== undefined} className="block">
      {children}
    </span>
  );
}

const code = <span className="font-semibold text-foreground">{EXAMPLE_CODE}</span>;

export function Demo() {
  return (
    <figure data-demo className="relative mx-auto max-w-5xl">
      <figcaption className="sr-only">
        Demo: a laptop sends photo.jpg, a phone receives it with the code {EXAMPLE_CODE}.
      </figcaption>
      <div className="grid grid-cols-1 items-center gap-4 md:grid-cols-[1fr_11rem_1fr] md:gap-0">
        <Window title="laptop — zsh" icon={<Laptop aria-hidden="true" className="size-3.5" />}>
          <Prompt step={0} cmd="nguirim send photo.jpg" />
          <Out step={1}>Code: {code}</Out>
          <Out step={1}>
            <span className="text-muted-foreground">On the other device run: </span>nguirim {code}
          </Out>
          <Out step={4} until={5}>
            <span data-progress-text>0% 0 B / 4.2 MB</span>
          </Out>
          <Out step={5}>
            Sent 1 file (4.2 MB) via <span className="font-semibold text-foreground">LAN</span>.
          </Out>
        </Window>

        <div className="flex flex-col items-center gap-3 px-3 text-center" aria-hidden="true">
          <div className="relative grid h-14 w-full place-items-center">
            <div className="absolute inset-x-2 top-1/2 hidden border-t-2 border-dashed border-border md:block" />
            <span className="demo-chip relative inline-flex items-center gap-1.5 rounded-md border bg-background px-2.5 py-1.5 font-mono text-xs shadow-sm">
              <FileImage className="size-3.5 text-muted-foreground" />
              photo.jpg
            </span>
          </div>
          <div className="h-2 w-full max-w-60 overflow-hidden rounded-full bg-primary/20">
            <div
              data-progress-bar
              className="h-full w-full rounded-full bg-primary transition-[width] duration-150 ease-linear"
            />
          </div>
          <p data-status className="min-h-5 font-mono text-[11px] text-muted-foreground">
            Done · 4.2 MB
          </p>
          <div className="flex flex-wrap justify-center gap-1.5">
            <span
              data-step={5}
              className="inline-flex items-center gap-1 rounded-md border border-transparent bg-secondary px-2 py-0.5 text-xs font-medium text-secondary-foreground"
            >
              <Wifi className="size-3" /> via LAN
            </span>
            <span className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium">
              <Lock className="size-3" /> E2E
            </span>
          </div>
        </div>

        <Window
          title="phone — Termux"
          icon={<Smartphone aria-hidden="true" className="size-3.5" />}
        >
          <Prompt step={2} cmd={`nguirim ${EXAMPLE_CODE}`} />
          <Out step={3}>Receiving photo.jpg (4.2 MB)…</Out>
          <Out step={5}>Saved photo.jpg</Out>
        </Window>
      </div>
      <button
        type="button"
        data-replay
        hidden
        className={`${buttonVariants("ghost", "sm")} mx-auto mt-6 flex text-muted-foreground`}
      >
        <RotateCcw aria-hidden="true" className="size-4" />
        Replay demo
      </button>
    </figure>
  );
}
