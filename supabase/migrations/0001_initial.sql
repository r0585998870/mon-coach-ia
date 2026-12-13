-- =====================================================================
-- Mon Coach IA — migration initiale (phase 1)
-- À exécuter une seule fois dans Supabase : SQL Editor > New query > Run.
-- Toutes les données sont isolées par utilisateur (RLS).
-- =====================================================================


-- Séquence globale de synchronisation : chaque écriture reçoit un numéro croissant.
create sequence if not exists public.sync_seq;

-- ---------------------------------------------------------------------
-- Fonctions utilitaires
-- ---------------------------------------------------------------------
create or replace function public.touch_row() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

create or replace function public.bump_sync() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  new.server_seq := nextval('public.sync_seq');
  return new;
end $$;

-- ---------------------------------------------------------------------
-- Profils (1 ligne par compte)
-- ---------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  timezone text not null default 'Europe/Paris',
  settings jsonb not null default '{}'::jsonb,
  consents jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger profiles_touch before update on public.profiles
  for each row execute function public.touch_row();

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id) values (new.id) on conflict do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------
-- Appareils (configuration facultative, ex. placement des électrodes)
-- ---------------------------------------------------------------------
create table if not exists public.devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  type text not null check (type in ('compex_sp8','emotion_ihome','velo','tapis','autre')),
  name text not null,
  config jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create trigger devices_touch before update on public.devices
  for each row execute function public.touch_row();

-- ---------------------------------------------------------------------
-- Séances
-- ---------------------------------------------------------------------
create table if not exists public.sessions (
  id uuid primary key,                       -- UUID créé côté client
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  device_id uuid references public.devices(id) on delete set null,
  device_type text not null check (device_type in ('compex_sp8','emotion_ihome','velo','tapis','autre')),
  started_at timestamptz not null,
  duration_seconds integer check (duration_seconds is null or duration_seconds between 0 and 86400),
  program_name text check (char_length(program_name) <= 200),
  objective text check (char_length(objective) <= 200),
  rpe smallint check (rpe between 1 and 10),
  fatigue smallint check (fatigue between 1 and 10),
  pain smallint check (pain between 0 and 10),
  notes text check (char_length(notes) <= 5000),
  recovery_note text check (char_length(recovery_note) <= 2000),
  is_demo boolean not null default false,
  version integer not null default 1,
  server_seq bigint not null default nextval('public.sync_seq'),
  last_op_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (id, user_id)
);
create index if not exists sessions_user_seq on public.sessions (user_id, server_seq);
create index if not exists sessions_user_started on public.sessions (user_id, started_at desc);
create trigger sessions_bump before insert or update on public.sessions
  for each row execute function public.bump_sync();

-- Mesures détaillées : intensités par canal/électrode, vitesse, distance, etc.
create table if not exists public.session_metrics (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  user_id uuid not null default auth.uid(),
  metric_key text not null check (char_length(metric_key) <= 60),
  value_numeric numeric,
  value_text text check (char_length(value_text) <= 500),
  unit text check (char_length(unit) <= 20),
  channel_or_electrode text check (char_length(channel_or_electrode) <= 40),
  source text not null default 'manual' check (source in ('manual','photo_ocr','ai','import')),
  confirmed boolean not null default true,
  foreign key (session_id, user_id) references public.sessions(id, user_id) on delete cascade
);
create index if not exists session_metrics_session on public.session_metrics (session_id);

-- Zones musculaires : "direct" = déclaré par l'utilisateur ; "possible" = estimation
create table if not exists public.session_muscles (
  session_id uuid not null,
  user_id uuid not null default auth.uid(),
  muscle_code text not null check (char_length(muscle_code) <= 40),
  relation text not null default 'direct' check (relation in ('direct','possible')),
  confidence numeric check (confidence between 0 and 1),
  primary key (session_id, muscle_code),
  foreign key (session_id, user_id) references public.sessions(id, user_id) on delete cascade
);

-- Historique des corrections (rempli automatiquement)
create table if not exists public.session_revisions (
  id bigserial primary key,
  session_id uuid not null,
  user_id uuid not null,
  version integer not null,
  snapshot jsonb not null,
  changed_at timestamptz not null default now()
);
create index if not exists session_revisions_session on public.session_revisions (session_id, version);

create or replace function public.keep_session_revision() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.session_revisions (session_id, user_id, version, snapshot)
  values (old.id, old.user_id, old.version, to_jsonb(old) - 'server_seq' - 'last_op_id');
  return new;
