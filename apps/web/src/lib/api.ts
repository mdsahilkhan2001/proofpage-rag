import type { ApiError } from "@proofpage/shared";

export class RequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields: Record<string, string> = {},
  ) {
    super(message);
  }
}

const offline = () =>
  new RequestError(0, "offline", "We can't reach ProofPage. Check your connection and try again.");

function toError(status: number, body: unknown): RequestError {
  const error = (body as ApiError | null)?.error;
  return error
    ? new RequestError(status, error.code, error.message, error.fields)
    : new RequestError(status, "unknown", "Something went wrong. Please try again.");
}

export async function api<T>(path: string, init: { method?: string; json?: unknown } = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: init.method ?? "GET",
    ...(init.json !== undefined && {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(init.json),
    }),
  }).catch(() => {
    throw offline();
  });
  if (res.status === 204) return undefined as T;
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) throw toError(res.status, body);
  return body as T;
}

/** fetch can't report upload progress, so this one uses XMLHttpRequest. */
export function uploadFile<T>(path: string, file: File, onProgress: (percent: number) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    form.append("file", file);
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/api${path}`);
    xhr.responseType = "json";
    xhr.upload.onprogress = (e) => onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onerror = () => reject(offline());
    xhr.onload = () =>
      xhr.status < 300 ? resolve(xhr.response as T) : reject(toError(xhr.status, xhr.response));
    xhr.send(form);
  });
}

export const errorMessage = (err: unknown) =>
  err instanceof RequestError ? err.message : "Something went wrong. Please try again.";
