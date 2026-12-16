"use client";

import type { ComponentProps } from "react";
import * as Dialog from "@radix-ui/react-dialog";

export const Sheet = Dialog.Root;
export const SheetClose = Dialog.Close;
export const SheetTitle = Dialog.Title;
export const SheetDescription = Dialog.Description;

export function SheetContent({ className = "", children, ...props }: ComponentProps<typeof Dialog.Content>) {
  return (
    <Dialog.Portal>
      <Dialog.Overlay data-slot="sheet-overlay" className="fixed inset-0 z-50 bg-navy/50" />
      <Dialog.Content
        data-slot="sheet-content"
        className={`fixed inset-y-0 right-0 z-50 flex w-full max-w-xl flex-col bg-card text-foreground shadow-xl sm:border-l sm:border-border ${className}`}
        {...props}
      >
        {children}
      </Dialog.Content>
    </Dialog.Portal>
  );
}
