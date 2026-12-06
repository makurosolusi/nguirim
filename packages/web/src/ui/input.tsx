// shadcn/ui Input, Textarea and Label as static markup; rendered at build time only.
import type { ComponentProps } from "react";

const field = "input"; // ui/components.css

/** shadcn Input. */
export const Input = ({ className = "", ...p }: ComponentProps<"input">) => (
  <input className={`${field} flex h-9 px-3 py-1 ${className}`} {...p} />
);

/** shadcn Textarea. */
export const Textarea = ({ className = "", ...p }: ComponentProps<"textarea">) => (
  <textarea className={`${field} flex min-h-16 px-3 py-2 ${className}`} {...p} />
);

/** shadcn Label. */
export const Label = ({ className = "", ...p }: ComponentProps<"label">) => (
  // biome-ignore lint/a11y/noLabelWithoutControl: callers pass htmlFor.
  <label
    className={`flex items-center gap-2 text-sm leading-none font-medium select-none ${className}`}
    {...p}
  />
);
