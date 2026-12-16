"use client";

import { HttpTransportType, HubConnectionBuilder, HubConnectionState, LogLevel } from "@microsoft/signalr";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, api, errorMessage } from "./api";

type LiveStatus = "connecting" | "live" | "polling";

const fallbackInterval = 15_000;
const snapshotInterval = 60_000;
const refreshDelay = 250;

export function useLiveExamReport<T>(examId: string, view: "summary" | "full") {
  const [snapshot, setSnapshot] = useState<{ data?: T; error?: string }>({});
  const [status, setStatus] = useState<LiveStatus>("connecting");
  const refresh = useRef<(() => void) | null>(null);
  const reload = useCallback(() => refresh.current?.(), []);

  useEffect(() => {
    const abort = new AbortController();
    const connection = new HubConnectionBuilder()
      .withUrl("/api/live-exams", {
        transport: HttpTransportType.LongPolling,
        headers: { "X-Exam-Request": "1" },
        withCredentials: true,
      })
      .configureLogging(LogLevel.None)
      .build();

    let stopped = false;
    let watching = false;
    let reportInFlight = false;
    let refreshPending = false;
    let refreshTimer: number | undefined;
    let lastSnapshotAt = 0;

    function queueRefresh() {
      if (stopped || refreshTimer !== undefined) return;
      refreshTimer = window.setTimeout(() => {
        refreshTimer = undefined;
        void loadReport();
      }, refreshDelay);
    }

    async function loadReport() {
      if (stopped) return;
      if (reportInFlight) {
        refreshPending = true;
        return;
      }

      reportInFlight = true;
      try {
        const path = `/exams/${encodeURIComponent(examId)}/report`;
        const data = await api<T>(view === "summary" ? `${path}/summary` : path, { signal: abort.signal });
        lastSnapshotAt = Date.now();
        if (!stopped) setSnapshot({ data });
      } catch (error) {
        if (!stopped) {
          const message = errorMessage(error);
          if (error instanceof ApiError && [401, 403, 404].includes(error.status)) {
            setSnapshot({ error: message });
          } else {
            setSnapshot((current) => ({ ...current, error: message }));
          }
        }
      } finally {
        reportInFlight = false;
        if (refreshPending) {
          refreshPending = false;
          queueRefresh();
        }
      }
    }

    function fallBack() {
      if (stopped) return;
      watching = false;
      setStatus("polling");
      queueRefresh();
    }

    async function subscribe() {
      if (stopped || connection.state !== HubConnectionState.Disconnected) return;
      try {
        await connection.start();
        if (stopped) return;
        await connection.invoke("WatchExam", examId);
        if (stopped) return;
        watching = true;
        setStatus("live");
        queueRefresh();
      } catch {
        fallBack();
        if (!stopped) await connection.stop().catch(() => {});
      }
    }

    function refreshVisible() {
      if (document.visibilityState !== "visible") return;
      queueRefresh();
      if (!watching) void subscribe();
    }

    refresh.current = queueRefresh;
    connection.on("ExamChanged", queueRefresh);
    connection.onclose(fallBack);
    document.addEventListener("visibilitychange", refreshVisible);
    window.addEventListener("online", refreshVisible);
    const fallbackTimer = window.setInterval(() => {
      // Keep the report current if a notification is missed or an unattended attempt expires.
      if (!watching || Date.now() - lastSnapshotAt >= snapshotInterval) refreshVisible();
    }, fallbackInterval);
    void loadReport();
    void subscribe();

    return () => {
      stopped = true;
      refresh.current = null;
      abort.abort();
      window.clearTimeout(refreshTimer);
      window.clearInterval(fallbackTimer);
      document.removeEventListener("visibilitychange", refreshVisible);
      window.removeEventListener("online", refreshVisible);
      connection.off("ExamChanged", queueRefresh);
      void connection.stop().catch(() => {});
    };
  }, [examId, view]);

  return { ...snapshot, status, reload };
}
