"use client";

import { useEffect, useState, type ReactNode, type Ref } from "react";
import { api, errorMessage } from "./api";

type RequestState<T> = { data?: T; error?: string };

const dateFormat = new Intl.DateTimeFormat("tr-TR", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Europe/Istanbul",
});

export function formatDate(value: string) {
  return dateFormat.format(new Date(value));
}

export function searchText(value: string) {
  return value.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replaceAll("ı", "i");
}

export function useRequest<T>(path: string, headers?: HeadersInit) {
  const [state, setState] = useState<RequestState<T>>({});
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    api<T>(path, { signal: controller.signal, headers })
      .then((data) => {
        if (!controller.signal.aborted) setState({ data });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setState({ error: errorMessage(error) });
      });
    return () => controller.abort();
  }, [path, revision, headers]);

  return {
    ...state,
    reload() {
      setState({});
      setRevision((current) => current + 1);
    },
  };
}

export function Panel({
  title,
  titleId,
  headingRef,
  description,
  children,
}: {
  title: string;
  titleId?: string;
  headingRef?: Ref<HTMLHeadingElement>;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="content-panel" aria-labelledby={titleId}>
      <header className="panel-title">
        <h2 id={titleId} ref={headingRef} tabIndex={headingRef ? -1 : undefined}>{title}</h2>
        {description && <p>{description}</p>}
      </header>
      {children}
    </section>
  );
}

export function RequestFeedback({
  error,
  reload,
}: {
  error?: string;
  reload: () => void;
}) {
  if (!error) return <p className="empty-state" role="status">Yükleniyor…</p>;
  return (
    <div className="inline-alert" role="alert">
      <p>{error}</p>
      <button type="button" className="button button-secondary" onClick={reload}>
        Tekrar dene
      </button>
    </div>
  );
}

export function Table({ headings, children }: { headings: string[]; children: ReactNode }) {
  return (
    <div className="table-wrap" tabIndex={0}>
      <table className="data-table">
        <thead>
          <tr>{headings.map((heading) => <th key={heading} scope="col">{heading}</th>)}</tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export type FormState = { pending?: boolean; success?: string; error?: string };

export function MutationFeedback({ state }: { state: FormState }) {
  if (state.error) {
    return <p className="inline-alert" role="alert">{state.error}</p>;
  }

  if (state.success) {
    return <p className="inline-alert" role="status">{state.success}</p>;
  }

  return null;
}
