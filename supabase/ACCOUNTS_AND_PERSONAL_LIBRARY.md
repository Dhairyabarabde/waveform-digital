# WAVEFORM accounts and music libraries

## Account setup
- Use **Sign in** in the workstation header to create an account or sign in.
- If email confirmation is enabled in Supabase Auth, confirm the address before signing in.
- The Common Library remains public to browse and play. Personal cloud tracks require an account.

## Personal Library
- Use **+ Cloud** in Library while signed in to upload audio to your private cloud library.
- Personal audio is stored in the private `personal-music` bucket under `<auth-user-id>/...`.
- RLS limits personal track rows and audio objects to their owner.
- Local **+ Import** remains browser-local and is not uploaded.

## Make the owner account a Common Library admin
1. Create your account and sign in once.
2. In Supabase Dashboard → SQL Editor, run the following after replacing the email with the exact email used for your owner account:

```sql
insert into public.common_library_admins (user_id)
select id from auth.users
where lower(email) = lower('YOUR-OWNER-EMAIL')
on conflict (user_id) do nothing;
```

3. Sign out and back in to refresh the admin indicator.
4. Common audio and catalogue writes are allowed only for user IDs in `common_library_admins`. Regular accounts cannot upload, update, or delete Common Library content.

Do not add public users to `common_library_admins`. Never expose a Supabase service-role or secret key in the browser.

## Notes
- Published Common Library audio is public by design, so anyone can listen/download those tracks.
- Personal Library audio is private and requires the owner's authenticated session.
- The first version stores uploaded Personal Library metadata and file paths. BPM/key/duration analysis is populated when the track is loaded by the existing WAVEFORM deck pipeline.
