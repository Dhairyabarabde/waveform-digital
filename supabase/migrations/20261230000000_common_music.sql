-- WAVEFORM common music catalogue.
-- Run this once in Supabase SQL Editor.
-- Browser clients can read published catalogue rows only. Manage uploads and rows
-- from the Supabase Dashboard / SQL Editor; do not add client write policies.

create table if not exists public.common_tracks (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  artist text,
  album text,
  file_name text not null,
  storage_path text not null unique,
  size_bytes bigint not null default 0,
  duration double precision,
  bpm double precision,
  bpm_uncertain boolean not null default true,
  key text,
  key_name text,
  key_uncertain boolean not null default true,
  energy double precision,
  is_published boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.common_tracks enable row level security;

drop policy if exists "Anyone can read published common tracks" on public.common_tracks;
create policy "Anyone can read published common tracks"
  on public.common_tracks
  for select
  to anon, authenticated
  using (is_published = true);

-- Public read is intentional for the shared Common Library.
-- No browser upload, update, or delete policies are created.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'common-music',
  'common-music',
  true,
  104857600,
  array[
    'audio/mpeg',
    'audio/mp3',
    'audio/wav',
    'audio/x-wav',
    'audio/flac',
    'audio/ogg',
    'audio/aac',
    'audio/mp4',
    'audio/webm',
    'audio/aiff',
    'application/octet-stream'
  ]
)
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
