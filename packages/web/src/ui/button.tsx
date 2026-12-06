// shadcn/ui Button (new-york, Tailwind v4) as static markup; rendered at build time only.
import type { ComponentProps } from "react";

// Class lists live in ui/components.css; the names mirror shadcn's variants and sizes.
const variants = {
  default: "btn-default",
  destructive: "btn-destructive",
  outline: "btn-outline",
  secondary: "btn-secondary",
  ghost: "btn-ghost",
  link: "btn-link",
};

const sizes = {
  default: "btn-md",
  sm: "btn-sm",
  lg: "btn-lg",
  icon: "btn-icon",
  "icon-sm": "btn-icon-sm",
};

/** Button variant names (shadcn). */
export type ButtonVariant = keyof typeof variants;
/** Button size names (shadcn). */
export type ButtonSize = keyof typeof sizes;

/** Class string of a shadcn button; use on <a> or <label> that should look like one. */
export function buttonVariants(variant: ButtonVariant = "default", size: ButtonSize = "default") {
  return `btn ${variants[variant]} ${sizes[size]}`;
}

/** shadcn Button; `action` sets `data-action` for the app's click delegation. */
export function Button({
  variant,
  size,
  action,
  className = "",
  type = "button",
  ...rest
}: ComponentProps<"button"> & { variant?: ButtonVariant; size?: ButtonSize; action?: string }) {
  return (
    <button
      type={type}
      data-action={action}
      className={`${buttonVariants(variant, size)} ${className}`}
      {...rest}
    />
  );
}
