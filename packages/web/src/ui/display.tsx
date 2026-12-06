// shadcn/ui Separator, Kbd, Skeleton, Progress, Tooltip and Toast region as static markup.
import type { ComponentProps, ReactNode } from "react";

/** shadcn Separator (decorative unless a label is given). */
export const Separator = ({ className = "" }: { className?: string }) => (
  <div aria-hidden="true" className={`h-px w-full shrink-0 bg-border ${className}`} />
);

/** shadcn Kbd. */
export const Kbd = ({ children }: { children: ReactNode }) => <kbd className="kbd">{children}</kbd>;

/** shadcn Skeleton. */
export const Skeleton = ({ className = "" }: { className?: string }) => (
  <div aria-hidden="true" className={`animate-pulse rounded-md bg-accent ${className}`} />
);

/** shadcn Progress on a native <progress> (styled in styles.css; view.setProgress drives it). */
export const Progress = (p: ComponentProps<"progress">) => (
  <progress data-progress="" max={1} className="progress" {...p} />
);

/**
 * Tooltip-lite: CSS only, shown on hover or keyboard focus of the trigger. The trigger is a
 * button that points at the tip with aria-describedby.
 */
export function Tooltip(props: { id: string; tip: ReactNode; children: ReactNode }) {
  return (
    <span className="group relative inline-flex">
      <button
        type="button"
        aria-describedby={props.id}
        className="inline-flex cursor-help rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        {props.children}
      </button>
      <span
        id={props.id}
        role="tooltip"
        className="pointer-events-none invisible absolute right-0 bottom-full z-50 mb-2 w-max max-w-64 rounded-md bg-primary px-3 py-1.5 text-xs text-balance text-primary-foreground opacity-0 transition-opacity group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100"
      >
        {props.tip}
      </span>
    </span>
  );
}

/** Sonner-style toast slot; toast.view.ts fills and reveals it. Also the polite live region. */
export const Toaster = () => (
  <div className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex justify-center p-4 sm:justify-end">
    <div
      data-toast=""
      role="status"
      aria-live="polite"
      className="pointer-events-auto flex w-full max-w-sm items-center gap-2 rounded-lg border bg-popover p-4 text-sm text-popover-foreground shadow-lg transition-all data-[hidden]:invisible data-[hidden]:translate-y-2 data-[hidden]:opacity-0"
      data-hidden=""
    />
  </div>
);
