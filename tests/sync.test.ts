/**
 * Tests de bout en bout de la synchronisation :
 * deux appareils (téléphone, PC) avec chacun leur IndexedDB, un vrai PostgreSQL (PGlite)
 * avec la migration Supabase, et des coupures réseau simulées.
 * Ces scénarios correspondent aux critères d'acceptation 1 à 5 de la phase 1.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeAll } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { LocalDB, SessionStore } from '../src/db/local';
import { SyncEngine, resolveConflict } from '../src/sync/engine';
import { NetworkError, type PushResult, type RemoteProvider, type ServerSession, type SessionData } from '../src/lib/types';

const USER = '33333333-3333-4333-8333-333333333333';
const OTHER = '44444444-4444-4444-8444-444444444444';
let pg: PGlite;

/** Fournisseur distant branché sur PGlite, avec un interrupteur « réseau ». */
class PgProvider implements RemoteProvider {
  online = true;
  pushCalls = 0;
  loseNextResponse = false;
  constructor(private uid: string) {}
  private async asUser<T>(fn: () => Promise<T>) {
    if (!this.online) throw new NetworkError();
    await pg.exec(`reset role; select set_config('request.jwt.claim.sub', '${this.uid}', false); set role authenticated;`);
    try {
      return await fn();
    } finally {
      await pg.exec('reset role');
    }
  }
  async pushSession(data: SessionData, base: number, op: string): Promise<PushResult> {
    this.pushCalls++;
    const r = await this.asUser(() =>
      pg.query<{ r: PushResult }>('select public.push_session($1::jsonb,$2,$3::uuid) r', [JSON.stringify(data), base, op])
    );
    if (this.loseNextResponse) {
      this.loseNextResponse = false;
      throw new NetworkError('réponse perdue');
    }
    return r.rows[0].r;
  }
  async pullSessions(since: number, limit: number): Promise<ServerSession[]> {
    const r = await this.asUser(() => pg.query<{ r: ServerSession[] }>('select public.pull_sessions($1,$2) r', [since, limit]));
    return r.rows[0].r;
  }
}

function device(name: string, uid = USER) {
  const db = new LocalDB(`${name}-${randomUUID()}`);
  const store = new SessionStore(db);
  const remote = new PgProvider(uid);
  const engine = new SyncEngine(store, remote, uid);
  return { db, store, remote, engine };
}

function session(extra: Partial<SessionData> = {}): SessionData {
  return {
    id: randomUUID(),
    device_type: 'compex_sp8',
    started_at: new Date('2026-12-13T07:30:00Z').toISOString(),
    duration_seconds: 1800,
    program_name: 'Endurance',
    objective: 'Reprise progressive',
    rpe: 5,
    fatigue: 4,
    pain: 0,
    notes: null,
    recovery_note: null,
    is_demo: false,
    deleted_at: null,
    metrics: [
      { metric_key: 'intensite', value_numeric: 35, value_text: null, unit: 'niveau', channel_or_electrode: 'Canal 1', source: 'manual', confirmed: true },
      { metric_key: 'intensite', value_numeric: 37, value_text: null, unit: 'niveau', channel_or_electrode: 'Canal 2', source: 'manual', confirmed: true }
    ],
    muscles: [{ muscle_code: 'quadriceps', relation: 'direct', confidence: null }],
    ...extra
  };
}

const serverCount = async (id: string) =>
  (await pg.query<{ n: number }>('select count(*)::int n from public.sessions where id = $1', [id])).rows[0].n;

beforeAll(async () => {
  pg = new PGlite();
  await pg.exec(`
    create role anon nologin; create role authenticated nologin;
    create schema auth; grant usage on schema auth to authenticated, anon; grant usage on schema public to authenticated, anon;
    create table auth.users (id uuid primary key, email text);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant execute on function auth.uid() to authenticated, anon;`);
  await pg.exec(readFileSync('supabase/migrations/0001_initial.sql', 'utf8'));
  await pg.exec(`insert into auth.users (id) values ('${USER}'), ('${OTHER}')`);
});

describe('Critère 1 : séance créée hors ligne, retrouvée après fermeture/réouverture', () => {
  it('la séance survit à la fermeture de la base locale', async () => {
    const phone = device('phone');
    phone.remote.online = false;
    const s = session();
    await phone.store.save(USER, s);
    const r = await phone.engine.sync();
    expect(r.offline).toBe(true);
    const name = phone.db.name;
    phone.db.close();
    // « Réouverture de l'application »
    const reopened = new SessionStore(new LocalDB(name));
    const list = await reopened.list(USER);
    expect(list.map((x) => x.id)).toContain(s.id);
    expect(list.find((x) => x.id === s.id)!.sync_state).toBe('pending');
  });
});

