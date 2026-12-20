"use client";

import { useEffect, useState } from "react";
import { Monitor, Moon, Sun } from "lucide-react";

const choices = [
  { id: "light", label: "Açık tema", Icon: Sun },
  { id: "dark", label: "Koyu tema", Icon: Moon },
  { id: "system", label: "Sistem teması", Icon: Monitor },
] as const;
type Theme = (typeof choices)[number]["id"];

function applyTheme(theme: Theme) {
  const dark = theme === "dark" || (theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.documentElement.dataset.preference = theme;
}

export function ThemePicker() {
  const [preference, setPreference] = useState<Theme>("system");

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    function sync(value: string | null | undefined) {
      const next = value === "light" || value === "dark" ? value : "system";
      applyTheme(next);
      setPreference(next);
    }
    function onStorage(event: StorageEvent) {
      if (event.key === "exam:theme" || event.key === null) sync(event.newValue);
    }
    function syncCurrent() {
      sync(document.documentElement.dataset.preference);
    }
    syncCurrent();
    window.addEventListener("storage", onStorage);
    media.addEventListener("change", syncCurrent);
    return () => {
      window.removeEventListener("storage", onStorage);
      media.removeEventListener("change", syncCurrent);
    };
  }, []);

  function choose(theme: Theme) {
    applyTheme(theme);
    setPreference(theme);
    try { localStorage.setItem("exam:theme", theme); } catch { /* Keep the choice for this page. */ }
  }

  return (
    <div className="theme-picker" role="group" aria-label="Görünüm">
      {choices.map(({ id, label, Icon }) => (
        <button type="button" key={id} title={label} aria-label={label} aria-pressed={preference === id} onClick={() => choose(id)}>
          <Icon size={17} strokeWidth={1.9} aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}