end $$;
create trigger sessions_revision after update on public.sessions
  for each row when (old.version is distinct from new.version)
  execute function public.keep_session_revision();

-- ---------------------------------------------------------------------
-- Tables prévues pour les phases suivantes (créées dès maintenant)
-- ---------------------------------------------------------------------
create table if not exists public.session_media (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  user_id uuid not null default auth.uid(),
  type text not null check (type in ('photo','audio')),
  storage_path text not null,
  mime_type text not null,
  size_bytes integer not null check (size_bytes between 1 and 26214400),
  transcription text,
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key (session_id, user_id) references public.sessions(id, user_id) on delete cascade
);

create table if not exists public.recovery_checkins (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  session_id uuid references public.sessions(id) on delete set null,
  recorded_at timestamptz not null default now(),
  soreness smallint check (soreness between 0 and 10),
  fatigue smallint check (fatigue between 1 and 10),
  notes text check (char_length(notes) <= 2000),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table if not exists public.plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  week_start date,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table if not exists public.planned_sessions (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.plans(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  planned_for date not null,
  device_type text check (device_type in ('compex_sp8','emotion_ihome','velo','tapis','autre')),
  program_name text,
  duration_seconds integer,
  notes text,
  status text not null default 'proposee' check (status in ('proposee','acceptee','faite','ignoree')),
  updated_at timestamptz not null default now()
);

create table if not exists public.body_measurements (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  measured_on date not null,
  weight_kg numeric check (weight_kg between 20 and 400),
  other jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

-- Journal des appels IA (écrit UNIQUEMENT par le serveur, lisible par l'utilisateur)
create table if not exists public.ai_usage (
  id bigserial primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  operation text not null,
  model text not null,
  input_units integer,
  output_units integer,
  estimated_eur numeric(10,5) not null default 0,
  provider_request_id text,
  status text not null check (status in ('reserved','ok','error','refused'))
);
create index if not exists ai_usage_user_month on public.ai_usage (user_id, created_at);

create table if not exists public.sync_events (
  id bigserial primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  entity text not null,
  entity_id uuid,
  version integer,
  status text not null,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Sécurité : RLS sur toutes les tables
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['profiles','devices','sessions','session_metrics','session_muscles',
    'session_revisions','session_media','recovery_checkins','plans','planned_sessions',
    'body_measurements','ai_usage','sync_events']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;

create policy profiles_own on public.profiles for all to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

do $$
declare t text;
begin
  foreach t in array array['devices','sessions','session_metrics','session_muscles','session_media',
    'recovery_checkins','plans','planned_sessions','body_measurements','sync_events']
  loop
    execute format('create policy %I on public.%I for all to authenticated
      using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t || '_own', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;

-- Lecture seule pour l'historique des corrections et la consommation IA
create policy session_revisions_read on public.session_revisions for select to authenticated
  using (user_id = (select auth.uid()));
create policy ai_usage_read on public.ai_usage for select to authenticated
  using (user_id = (select auth.uid()));
grant select on public.session_revisions, public.ai_usage to authenticated;
grant select, update on public.profiles to authenticated;
grant usage on sequence public.sync_seq to authenticated;
grant usage on sequence public.sync_events_id_seq to authenticated;

-- ---------------------------------------------------------------------
-- Synchronisation : envoi d'une séance (idempotent, versionné)
-- Retour : {"status":"ok"|"conflict", "row": <séance serveur complète>}
-- ---------------------------------------------------------------------
create or replace function public.session_as_json(p_id uuid) returns jsonb
language sql stable security invoker set search_path = public as $$
  select to_jsonb(s) - 'last_op_id'
    || jsonb_build_object(
      'metrics', coalesce((select jsonb_agg(to_jsonb(m) - 'user_id' - 'session_id' order by m.metric_key, m.channel_or_electrode)
                           from session_metrics m where m.session_id = s.id), '[]'::jsonb),
      'muscles', coalesce((select jsonb_agg(jsonb_build_object('muscle_code', mu.muscle_code, 'relation', mu.relation, 'confidence', mu.confidence) order by mu.muscle_code)
                           from session_muscles mu where mu.session_id = s.id), '[]'::jsonb))
  from sessions s where s.id = p_id
$$;

create or replace function public.push_session(p_session jsonb, p_base_version integer, p_op_id uuid)
returns jsonb
language plpgsql security invoker set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid := (p_session->>'id')::uuid;
  v_row sessions%rowtype;
begin
  if v_uid is null then
    raise exception 'non authentifié' using errcode = '28000';
  end if;
  if v_id is null or p_op_id is null then
    raise exception 'identifiants manquants' using errcode = '22023';
  end if;

  select * into v_row from sessions where id = v_id for update;

  if found then
    -- Rejeu d'une opération déjà appliquée : on renvoie l'état actuel (idempotence)
    if v_row.last_op_id = p_op_id then
      return jsonb_build_object('status', 'ok', 'replayed', true, 'row', session_as_json(v_id));
    end if;
    if v_row.version <> coalesce(p_base_version, 0) then
      return jsonb_build_object('status', 'conflict', 'row', session_as_json(v_id));
    end if;
    update sessions set
      device_type      = p_session->>'device_type',
      started_at       = (p_session->>'started_at')::timestamptz,
      duration_seconds = (p_session->>'duration_seconds')::integer,
      program_name     = p_session->>'program_name',
      objective        = p_session->>'objective',
      rpe              = (p_session->>'rpe')::smallint,
      fatigue          = (p_session->>'fatigue')::smallint,
      pain             = (p_session->>'pain')::smallint,
      notes            = p_session->>'notes',
      recovery_note    = p_session->>'recovery_note',
      is_demo          = coalesce((p_session->>'is_demo')::boolean, false),
      deleted_at       = (p_session->>'deleted_at')::timestamptz,
      version          = v_row.version + 1,
      last_op_id       = p_op_id
    where id = v_id;
  else
    if coalesce(p_base_version, 0) <> 0 then
      -- Le client croit la séance déjà connue du serveur, mais elle n'existe pas (ou pas pour lui)
      raise exception 'séance introuvable' using errcode = 'P0002';
    end if;
    insert into sessions (id, user_id, device_type, started_at, duration_seconds, program_name,
      objective, rpe, fatigue, pain, notes, recovery_note, is_demo, deleted_at, version, last_op_id)
    values (v_id, v_uid, p_session->>'device_type', (p_session->>'started_at')::timestamptz,
      (p_session->>'duration_seconds')::integer, p_session->>'program_name', p_session->>'objective',
      (p_session->>'rpe')::smallint, (p_session->>'fatigue')::smallint, (p_session->>'pain')::smallint,
      p_session->>'notes', p_session->>'recovery_note', coalesce((p_session->>'is_demo')::boolean, false),
      (p_session->>'deleted_at')::timestamptz, 1, p_op_id);
  end if;

  -- Remplacement des mesures et des zones musculaires
  delete from session_metrics where session_id = v_id;
  insert into session_metrics (session_id, user_id, metric_key, value_numeric, value_text, unit,
    channel_or_electrode, source, confirmed)
  select v_id, v_uid, m->>'metric_key', (m->>'value_numeric')::numeric, m->>'value_text', m->>'unit',
    m->>'channel_or_electrode', coalesce(m->>'source', 'manual'), coalesce((m->>'confirmed')::boolean, true)
  from jsonb_array_elements(coalesce(p_session->'metrics', '[]'::jsonb)) m;

  delete from session_muscles where session_id = v_id;
  insert into session_muscles (session_id, user_id, muscle_code, relation, confidence)
  select distinct on (mu->>'muscle_code') v_id, v_uid, mu->>'muscle_code', coalesce(mu->>'relation', 'direct'),
    (mu->>'confidence')::numeric
  from jsonb_array_elements(coalesce(p_session->'muscles', '[]'::jsonb)) mu;

  return jsonb_build_object('status', 'ok', 'row', session_as_json(v_id));
end $$;

-- Récupération des séances modifiées depuis un curseur
create or replace function public.pull_sessions(p_since bigint, p_limit integer default 200)
returns jsonb
language sql stable security invoker set search_path = public as $$
  select coalesce(jsonb_agg(session_as_json(s.id) order by s.server_seq), '[]'::jsonb)
  from (select id, server_seq from sessions
        where server_seq > coalesce(p_since, 0)
        order by server_seq
        limit least(greatest(coalesce(p_limit, 200), 1), 500)) s
$$;

revoke all on function public.push_session(jsonb, integer, uuid) from public, anon;
revoke all on function public.pull_sessions(bigint, integer) from public, anon;
revoke all on function public.session_as_json(uuid) from public, anon;
grant execute on function public.push_session(jsonb, integer, uuid) to authenticated;
grant execute on function public.pull_sessions(bigint, integer) to authenticated;
grant execute on function public.session_as_json(uuid) to authenticated;
