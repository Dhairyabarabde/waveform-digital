export interface WaveformUser {
  id: string;
  email: string | null;
}

export interface WaveformSession {
  access_token: string;
  refresh_token: string;
  expires_at: number;
  user: WaveformUser;
}

const env = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env;
const projectUrl = (env?.VITE_SUPABASE_URL || "https://gvutxhymtftqvisjvfws.supabase.co").replace(/\/+$/, "");
const publishableKey = env?.VITE_SUPABASE_ANON_KEY || "sb_publishable_c7bWhhF8juANFE3vSd9C6Q_fQiqAoWq";
const STORAGE_KEY = "waveform-auth-session";
const AUTH_EVENT = "waveform-auth-change";

function emit() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(AUTH_EVENT));
}

export function getSession(): WaveformSession | null {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return value ? (JSON.parse(value) as WaveformSession) : null;
  } catch {
    return null;
  }
}

function saveSession(session: WaveformSession | null) {
  if (session) localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  else localStorage.removeItem(STORAGE_KEY);
  emit();
}

async function authRequest<T>(path: string, body?: unknown, token?: string): Promise<T> {
  const response = await fetch(`${projectUrl}/auth/v1/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      apikey: publishableKey,
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = data.msg || data.message || data.error_description || data.error || "Authentication failed.";
    throw new Error(message);
  }
  return data as T;
}

function sessionFrom(data: { access_token: string; refresh_token: string; expires_in?: number; expires_at?: number; user: WaveformUser }): WaveformSession {
  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: data.expires_at ?? Math.floor(Date.now() / 1000) + (data.expires_in ?? 3600),
    user: data.user,
  };
}

export async function signUp(email: string, password: string, displayName: string) {
  const data = await authRequest<{ access_token?: string; refresh_token?: string; expires_in?: number; expires_at?: number; user?: WaveformUser }>(
    "signup",
    { email: email.trim(), password, data: { display_name: displayName.trim() } },
  );
  if (data.access_token && data.refresh_token && data.user) {
    saveSession(sessionFrom(data as Required<Pick<typeof data, "access_token" | "refresh_token" | "user">>));
    return { confirmationRequired: false };
  }
  return { confirmationRequired: true };
}

export async function signIn(email: string, password: string) {
  const data = await authRequest<{ access_token: string; refresh_token: string; expires_in?: number; expires_at?: number; user: WaveformUser }>(
    "token?grant_type=password",
    { email: email.trim(), password },
  );
  saveSession(sessionFrom(data));
}

export async function signOut() {
  const session = getSession();
  if (session?.access_token) {
    try {
      await authRequest("logout", undefined, session.access_token);
    } catch {
      // Clear the local session even if the remote token has expired.
    }
  }
  saveSession(null);
}

export async function refreshSession(): Promise<WaveformSession | null> {
  const current = getSession();
  if (!current) return null;
  if (current.expires_at > Math.floor(Date.now() / 1000) + 60) return current;
  try {
    const data = await authRequest<{ access_token: string; refresh_token: string; expires_in?: number; expires_at?: number; user: WaveformUser }>(
      "token?grant_type=refresh_token",
      { refresh_token: current.refresh_token },
    );
    const next = sessionFrom(data);
    saveSession(next);
    return next;
  } catch {
    saveSession(null);
    return null;
  }
}

export async function isCommonLibraryAdmin(): Promise<boolean> {
  const session = await refreshSession();
  if (!session) return false;
  const response = await fetch(
    `${projectUrl}/rest/v1/common_library_admins?select=user_id&user_id=eq.${encodeURIComponent(session.user.id)}`,
    { headers: { apikey: publishableKey, Authorization: `Bearer ${session.access_token}` } },
  );
  if (!response.ok) return false;
  const rows = (await response.json()) as Array<{ user_id: string }>;
  return rows.length > 0;
}

export function onAuthChange(callback: () => void) {
  window.addEventListener(AUTH_EVENT, callback);
  return () => window.removeEventListener(AUTH_EVENT, callback);
}
