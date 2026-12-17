/**
 * Phase 2 : photos et notes vocales.
 * Vrai PostgreSQL (PGlite) avec les migrations 0001 + 0002, un faux schéma "storage" de Supabase
 * (mêmes règles d'accès), deux appareils avec leur IndexedDB, et des coupures réseau simulées.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeAll } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { LocalDB, SessionStore } from '../src/db/local';
import { MediaStore } from '../src/db/media';
import { SyncEngine } from '../src/sync/engine';
import { MediaSync } from '../src/sync/media';
import {
  NetworkError,
  SchemaMissingError,
  type MediaRemote,
  type MediaRow,
  type PushResult,
  type RemoteProvider,
  type ServerSession,
  type SessionData
} from '../src/lib/types';

const ALICE = '55555555-5555-4555-8555-555555555555';
const BOB = '66666666-6666-4666-8666-666666666666';

const STUB = `
  create role anon nologin; create role authenticated nologin;
  create schema auth; grant usage on schema auth to authenticated, anon; grant usage on schema public to authenticated, anon;
  create table auth.users (id uuid primary key, email text);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant execute on function auth.uid() to authenticated, anon;
  -- Imitation minimale du stockage Supabase
  create schema storage; grant usage on schema storage to authenticated, anon;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id),
    name text not null, owner uuid default auth.uid(), size bigint, unique (bucket_id, name));
  alter table storage.objects enable row level security;
  grant select, insert, update, delete on storage.objects to authenticated;
  create function storage.foldername(name text) returns text[] language sql immutable as
    $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
  grant execute on function storage.foldername(text) to authenticated;
`;

let pg: PGlite;
const files = new Map<string, ArrayBuffer>(); // contenu des fichiers (le stockage réel garde les octets ailleurs)

async function asUser<T>(uid: string, fn: () => Promise<T>) {
  await pg.exec(`reset role; select set_config('request.jwt.claim.sub', '${uid}', false); set role authenticated;`);
  try {
    return await fn();
  } finally {
    await pg.exec('reset role');
  }
}

class PgSessions implements RemoteProvider {
  online = true;
  constructor(private uid: string) {}
  async pushSession(data: SessionData, base: number, op: string): Promise<PushResult> {
    if (!this.online) throw new NetworkError();
    const r = await asUser(this.uid, () =>
      pg.query<{ r: PushResult }>('select public.push_session($1::jsonb,$2,$3::uuid) r', [JSON.stringify(data), base, op])
    );
    return r.rows[0].r;
  }
  async pullSessions(since: number, limit: number): Promise<ServerSession[]> {
    if (!this.online) throw new NetworkError();
    return (await asUser(this.uid, () => pg.query<{ r: ServerSession[] }>('select public.pull_sessions($1,$2) r', [since, limit]))).rows[0].r;
  }
}

/** Même comportement que SupabaseMediaRemote : chaque accès respecte les règles RLS du compte. */
class PgMedia implements MediaRemote {
  online = true;
  schemaMissing = false;
  uploads = 0;
  constructor(private uid: string) {}
  private check() {
    if (!this.online) throw new NetworkError();
    if (this.schemaMissing) throw new SchemaMissingError();
  }
  async uploadFile(path: string, data: ArrayBuffer, _contentType?: string) {
    this.check();
    this.uploads++;
    await asUser(this.uid, () =>
      pg.query(
        `insert into storage.objects (bucket_id, name, size) values ('media', $1, $2)
         on conflict (bucket_id, name) do update set size = excluded.size`,
        [path, data.byteLength]
      )
    );
    files.set(path, data);
  }
  async removeFile(path: string) {
    this.check();
    const r = await asUser(this.uid, () => pg.query(`delete from storage.objects where bucket_id = 'media' and name = $1 returning name`, [path]));
    if (r.rows.length) files.delete(path);
  }
  async downloadFile(path: string) {
    this.check();
    const r = await asUser(this.uid, () => pg.query(`select name from storage.objects where bucket_id = 'media' and name = $1`, [path]));
    if (!r.rows.length || !files.has(path)) throw new Error('Object not found');
    return files.get(path)!;
  }
  async upsertMedia(row: MediaRow) {
    this.check();
    const r = await asUser(this.uid, () =>
      pg.query<MediaRow>(
        `insert into public.session_media (id, session_id, user_id, type, storage_path, mime_type, size_bytes,
           duration_seconds, transcription, ocr_text, created_at, deleted_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
         on conflict (id) do update set deleted_at = excluded.deleted_at, transcription = excluded.transcription,
           ocr_text = excluded.ocr_text
         returning *`,
        [row.id, row.session_id, row.user_id, row.type, row.storage_path, row.mime_type, row.size_bytes,
          row.duration_seconds, row.transcription, row.ocr_text, row.created_at, row.deleted_at]
      )
    );
    return { ...r.rows[0], server_seq: Number(r.rows[0].server_seq) };
  }
  async pullMedia(since: number, limit: number) {
    this.check();
    const r = await asUser(this.uid, () =>
      pg.query<MediaRow>('select * from public.session_media where server_seq > $1 order by server_seq limit $2', [since, limit])
    );
    return r.rows.map((x) => ({ ...x, server_seq: Number(x.server_seq), created_at: new Date(x.created_at).toISOString(), deleted_at: x.deleted_at ? new Date(x.deleted_at).toISOString() : null }));
  }
}

