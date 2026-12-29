# WAVEFORM Common Library setup

## 1. Create the cloud project

Create a Supabase project, then open **SQL Editor** and run:

`migrations/20261229193741_common_music_catalogue.sql`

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

The WAVEFORM project is already connected to this Supabase project in the cloud-library client. If you fork the app or use another Supabase project, add these values to Vercel Environment Variables and your local `.env` file:

- `VITE_SUPABASE_URL` — Project URL
- `VITE_SUPABASE_ANON_KEY` — publishable key (safe for browser use)

Redeploy after setting the Vercel variables. The current app has the project URL and publishable key as public defaults, so a separate Vercel variable setup is not required for this connected project.

**Never put a Supabase secret/service-role key in the browser or in Vercel's `VITE_*` variables.** The app only needs the public anon key because database row-level security allows public reads and does not allow browser writes.
