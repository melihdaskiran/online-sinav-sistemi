import type { Metadata } from "next";
import "@fontsource-variable/inter";
import "./globals.css";
import "./shell.css";
import "./campus.css";
import "./student.css";
import "./student-insights.css";
import "./session.css";
import "./management.css";
import "./quality.css";
import "./admin.css";

export const metadata: Metadata = {
  title: "Online Sınav Sistemi",
  description: "Sınav hazırlama, sınava katılma ve ölçme değerlendirme uygulaması.",
};

// Resolve the palette before first paint, including when storage is unavailable.
const initialTheme = `(() => {
  let choice;
  try { choice = localStorage.getItem("exam:theme"); } catch {}
  const root = document.documentElement;
  root.dataset.preference = choice === "dark" || choice === "light" ? choice : "system";
  root.dataset.theme = root.dataset.preference === "system"
    ? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")
    : root.dataset.preference;
})();`;

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="tr" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: initialTheme }} /></head>
      <body>{children}</body>
    </html>
  );
}
