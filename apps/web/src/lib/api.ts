const STORAGE_TOKEN_KEY = "collectwise_token";
const STORAGE_DEMO_USER_KEY = "collectwise_demo_user_id";

export function getAuthHeaders(): Record<string, string> {
  const token = localStorage.getItem(STORAGE_TOKEN_KEY);
  const demoUserId = localStorage.getItem(STORAGE_DEMO_USER_KEY);
  const portalToken = new URLSearchParams(window.location.search).get("token");
  const headers: Record<string, string> = {};
  if (portalToken) headers["x-portal-token"] = portalToken;
  else if (token) headers.Authorization = `Bearer ${token}`;
  else if (demoUserId) headers["x-demo-user-id"] = demoUserId;
  return headers;
}

export function setAuthSession(token: string | null, userId: string | null) {
  if (token) localStorage.setItem(STORAGE_TOKEN_KEY, token);
  else localStorage.removeItem(STORAGE_TOKEN_KEY);
  if (userId) localStorage.setItem(STORAGE_DEMO_USER_KEY, userId);
  else localStorage.removeItem(STORAGE_DEMO_USER_KEY);
}

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const isFormData = init?.body instanceof FormData;
  const headers: Record<string, string> = {
    ...getAuthHeaders(),
    ...(isFormData ? {} : { "Content-Type": "application/json" }),
    ...((init?.headers as Record<string, string>) ?? {}),
  };

  const res = await fetch(path, {
    ...init,
    headers,
  });

  if (!res.ok) {
    let errMsg = `Request failed (${res.status})`;
    try {
      const payload = (await res.json()) as { error?: string };
      if (payload.error) errMsg = payload.error;
    } catch {
      // ignore
    }
    throw new Error(errMsg);
  }
  return (await res.json()) as T;
}
