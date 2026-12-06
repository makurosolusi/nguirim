// Small shared building blocks for the landing sections (rendered at build time only).
import { Check, Copy } from "lucide-react";
import type { ReactNode } from "react";

export const container = "mx-auto w-full max-w-6xl px-5 sm:px-8";
export const card = "rounded-2xl border border-line bg-card";

/** Copy-to-clipboard button; behaviour lives in scripts/copy.ts. */
export function CopyButton({ text, label, dark }: { text: string; label: string; dark?: boolean }) {
  const tone = dark
    ? "text-term-dim hover:bg-white/10 hover:text-term-fg"
    : "text-muted hover:bg-soft hover:text-fg";
  return (
    <button
      type="button"
      data-copy={text}
      aria-label={label}
      title="Copy"
      className={`grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg transition-colors ${tone}`}
    >
      <Copy aria-hidden="true" className="icon-copy size-4" />
      <Check aria-hidden="true" className="icon-done size-4 text-term-ok" />
    </button>
  );
}

/** One shell command on a dark strip with a `$` prompt and a copy button. */
export function Command({ cmd, label }: { cmd: string; label?: string }) {
  return (
    <div className="flex items-center gap-2 rounded-xl bg-term py-1.5 pr-1.5 pl-4 text-term-fg ring-1 ring-white/5">
      <span aria-hidden="true" className="select-none font-mono text-sm text-term-ok">
        $
      </span>
      <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap py-1.5 font-mono text-[13px] sm:text-sm">
        {cmd}
      </code>
      <CopyButton text={cmd} label={label ?? `Copy: ${cmd}`} dark />
    </div>
  );
}

/** Inline code chip for prose. */
export function Code({ children }: { children: ReactNode }) {
  return (
    <code className="rounded-md bg-soft px-1.5 py-0.5 font-mono text-[0.875em] text-fg">
      {children}
    </code>
  );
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
      className={`py-20 sm:py-28 ${props.className ?? ""}`}
    >
      <div className={`${container} ${layout}`}>
        <div>
          <p className="font-mono text-xs font-semibold tracking-widest text-accent uppercase">
            {props.eyebrow}
          </p>
          <h2
            id={`${props.id}-title`}
            className="mt-3 max-w-2xl text-3xl font-bold tracking-tight text-balance sm:text-4xl"
          >
            {props.title}
          </h2>
          {props.lead && (
            <p className="mt-4 max-w-2xl text-lg text-pretty text-muted">{props.lead}</p>
          )}
        </div>
        <div className={props.split ? "mt-12 min-w-0 lg:mt-0" : "mt-12"}>{props.children}</div>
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
        stroke="var(--bg)"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export interface Tab {
  key: string;
  label: ReactNode;
  content: ReactNode;
}

/** Prerendered ARIA tabs (first tab selected); switching lives in scripts/tabs.ts. */
export function Tabs(props: { id: string; label: string; tabs: Tab[]; detectOs?: boolean }) {
  return (
    <div>
      <div
        role="tablist"
        aria-label={props.label}
        data-detect-os={props.detectOs ? "" : undefined}
        className="inline-flex max-w-full gap-1 overflow-x-auto rounded-xl border border-line bg-soft p-1"
      >
        {props.tabs.map((t, i) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            id={`${props.id}-tab-${t.key}`}
            data-key={t.key}
            aria-controls={`${props.id}-panel-${t.key}`}
            aria-selected={i === 0}
            tabIndex={i === 0 ? 0 : -1}
            className="inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium whitespace-nowrap text-muted transition-colors hover:text-fg aria-selected:bg-card aria-selected:text-fg aria-selected:shadow-sm"
          >
            {t.label}
          </button>
        ))}
      </div>
      {props.tabs.map((t, i) => (
        <div
          key={t.key}
          role="tabpanel"
          id={`${props.id}-panel-${t.key}`}
          aria-labelledby={`${props.id}-tab-${t.key}`}
          hidden={i !== 0}
          className="mt-5"
        >
          {t.content}
        </div>
      ))}
    </div>
  );
}
