export interface CommonTrack {
  id: string;
  title: string;
  artist: string | null;
  album: string | null;
  fileName: string;
  storagePath: string;
  size: number;
  duration: number | null;
  bpm: number | null;
  bpmUncertain: boolean;
  key: string | null;
  keyName: string | null;
  keyUncertain: boolean;
  energy: number | null;
  addedAt: number;
  audioUrl: string;
}

interface CommonTrackRow {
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

const env = (import.meta as ImportMeta & {
  env?: Record<string, string | undefined>;
}).env;

// The publishable key is designed to be public in browser apps. Row-level
// security and table grants restrict this client to reading published tracks.
const projectUrl = (env?.VITE_SUPABASE_URL || "https://gvutxhymtftqvisjvfws.supabase.co").replace(/\/+$/, "");
const anonKey = env?.VITE_SUPABASE_ANON_KEY || "sb_publishable_c7bWhhF8juANFE3vSd9C6Q_fQiqAoWq";
const BUCKET = "common-music";

export const isCloudLibraryConfigured = Boolean(projectUrl && anonKey);

function publicAudioUrl(path: string): string {
  if (!projectUrl) throw new Error("Cloud music library is not configured.");
  const safePath = path.split("/").map(encodeURIComponent).join("/");
  return `${projectUrl}/storage/v1/object/public/${BUCKET}/${safePath}`;
}

/** Read-only catalogue. Uploads and catalogue edits happen in the Supabase Dashboard. */
export async function fetchCommonTracks(): Promise<CommonTrack[]> {
  if (!projectUrl || !anonKey) return [];

  const columns = [
    "id", "title", "artist", "album", "file_name", "storage_path",
    "size_bytes", "duration", "bpm", "bpm_uncertain", "key", "key_name",
    "key_uncertain", "energy", "created_at",
  ].join(",");
  const response = await fetch(
    `${projectUrl}/rest/v1/common_tracks?select=${columns}&is_published=eq.true&order=created_at.desc`,
    { headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` } },
  );

  if (!response.ok) {
    throw new Error(`Common library request failed (${response.status}).`);
  }

  const rows = (await response.json()) as CommonTrackRow[];
  return rows.map((row) => ({
    id: `common:${row.id}`,
    title: row.title,
    artist: row.artist,
    album: row.album,
    fileName: row.file_name,
    storagePath: row.storage_path,
    size: row.size_bytes,
    duration: row.duration,
    bpm: row.bpm,
    bpmUncertain: row.bpm_uncertain,
    key: row.key,
    keyName: row.key_name,
    keyUncertain: row.key_uncertain,
    energy: row.energy,
    addedAt: Date.parse(row.created_at) || Date.now(),
    audioUrl: publicAudioUrl(row.storage_path),
  }));
}

export async function fetchCommonAudio(url: string): Promise<Blob> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not download track (${response.status}).`);
  return response.blob();
}
