export class ApiError extends Error {
  constructor(public status: number, message: string, public retryAfterSeconds?: number) {
    super(message);
    this.name = "ApiError";
  }
}

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set("Accept", "application/json");
  if (["POST", "PATCH", "PUT", "DELETE"].includes((options.method ?? "GET").toUpperCase())) {
    headers.set("X-Exam-Request", "1");
  }
  if (options.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  let response: Response;
  try {
    response = await fetch(`/api${path}`, { ...options, headers, cache: "no-store" });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new Error("Sunucuya ulaşılamadı. Bağlantını kontrol edip tekrar dene.");
  }

  if (!response.ok) {
    const data = await response.json().catch(() => null);
    const fallback = response.status === 401 ? "Oturum açman gerekiyor." : "İşlem tamamlanamadı. Tekrar dene.";
    const retry = Number(response.headers.get("Retry-After"));
    throw new ApiError(response.status, data?.message ?? data?.detail ?? fallback,
      response.status === 429 && Number.isSafeInteger(retry) && retry > 0 ? retry : undefined);
  }

  if (response.status === 204) return undefined as T;
  return response.json();
}

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Beklenmeyen bir hata oluştu.";
}
