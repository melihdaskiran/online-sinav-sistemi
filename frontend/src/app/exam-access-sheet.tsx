"use client";

import { useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { Button } from "../components/ui/button";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle } from "../components/ui/sheet";

export function ExamAccessSheet({ examTitle, busy, onClose, restoreFocus, children }: {
  examTitle: string;
  busy: boolean;
  onClose: () => void;
  restoreFocus: () => void;
  children: ReactNode;
}) {
  const title = useRef<HTMLHeadingElement>(null);

  return (
    <Sheet open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <SheetContent
        onOpenAutoFocus={(event) => { event.preventDefault(); title.current?.focus(); }}
        onCloseAutoFocus={(event) => { event.preventDefault(); restoreFocus(); }}
        onPointerDownOutside={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => { if (busy) event.preventDefault(); }}
      >
        <header className="exam-editor-header">
          <div>
            <SheetTitle ref={title} tabIndex={-1}>Katılımı düzenle</SheetTitle>
            <SheetDescription className="muted">{examTitle}</SheetDescription>
          </div>
          <SheetClose asChild>
            <Button variant="ghost" size="icon" aria-label="Katılım düzenleyicisini kapat" disabled={busy}>
              <X size={20} aria-hidden="true" />
            </Button>
          </SheetClose>
        </header>
        {children}
      </SheetContent>
    </Sheet>
  );
}
