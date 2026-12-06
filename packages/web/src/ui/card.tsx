// shadcn/ui Card anatomy as static markup; rendered at build time only.
import type { ComponentProps } from "react";

type Div = ComponentProps<"div">;

/** shadcn Card container. */
export const Card = ({ className = "", ...p }: Div) => (
  <div className={`card ${className}`} {...p} />
);
/** Header row: title, description and an optional action on the right. */
export const CardHeader = ({ className = "", ...p }: Div) => (
  <div
    className={`grid auto-rows-min grid-rows-[auto_auto] items-start gap-1.5 px-6 has-data-[slot=card-action]:grid-cols-[1fr_auto] ${className}`}
    {...p}
  />
);
/** Card title (any heading level via `as`). */
export const CardTitle = ({
  as: Tag = "h3",
  className = "",
  ...p
}: ComponentProps<"h3"> & { as?: "h2" | "h3" }) => (
  <Tag className={`leading-none font-semibold ${className}`} {...p} />
);
/** Muted line under the title. */
export const CardDescription = ({ className = "", ...p }: ComponentProps<"p">) => (
  <p className={`text-sm text-muted-foreground ${className}`} {...p} />
);
/** Top-right slot of the header. */
export const CardAction = ({ className = "", ...p }: Div) => (
  <div
    data-slot="card-action"
    className={`col-start-2 row-span-2 row-start-1 self-start justify-self-end ${className}`}
    {...p}
  />
);
/** Card body. */
export const CardContent = ({ className = "", ...p }: Div) => (
  <div className={`px-6 ${className}`} {...p} />
);
/** Card footer row (buttons). */
export const CardFooter = ({ className = "", ...p }: Div) => (
  <div className={`flex items-center px-6 ${className}`} {...p} />
);
