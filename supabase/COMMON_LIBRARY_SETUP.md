# WAVEFORM Common Library setup

## 1. Create the cloud project

Create a Supabase project, then open **SQL Editor** and run:

`migrations/20261230000000_common_music.sql`

This creates the read-only catalogue table and the public audio bucket.

## 2. Add a song

1. Open **Storage → common-music**.
2. Upload the audio file. Keep the object path simple, for example `house/track-name.mp3`.
3. Copy that exact path.
4. Open **SQL Editor** and insert its catalogue row:

```sql
insert into public.common_tracks
  (title, artist, album, file_name, storage_path, size_bytes)
values
  ('Track title', 'Artist name', 'Album name', 'track-name.mp3',
   'house/track-name.mp3', 0);
```

Replace the example metadata and set `size_bytes` to the file size in bytes. BPM, key, duration and energy can be left empty; WAVEFORM analyses the audio when it is loaded.

Set `is_published = false` to keep a row hidden, then change it to `true` when ready.

## 3. Connect WAVEFORM

Add these values to the Vercel project's Environment Variables and to your local `.env` file:

- `VITE_SUPABASE_URL` — Project URL
- `VITE_SUPABASE_ANON_KEY` — publishable/anon key

Redeploy after setting the Vercel variables.

**Never put a Supabase secret/service-role key in the browser or in Vercel's `VITE_*` variables.** The app only needs the public anon key because database row-level security allows public reads and does not allow browser writes.