function device(name: string, uid = ALICE) {
  const db = new LocalDB(`${name}-${randomUUID()}`);
  const store = new SessionStore(db);
  const media = new MediaStore(db);
  const sessions = new PgSessions(uid);
  const remote = new PgMedia(uid);
  const engine = new SyncEngine(store, sessions, uid);
  const msync = new MediaSync(db, remote, uid);
  const syncAll = async () => {
    const r = await engine.sync();
    const m = await msync.sync();
    return { r, m };
  };
  return { db, store, media, sessions, remote, engine, msync, syncAll };
}

function session(extra: Partial<SessionData> = {}): SessionData {
  return {
    id: randomUUID(), device_type: 'velo', started_at: '2026-12-17T07:00:00.000Z', duration_seconds: 1200,
    program_name: 'Endurance', objective: null, rpe: 5, fatigue: 3, pain: 0, notes: null, recovery_note: null,
    is_demo: false, deleted_at: null, metrics: [], muscles: [], ...extra
  };
}

const bytes = (...xs: number[]) => new Uint8Array(xs).buffer;
const same = (a: ArrayBuffer | null, b: ArrayBuffer) => a != null && Buffer.from(a).equals(Buffer.from(b));

beforeAll(async () => {
  pg = new PGlite();
  await pg.exec(STUB);
  await pg.exec(readFileSync('supabase/migrations/0001_initial.sql', 'utf8'));
  await pg.exec(readFileSync('supabase/migrations/0002_media.sql', 'utf8'));
  // Rejouer la migration ne doit rien casser
  await pg.exec(readFileSync('supabase/migrations/0002_media.sql', 'utf8'));
  await pg.exec(`insert into auth.users (id) values ('${ALICE}'), ('${BOB}')`);
});

describe('Migration 0002', () => {
  it('crée un espace de stockage privé', async () => {
    const r = await pg.query<{ public: boolean }>(`select public from storage.buckets where id = 'media'`);
    expect(r.rows[0].public).toBe(false);
    const v = await pg.query<{ v: number }>('select public.schema_version() v');
    expect(v.rows[0].v).toBe(2);
  });
});

