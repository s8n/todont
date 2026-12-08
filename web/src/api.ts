// Talking to the server. The session rides in a cookie, so calls need no token.

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
  ) {
    super(message);
  }
}

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError("Couldn't reach the server", 0, 'offline');
  }
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) throw new ApiError(data?.error ?? `The server answered ${res.status}`, res.status, data?.code);
  return data as T;
}

export const get = <T = any>(path: string) => api<T>('GET', path);
export const post = <T = any>(path: string, body: unknown = {}) => api<T>('POST', path, body);

export interface InstanceInfo {
  name: string;
  needsSetup: boolean;
  rpId: string | null;
  origins: string[];
  attachments: boolean;
}

export interface Me {
  user: { id: string; name: string; isAdmin: boolean };
  session: { id: string; kind: string; scope: string };
  passkeys: { id: string; name: string; rpId: string; createdAt: number; lastUsedAt: number | null }[];
  sessions: { id: string; kind: string; name: string; scope: string; clientName: string | null; createdAt: number; lastUsedAt: number; expiresAt: number | null }[];
  recoveryCodesLeft: number;
}

export async function uploadFile(file: File): Promise<{ key: string; name: string; size: number; mime: string }> {
  const res = await fetch(`/api/files?name=${encodeURIComponent(file.name)}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': file.type || 'application/octet-stream' },
    body: file,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError((data as any)?.error ?? 'The upload failed', res.status);
  return data as any;
}
