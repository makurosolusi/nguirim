// shadcn/ui Alert as static markup; rendered at build time only.
import type { ComponentProps } from "react";

// The description tint must be a utility: it overrides the description's own text-muted-foreground.
const variants = {
  default: "",
  destructive: "alert-destructive *:data-[slot=alert-description]:text-destructive/90",
};

/** shadcn Alert: optional leading icon, AlertTitle, AlertDescription. */
export function Alert({
  variant = "default",
  className = "",
  ...p
}: ComponentProps<"div"> & { variant?: keyof typeof variants }) {
  return <div className={`alert ${variants[variant]} ${className}`} {...p} />;
}
/** Alert heading line. */
export const AlertTitle = ({ className = "", ...p }: ComponentProps<"div">) => (
  <div className={`col-start-2 min-h-4 font-medium tracking-tight ${className}`} {...p} />
);
/** Alert body text. */
export const AlertDescription = ({ className = "", ...p }: ComponentProps<"div">) => (
  <div
    data-slot="alert-description"
    className={`col-start-2 grid justify-items-start gap-1 text-sm text-muted-foreground [&_p]:leading-relaxed ${className}`}
    {...p}
  />
);