describe('Photo prise hors ligne sur le téléphone', () => {
  it('reste sur le téléphone, puis apparaît sur le PC une fois le réseau revenu', async () => {
    const phone = device('phone');
    const pc = device('pc');
    phone.sessions.online = false;
    phone.remote.online = false;

    const s = session();
    await phone.store.save(ALICE, s);
    const photo = bytes(0xff, 0xd8, 0xff, 1, 2, 3, 4);
    const m = await phone.media.add(ALICE, s.id, { type: 'photo', mime_type: 'image/jpeg', data: photo, ocr_text: 'DIST 5.2 km' });
    expect(m.storage_path).toBe(`${ALICE}/${s.id}/${m.id}.jpg`);

    const off = await phone.syncAll();
    expect(off.m.offline).toBe(true);
    expect((await phone.media.get(m.id))!.sync_state).toBe('pending');

    phone.sessions.online = true;
    phone.remote.online = true;
    const on = await phone.syncAll();
    expect(on.m.uploaded).toBe(1);
    expect((await phone.media.get(m.id))!.sync_state).toBe('synced');

    await pc.syncAll();
    const onPc = await pc.media.forSession(ALICE, s.id);
    expect(onPc).toHaveLength(1);
    expect(onPc[0].ocr_text).toBe('DIST 5.2 km');
    expect(onPc[0].data).toBeNull(); // téléchargé seulement à l'affichage
    const got = await pc.msync.ensureData(m.id);
    expect(same(got, photo)).toBe(true);
    expect(same((await pc.media.get(m.id))!.data, photo)).toBe(true);
  });

  it("attend que la séance soit sur le serveur avant d'envoyer la photo", async () => {
    const phone = device('phone');
    phone.sessions.online = false; // la séance ne part pas…
    const s = session();
    await phone.store.save(ALICE, s);
    await phone.media.add(ALICE, s.id, { type: 'audio', mime_type: 'audio/webm;codecs=opus', data: bytes(1, 2), duration_seconds: 4 });
    await phone.engine.sync();
    const r = await phone.msync.sync(); // …mais le stockage, lui, répond
    expect(r.waiting).toBe(1);
    expect(r.uploaded).toBe(0);
    phone.sessions.online = true;
    const r2 = await phone.syncAll();
    expect(r2.m.uploaded).toBe(1);
  });
});

describe('Sans doublon', () => {
  it("renvoyer après une coupure ne crée ni deuxième ligne ni deuxième fichier", async () => {
    const phone = device('phone');
    const s = session();
    await phone.store.save(ALICE, s);
    await phone.engine.sync();
    const m = await phone.media.add(ALICE, s.id, { type: 'photo', mime_type: 'image/jpeg', data: bytes(9, 9, 9) });
    // Le fichier part, puis le réseau tombe avant l'enregistrement de la ligne
    const orig = phone.remote.upsertMedia.bind(phone.remote);
    phone.remote.upsertMedia = async () => {
      throw new NetworkError();
    };
    expect((await phone.msync.sync()).offline).toBe(true);
    phone.remote.upsertMedia = orig;
    await phone.msync.sync();
    await phone.msync.sync();
    const n = await pg.query<{ n: number }>('select count(*)::int n from public.session_media where id = $1', [m.id]);
    expect(n.rows[0].n).toBe(1);
    const o = await pg.query<{ n: number }>(`select count(*)::int n from storage.objects where name like $1`, [`%${m.id}%`]);
    expect(o.rows[0].n).toBe(1);
    expect(phone.remote.uploads).toBe(1); // fichier déjà marqué envoyé : pas de renvoi
  });
});

describe('Suppression', () => {
  it("une photo supprimée sur le PC disparaît du téléphone et le fichier est retiré du serveur", async () => {
    const phone = device('phone');
    const pc = device('pc');
    const s = session();
    await phone.store.save(ALICE, s);
    const m = await phone.media.add(ALICE, s.id, { type: 'photo', mime_type: 'image/jpeg', data: bytes(5, 5) });
    await phone.syncAll();
    await pc.syncAll();
    expect(await pc.media.forSession(ALICE, s.id)).toHaveLength(1);

    await pc.media.remove(ALICE, m.id);
    expect(await pc.media.forSession(ALICE, s.id)).toHaveLength(0);
    await pc.syncAll();
    expect(files.has(m.storage_path)).toBe(false);

    await phone.syncAll();
    expect(await phone.media.forSession(ALICE, s.id)).toHaveLength(0);
    expect((await phone.media.get(m.id))!.data).toBeNull();
  });
});

