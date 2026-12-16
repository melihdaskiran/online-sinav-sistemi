"use client";

import { useEffect, useRef, useState } from "react";
import { api, ApiError } from "./api";
import type { ReportStatistics } from "./report-pdf";
import { MutationFeedback, type FormState } from "./staff-ui";

export function ReportExport({ examId, title, fixed }: { examId: string; title: string; fixed: boolean }) {
  const [state, setState] = useState<FormState>({});
  const request = useRef<AbortController | null>(null);
  const path = `/exams/${encodeURIComponent(examId)}/report`;

  useEffect(() => () => request.current?.abort(), []);

  async function downloadPdf() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setState({ pending: true });
    try {
      const [report, { renderReportPdf }] = await Promise.all([
        api<ReportStatistics>(`${path}/summary`, { signal: controller.signal }), import("./report-pdf"),
      ]);
      if (controller.signal.aborted) return;
      const file = await renderReportPdf(title, fixed, report);
      if (controller.signal.aborted) return;

      const url = URL.createObjectURL(file);
      const link = document.createElement("a");
      link.href = url;
      link.download = "sinav-raporu.pdf";
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setState({});
    } catch (error) {
      if (!controller.signal.aborted) {
        setState({ error: error instanceof ApiError ? error.message : "PDF hazırlanamadı. Tekrar deneyin." });
      }
    } finally {
      if (request.current === controller) request.current = null;
    }
  }

  return (
    <div className="report-export-actions">
      <a className="button button-secondary" href={`/api${path}.csv`} download>CSV indir</a>
      <button type="button" className="button button-secondary" disabled={state.pending} onClick={() => void downloadPdf()}>
        {state.pending ? "PDF hazırlanıyor…" : "PDF indir"}
      </button>
      <button type="button" className="button button-secondary" onClick={() => window.print()}>Yazdır</button>
      <MutationFeedback state={state} />
    </div>
  );
}
