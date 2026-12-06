// Page-level building blocks shared by the landing and /app (rendered at build time only).
import { Check, Copy } from "lucide-react";
import type { ReactNode } from "react";
import { buttonVariants } from "./button.tsx";

export const container = "mx-auto w-full max-w-6xl px-4 sm:px-6 lg:px-8";
/** shadcn Card surface for plain blocks that do not need the full Card anatomy. */
export const card = "surface"; // ui/components.css

/** Copy-to-clipboard icon button; behaviour lives in scripts/copy.ts. */
export function CopyButton({ text, label }: { text: string; label: string }) {
  return (
    <button
      type="button"
      data-copy={text}
      aria-label={label}
      title="Copy"
      className={`${buttonVariants("ghost", "icon-sm")} text-muted-foreground`}
    >
      <Copy aria-hidden="true" className="icon-copy size-4" />
      <Check aria-hidden="true" className="icon-done size-4" />
    </button>
  );
}

/** One shell command in a code block with a `$` prompt and a copy button. */
export function Command({ cmd, label }: { cmd: string; label?: string }) {
  return (
    <div className="flex items-center gap-2 rounded-lg border bg-muted/50 py-1 pr-1 pl-4">
      <span aria-hidden="true" className="font-mono text-sm text-muted-foreground select-none">
        $
      </span>
      <code className="min-w-0 flex-1 overflow-x-auto py-1.5 font-mono text-[13px] whitespace-nowrap sm:text-sm">
        {cmd}
      </code>
      <CopyButton text={cmd} label={label ?? `Copy: ${cmd}`} />
    </div>
  );
}

/** Inline code chip for prose. */
export function Code({ children }: { children: ReactNode }) {
  return <code className="code-inline">{children}</code>;
}

/** Section wrapper with eyebrow, heading and lead paragraph. */
export function Section(props: {
  id: string;
  eyebrow: string;
  title: string;
  lead?: ReactNode;
  children: ReactNode;
  className?: string;
  /** Heading on the left, content on the right (large screens). */
  split?: boolean;
  /** Prerendered hidden; scripts/stats.ts fills it in and reveals it. */
  live?: boolean;
}) {
  const layout = props.split ? "grid grid-cols-1 gap-x-16 lg:grid-cols-[2fr_3fr]" : "";
  return (
    <section
      id={props.id}
      aria-labelledby={`${props.id}-title`}
      hidden={props.live}
      data-stats={props.live ? "" : undefined}
      className={`py-16 sm:py-24 ${props.className ?? ""}`}
    >
      <div className={`${container} ${layout}`}>
        <div>
          <p className="text-sm font-medium text-muted-foreground">{props.eyebrow}</p>
          <h2
            id={`${props.id}-title`}
            className="mt-2 max-w-2xl text-3xl font-semibold tracking-tight text-balance sm:text-4xl"
          >
            {props.title}
          </h2>
          {props.lead && (
            <p className="mt-4 max-w-2xl text-base text-pretty text-muted-foreground sm:text-lg">
              {props.lead}
            </p>
          )}
        </div>
        <div className={props.split ? "mt-10 min-w-0 lg:mt-0" : "mt-10"}>{props.children}</div>
      </div>
    </section>
  );
}

/** The nguirim mark (same shape as the favicon). */
export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" width="32" height="32" aria-hidden="true" className={className}>
      <rect width="32" height="32" rx="8" fill="currentColor" />
      <path
        d="M9 22V10l14 12V10"
        fill="none"
        stroke="var(--background)"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Logo and wordmark linking to `href`. */
export function Brand({ href }: { href: string }) {
  return (
    <a href={href} className="flex items-center gap-2 rounded-md font-semibold tracking-tight">
      <Logo className="size-6 text-foreground" />
      <span>nguirim</span>
    </a>
  );
}