describe('Isolation des comptes', () => {
  it("Bob ne voit ni les lignes ni les fichiers d'Alice, et ne peut rien écrire dans son dossier", async () => {
    const alice = device('alice');
    const s = session();
    await alice.store.save(ALICE, s);
    const m = await alice.media.add(ALICE, s.id, { type: 'photo', mime_type: 'image/jpeg', data: bytes(7) });
    await alice.syncAll();

    const bob = device('bob', BOB);
    await bob.syncAll();
    expect(await bob.db.media.count()).toBe(0);
    await expect(bob.remote.downloadFile(m.storage_path)).rejects.toThrow();

    // Écrire un fichier dans le dossier d'Alice
    await expect(bob.remote.uploadFile(`${ALICE}/${s.id}/pirate.jpg`, bytes(1), 'image/jpeg')).rejects.toThrow();
    // Supprimer le fichier d'Alice : aucun effet
    await bob.remote.removeFile(m.storage_path);
    expect(files.has(m.storage_path)).toBe(true);
    // Rattacher un média à la séance d'Alice, ou ranger son fichier chez Alice
    await expect(
      bob.remote.upsertMedia({ id: randomUUID(), session_id: s.id, user_id: BOB, type: 'photo', storage_path: `${BOB}/${s.id}/x.jpg`, mime_type: 'image/jpeg', size_bytes: 1, duration_seconds: null, transcription: null, ocr_text: null, created_at: new Date().toISOString(), deleted_at: null })
    ).rejects.toThrow();
    const sb = session();
    await bob.store.save(BOB, sb);
    await bob.engine.sync();
    await expect(
      bob.remote.upsertMedia({ id: randomUUID(), session_id: sb.id, user_id: BOB, type: 'photo', storage_path: `${ALICE}/${sb.id}/x.jpg`, mime_type: 'image/jpeg', size_bytes: 1, duration_seconds: null, transcription: null, ocr_text: null, created_at: new Date().toISOString(), deleted_at: null })
    ).rejects.toThrow();
    // Modifier le média d'Alice via son identifiant
    await expect(
      bob.remote.upsertMedia({ ...(await alice.media.get(m.id))!, user_id: BOB, storage_path: `${BOB}/${sb.id}/y.jpg`, session_id: sb.id, deleted_at: new Date().toISOString() })
    ).rejects.toThrow();
    const still = await pg.query<{ d: string | null }>('select deleted_at d from public.session_media where id = $1', [m.id]);
    expect(still.rows[0].d).toBeNull();
  });
});

describe('Serveur pas encore mis à jour', () => {
  it('les séances se synchronisent quand même ; les médias attendent sur l’appareil', async () => {
    const phone = device('phone');
    phone.remote.schemaMissing = true;
    const s = session();
    await phone.store.save(ALICE, s);
    await phone.media.add(ALICE, s.id, { type: 'photo', mime_type: 'image/jpeg', data: bytes(3) });
    const { r, m } = await phone.syncAll();
    expect(r.pushed).toBe(1);
    expect(r.errors).toHaveLength(0);
    expect(m.schemaMissing).toBe(true);
    expect(await phone.media.pendingCount(ALICE)).toBe(1);
  });
});

describe('Mode sans compte puis connexion', () => {
  it('les photos prises sans compte sont rattachées au compte et rangées dans son dossier', async () => {
    const d = device('local');
    const s = session();
    await d.store.save('local', s);
    const m = await d.media.add('local', s.id, { type: 'photo', mime_type: 'image/png', data: bytes(1, 1) });
    await d.store.adoptLocalSessions('local', ALICE);
    const after = (await d.media.get(m.id))!;
    expect(after.user_id).toBe(ALICE);
    expect(after.storage_path.startsWith(`${ALICE}/`)).toBe(true);
    const { m: rep } = await d.syncAll();
    expect(rep.uploaded).toBe(1);
  });
});
