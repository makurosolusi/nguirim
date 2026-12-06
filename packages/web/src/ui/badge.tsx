// shadcn/ui Badge as static markup; rendered at build time only.
import type { ComponentProps } from "react";

const variants = {
  default: "border-transparent bg-primary text-primary-foreground",
  secondary: "border-transparent bg-secondary text-secondary-foreground",
  destructive: "border-transparent bg-destructive text-white dark:bg-destructive/60",
  outline: "text-foreground",
};

/** shadcn Badge. */
export function Badge({
  variant = "default",
  className = "",
  ...p
}: ComponentProps<"span"> & { variant?: keyof typeof variants }) {
  return <span className={`badge ${variants[variant]} ${className}`} {...p} />;
}
