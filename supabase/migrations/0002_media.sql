-- =====================================================================
-- Mon Coach IA — migration 0002 (phase 2) : photos et notes vocales
-- À exécuter une seule fois dans Supabase : SQL Editor > New query > Run.
-- Peut être relancée sans danger.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. La table des médias devient synchronisable
-- ---------------------------------------------------------------------
alter table public.session_media
  add column if not exists server_seq bigint not null default nextval('public.sync_seq'),
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists duration_seconds integer,
  add column if not exists ocr_text text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'session_media_duration_check') then
    alter table public.session_media add constraint session_media_duration_check
      check (duration_seconds is null or duration_seconds between 0 and 3600);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'session_media_ocr_check') then
    alter table public.session_media add constraint session_media_ocr_check
      check (ocr_text is null or char_length(ocr_text) <= 10000);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'session_media_transcription_check') then
    alter table public.session_media add constraint session_media_transcription_check
      check (transcription is null or char_length(transcription) <= 10000);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'session_media_path_check') then
    -- Le fichier doit être rangé dans le dossier du propriétaire : <user_id>/...
    alter table public.session_media add constraint session_media_path_check
      check (split_part(storage_path, '/', 1) = user_id::text and storage_path !~ '\.\.');
  end if;
end $$;

create index if not exists session_media_user_seq on public.session_media (user_id, server_seq);
create index if not exists session_media_session on public.session_media (session_id);

drop trigger if exists session_media_bump on public.session_media;
create trigger session_media_bump before insert or update on public.session_media
  for each row execute function public.bump_sync();

-- ---------------------------------------------------------------------
-- 2. Espace de stockage PRIVÉ pour les fichiers (photos, audio)
--    Chaque compte ne voit que son dossier : media/<user_id>/...
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media', 'media', false, 10485760, array['image/*', 'audio/*'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists media_own_select on storage.objects;
drop policy if exists media_own_insert on storage.objects;
drop policy if exists media_own_update on storage.objects;
drop policy if exists media_own_delete on storage.objects;

create policy media_own_select on storage.objects for select to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy media_own_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy media_own_update on storage.objects for update to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy media_own_delete on storage.objects for delete to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Repère de version du schéma, lu par l'application
create or replace function public.schema_version() returns integer
language sql immutable as $$ select 2 $$;
grant execute on function public.schema_version() to authenticated;
