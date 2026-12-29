-- Account profiles, private personal music, and admin-only Common Library writes.
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;
drop policy if exists "Users can read own profile" on public.profiles;
create policy "Users can read own profile" on public.profiles for select to authenticated using ((select auth.uid()) = id);
drop policy if exists "Users can create own profile" on public.profiles;
create policy "Users can create own profile" on public.profiles for insert to authenticated with check ((select auth.uid()) = id);
drop policy if exists "Users can update own profile" on public.profiles;
create policy "Users can update own profile" on public.profiles for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

create table if not exists public.common_library_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.common_library_admins enable row level security;
drop policy if exists "Admins can read own admin status" on public.common_library_admins;
create policy "Admins can read own admin status" on public.common_library_admins for select to authenticated using ((select auth.uid()) = user_id);

drop policy if exists "Admins can insert common tracks" on public.common_tracks;
create policy "Admins can insert common tracks" on public.common_tracks for insert to authenticated with check (exists (select 1 from public.common_library_admins a where a.user_id = (select auth.uid())));
drop policy if exists "Admins can update common tracks" on public.common_tracks;
create policy "Admins can update common tracks" on public.common_tracks for update to authenticated using (exists (select 1 from public.common_library_admins a where a.user_id = (select auth.uid()))) with check (exists (select 1 from public.common_library_admins a where a.user_id = (select auth.uid())));
drop policy if exists "Admins can delete common tracks" on public.common_tracks;
create policy "Admins can delete common tracks" on public.common_tracks for delete to authenticated using (exists (select 1 from public.common_library_admins a where a.user_id = (select auth.uid())));

create table if not exists public.personal_tracks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  artist text,
  album text,
  file_name text not null,
  storage_path text not null unique,
  size_bytes bigint not null default 0 check (size_bytes >= 0),
  duration double precision,
  bpm double precision,
  bpm_uncertain boolean not null default true,
  key text,
  key_name text,
  key_uncertain boolean not null default true,
  energy double precision,
  created_at timestamptz not null default now()
);
alter table public.personal_tracks enable row level security;
drop policy if exists "Users can read own personal tracks" on public.personal_tracks;
create policy "Users can read own personal tracks" on public.personal_tracks for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "Users can add own personal tracks" on public.personal_tracks;
create policy "Users can add own personal tracks" on public.personal_tracks for insert to authenticated with check ((select auth.uid()) = user_id);
drop policy if exists "Users can update own personal tracks" on public.personal_tracks;
create policy "Users can update own personal tracks" on public.personal_tracks for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "Users can delete own personal tracks" on public.personal_tracks;
create policy "Users can delete own personal tracks" on public.personal_tracks for delete to authenticated using ((select auth.uid()) = user_id);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('personal-music', 'personal-music', false, 104857600, array['audio/mpeg','audio/mp3','audio/wav','audio/x-wav','audio/flac','audio/ogg','audio/aac','audio/mp4','audio/webm','audio/aiff','application/octet-stream'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Users can read own personal audio" on storage.objects;
create policy "Users can read own personal audio" on storage.objects for select to authenticated using (bucket_id = 'personal-music' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "Users can upload own personal audio" on storage.objects;
create policy "Users can upload own personal audio" on storage.objects for insert to authenticated with check (bucket_id = 'personal-music' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "Users can update own personal audio" on storage.objects;
create policy "Users can update own personal audio" on storage.objects for update to authenticated using (bucket_id = 'personal-music' and (storage.foldername(name))[1] = (select auth.uid())::text) with check (bucket_id = 'personal-music' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "Users can delete own personal audio" on storage.objects;
create policy "Users can delete own personal audio" on storage.objects for delete to authenticated using (bucket_id = 'personal-music' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "Common audio uploads by admins" on storage.objects;
create policy "Common audio uploads by admins" on storage.objects for insert to authenticated with check (bucket_id = 'common-music' and exists (select 1 from public.common_library_admins a where a.user_id = (select auth.uid())));
drop policy if exists "Common audio updates by admins" on storage.objects;
create policy "Common audio updates by admins" on storage.objects for update to authenticated using (bucket_id = 'common-music' and exists (select 1 from public.common_library_admins a where a.user_id = (select auth.uid()))) with check (bucket_id = 'common-music' and exists (select 1 from public.common_library_admins a where a.user_id = (select auth.uid())));
drop policy if exists "Common audio deletes by admins" on storage.objects;
create policy "Common audio deletes by admins" on storage.objects for delete to authenticated using (bucket_id = 'common-music' and exists (select 1 from public.common_library_admins a where a.user_id = (select auth.uid())));
