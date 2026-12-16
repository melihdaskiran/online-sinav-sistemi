import type { ComponentProps } from "react";

const variants = {
  default: "border-transparent bg-primary text-primary-foreground enabled:hover:bg-primary-hover",
  outline: "border-border bg-card text-primary enabled:hover:border-ring enabled:hover:bg-accent",
  ghost: "border-transparent bg-transparent text-foreground enabled:hover:bg-accent",
};

const sizes = {
  default: "min-h-11 px-4 py-2",
  compact: "min-h-9 px-3 py-1.5",
  icon: "size-11 p-0",
};

export function Button({
  className = "",
  variant = "default",
  size = "default",
  type = "button",
  ...props
}: ComponentProps<"button"> & { variant?: keyof typeof variants; size?: keyof typeof sizes }) {
  return (
    <button
      type={type}
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={`inline-flex shrink-0 items-center justify-center gap-2 rounded-md border text-sm font-semibold leading-tight transition-colors [&_svg]:pointer-events-none [&_svg]:shrink-0 ${variants[variant]} ${sizes[size]} ${className}`}
      {...props}
    />
  );
}
