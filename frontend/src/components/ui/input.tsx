import type { ComponentProps } from "react";

export function Input({ className = "", type, ...props }: ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={`h-11 w-full min-w-0 rounded-md border border-input bg-card px-3 py-2 text-base text-foreground transition-colors placeholder:text-muted-foreground focus-visible:border-ring aria-invalid:border-destructive sm:text-sm ${className}`}
      {...props}
    />
  );
}
