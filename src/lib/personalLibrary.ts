import { getSession, refreshSession } from "./auth";

interface PersonalTrackRow {
  id: string;
  title: string;
  artist: string | null;
  album: string | null;
  file_name: string;
  storage_path: string;
  size_bytes: number;
  duration: number | null;
  bpm: number | null;
  bpm_uncertain: boolean;
  key: string | null;
  key_name: string | null;
  key_uncertain: boolean;
  energy: number | null;
  created_at: string;
}

const env = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env;
const projectUrl = (env?.VITE_SUPABASE_URL || "https://gvutxhymtftqvisjvfws.supabase.co").replace(/\/+$/, "");
const publishableKey = env?.VITE_SUPABASE_ANON_KEY || "sb_publishable_c7bWhhF8juANFE3vSd9C6Q_fQiqAoWq";
const bucket = "personal-music";

function headers(token: string, extra: Record<string, string> = {}) {
  return { apikey: publishableKey, Authorization: `Bearer ${token}`, ...extra };
}

export async function fetchPersonalTracks(): Promise<PersonalTrackRow[]> {
  const session = await refreshSession();
  if (!session) return [];
  const response = await fetch(`${projectUrl}/rest/v1/personal_tracks?select=*&order=created_at.desc`, {
    headers: headers(session.access_token),
  });
  if (!response.ok) throw new Error(`Personal library request failed (${response.status}).`);
  return response.json() as Promise<PersonalTrackRow[]>;
}

export async function uploadPersonalFile(file: File): Promise<void> {
  const session = await refreshSession();
  if (!session) return;
  const id = crypto.randomUUID();
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(-100) || "audio";
  const path = `${session.user.id}/${id}-${safeName}`;
  const upload = await fetch(`${projectUrl}/storage/v1/object/${bucket}/${path.split("/").map(encodeURIComponent).join("/")}`, {
    method: "POST",
    headers: headers(session.access_token, { "Content-Type": file.type || "application/octet-stream", "x-upsert": "false" }),
    body: file,
  });
  if (!upload.ok) {
    const body = await upload.json().catch(() => ({}));
    throw new Error(body.message || `Cloud upload failed (${upload.status}).`);
  }
  const row = await fetch(`${projectUrl}/rest/v1/personal_tracks`, {
    method: "POST",
    headers: headers(session.access_token, { "Content-Type": "application/json", Prefer: "return=minimal" }),
    body: JSON.stringify({
      user_id: session.user.id,
      title: file.name.replace(/\.[^.]+$/, ""),
      file_name: file.name,
      storage_path: path,
      size_bytes: file.size,
    }),
  });
  if (!row.ok) {
    await fetch(`${projectUrl}/storage/v1/object/${bucket}/${path.split("/").map(encodeURIComponent).join("/")}`, {
      method: "DELETE",
      headers: headers(session.access_token),
    }).catch(() => undefined);
    const body = await row.json().catch(() => ({}));
    throw new Error(body.message || `Could not save track metadata (${row.status}).`);
  }
}

export async function fetchPersonalAudio(path: string): Promise<Blob> {
  const session = await refreshSession();
  if (!session) throw new Error("Sign in to access your personal tracks.");
  const response = await fetch(`${projectUrl}/storage/v1/object/authenticated/${bucket}/${path.split("/").map(encodeURIComponent).join("/")}`, {
    headers: headers(session.access_token),
  });
  if (!response.ok) throw new Error(`Could not fetch personal track (${response.status}).`);
  return response.blob();
}

export async function deletePersonalTrack(id: string, path: string): Promise<void> {
  const session = await refreshSession();
  if (!session) throw new Error("Sign in to manage your personal library.");
  const row = await fetch(`${projectUrl}/rest/v1/personal_tracks?id=eq.${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: headers(session.access_token),
  });
  if (!row.ok) throw new Error(`Could not remove personal track (${row.status}).`);
  const file = await fetch(`${projectUrl}/storage/v1/object/${bucket}/${path.split("/").map(encodeURIComponent).join("/")}`, {
    method: "DELETE",
    headers: headers(session.access_token),
  });
  if (!file.ok) throw new Error(`Track removed from list, but file cleanup failed (${file.status}).`);
}

export function hasSignedInUser() {
  return Boolean(getSession());
}
