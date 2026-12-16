import type { ComponentProps } from "react";

const variants = {
  secondary: "bg-secondary text-secondary-foreground",
  info: "bg-accent text-accent-foreground",
  success: "bg-success text-success-foreground",
};

export function Badge({
  className = "",
  variant = "secondary",
  ...props
}: ComponentProps<"span"> & { variant?: keyof typeof variants }) {
  return (
    <span
      data-slot="badge"
      data-variant={variant}
      className={`inline-flex w-fit shrink-0 items-center justify-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold whitespace-nowrap ${variants[variant]} ${className}`}
      {...props}
    />
  );
}