describe('Critères 2 et 3 : synchronisation unique, visible sur le PC', () => {
  it('au retour du réseau, la séance est envoyée une seule fois et apparaît sur le PC', async () => {
    const phone = device('phone');
    const pc = device('pc');
    phone.remote.online = false;
    const s = session({ notes: 'créée sans réseau' });
    await phone.store.save(USER, s);
    await phone.engine.sync();
    expect(await serverCount(s.id)).toBe(0);

    phone.remote.online = true;
    const r = await phone.engine.sync();
    expect(r.errors).toEqual([]);
    expect(await serverCount(s.id)).toBe(1);
    // Synchronisations répétées : pas de nouvel envoi, pas de doublon
    const calls = phone.remote.pushCalls;
    await phone.engine.sync();
    await phone.engine.sync();
    expect(phone.remote.pushCalls).toBe(calls);
    expect(await serverCount(s.id)).toBe(1);
    expect((await phone.store.get(s.id))!.sync_state).toBe('synced');

    // Le PC était « éteint » : il démarre ensuite et récupère la séance
    await pc.engine.sync();
    const onPc = await pc.store.get(s.id);
    expect(onPc?.data.notes).toBe('créée sans réseau');
    expect(onPc?.data.metrics).toHaveLength(2);
  });

  it('une réponse serveur perdue ne crée pas de doublon (idempotence)', async () => {
    const phone = device('phone');
    const s = session();
    await phone.store.save(USER, s);
    phone.remote.loseNextResponse = true;
    const r1 = await phone.engine.sync();
    expect(r1.offline).toBe(true);
    expect(await serverCount(s.id)).toBe(1);
    await phone.engine.sync();
    expect(await serverCount(s.id)).toBe(1);
    const rec = await phone.store.get(s.id);
    expect(rec!.sync_state).toBe('synced');
    expect(rec!.base!.version).toBe(1);
  });

  it('réponse perdue puis nouvelle modification : fusion automatique sans faux conflit', async () => {
    const phone = device('phone');
    const s = session();
    await phone.store.save(USER, s);
    await phone.engine.sync();
    await phone.store.save(USER, { ...s, rpe: 7 });
    phone.remote.loseNextResponse = true;
    await phone.engine.sync(); // appliqué côté serveur (v2) mais réponse perdue
    await phone.store.save(USER, { ...s, rpe: 7, notes: 'ajout' });
    const r = await phone.engine.sync();
    expect(r.conflicts).toBe(0);
    const rec = await phone.store.get(s.id);
    expect(rec!.sync_state).toBe('synced');
    expect(rec!.data.notes).toBe('ajout');
    expect(rec!.base!.version).toBe(3);
  });
});

describe('Critère 4 : modification retrouvée sur les deux appareils', () => {
  it('modification sur le PC visible sur le téléphone, et inversement', async () => {
    const phone = device('phone');
    const pc = device('pc');
    const s = session();
    await phone.store.save(USER, s);
    await phone.engine.sync();
    await pc.engine.sync();

    const onPc = (await pc.store.get(s.id))!;
    await pc.store.save(USER, { ...onPc.data, program_name: 'Force' });
    await pc.engine.sync();
    await phone.engine.sync();
    expect((await phone.store.get(s.id))!.data.program_name).toBe('Force');

    const onPhone = (await phone.store.get(s.id))!;
    await phone.store.save(USER, { ...onPhone.data, pain: 2 });
    await phone.engine.sync();
    await pc.engine.sync();
    expect((await pc.store.get(s.id))!.data.pain).toBe(2);
  });

  it('éditions concurrentes de champs différents : fusion automatique', async () => {
    const phone = device('phone');
    const pc = device('pc');
    const s = session();
    await phone.store.save(USER, s);
    await phone.engine.sync();
    await pc.engine.sync();

    phone.remote.online = false;
    await phone.store.save(USER, { ...s, notes: 'note téléphone' });
    const pcData = (await pc.store.get(s.id))!.data;
    await pc.store.save(USER, { ...pcData, rpe: 8 });
    await pc.engine.sync();

    phone.remote.online = true;
    const r = await phone.engine.sync();
    expect(r.conflicts).toBe(0);
    await pc.engine.sync();
    for (const d of [phone, pc]) {
      const rec = (await d.store.get(s.id))!;
      expect(rec.data.notes).toBe('note téléphone');
      expect(rec.data.rpe).toBe(8);
      expect(rec.sync_state).toBe('synced');
    }
  });

  it('éditions concurrentes du même champ : conflit signalé, rien d’écrasé, puis résolution', async () => {
    const phone = device('phone');
    const pc = device('pc');
    const s = session();
    await phone.store.save(USER, s);
    await phone.engine.sync();
    await pc.engine.sync();

    phone.remote.online = false;
    await phone.store.save(USER, { ...s, notes: 'version téléphone' });
    const pcData = (await pc.store.get(s.id))!.data;
    await pc.store.save(USER, { ...pcData, notes: 'version PC' });
    await pc.engine.sync();

    phone.remote.online = true;
    const r = await phone.engine.sync();
    expect(r.conflicts).toBe(1);
    const rec = (await phone.store.get(s.id))!;
    expect(rec.sync_state).toBe('conflict');
    expect(rec.conflict!.fields).toEqual(['notes']);
    expect(rec.data.notes).toBe('version téléphone'); // rien perdu localement
    const server = await pg.query<{ notes: string }>('select notes from public.sessions where id=$1', [s.id]);
    expect(server.rows[0].notes).toBe('version PC'); // rien écrasé côté serveur

    await resolveConflict(phone.store, s.id, { notes: 'local' });
    await phone.engine.sync();
    await pc.engine.sync();
    expect((await pc.store.get(s.id))!.data.notes).toBe('version téléphone');
    expect((await phone.store.get(s.id))!.sync_state).toBe('synced');
  });

  it('la suppression se propage', async () => {
    const phone = device('phone');
    const pc = device('pc');
    const s = session();
    await phone.store.save(USER, s);
    await phone.engine.sync();
    await pc.engine.sync();
    await pc.store.remove(USER, s.id);
    await pc.engine.sync();
    await phone.engine.sync();
    expect(await phone.store.list(USER)).not.toContainEqual(expect.objectContaining({ id: s.id }));
  });
});

describe('Critère 5 : un autre compte ne voit rien', () => {
  it("l'appareil d'un autre compte ne reçoit pas les séances", async () => {
    const phone = device('phone');
    const s = session({ notes: 'confidentiel' });
    await phone.store.save(USER, s);
    await phone.engine.sync();
    const intruder = device('intrus', OTHER);
    await intruder.engine.sync();
    expect(await intruder.store.get(s.id)).toBeUndefined();
  });
});
