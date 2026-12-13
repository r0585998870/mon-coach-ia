/**
 * Tests de la migration SQL et des règles d'accès (RLS) sur un vrai moteur PostgreSQL
 * (PGlite = PostgreSQL compilé en WebAssembly). On simule le schéma "auth" de Supabase.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';

const SUPABASE_STUB = `
  create role anon nologin;
  create role authenticated nologin;
  create schema auth;
  grant usage on schema auth to authenticated, anon;
  grant usage on schema public to authenticated, anon;
  create table auth.users (id uuid primary key, email text);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant execute on function auth.uid() to authenticated, anon;
`;

let db: PGlite;

async function as<T>(user: string | null, fn: () => Promise<T>): Promise<T> {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${user ?? ''}', false);`);
  await db.exec(user ? 'set role authenticated' : 'set role anon');
  try {
    return await fn();
  } finally {
    await db.exec('reset role');
  }
}

async function push(session: object, base: number, op = randomUUID()) {
  const r = await db.query<{ r: any }>('select public.push_session($1::jsonb, $2, $3::uuid) as r', [
    JSON.stringify(session),
    base,
    op
  ]);
  return r.rows[0].r;
}

function newSession(extra: object = {}) {
  return {
    id: randomUUID(),
    device_type: 'compex_sp8',
    started_at: '2026-12-13T08:00:00Z',
    duration_seconds: 1500,
    program_name: 'Endurance',
    rpe: 6,
    metrics: [
      { metric_key: 'intensite', value_numeric: 42, unit: 'mA', channel_or_electrode: 'canal 1', source: 'manual', confirmed: true }
    ],
    muscles: [{ muscle_code: 'quadriceps', relation: 'direct' }],
    ...extra
  };
}

beforeAll(async () => {
  db = new PGlite();
  await db.exec(SUPABASE_STUB);
  await db.exec(readFileSync('supabase/migrations/0001_initial.sql', 'utf8'));
  await db.exec(`insert into auth.users (id, email) values ('${ALICE}', 'a@test'), ('${BOB}', 'b@test');`);
});

describe('migration et profils', () => {
  it('crée automatiquement un profil pour chaque compte', async () => {
    const r = await db.query<{ n: number }>('select count(*)::int as n from public.profiles');
    expect(r.rows[0].n).toBe(2);
  });
});

describe('push_session', () => {
  it('insère puis met à jour avec versions croissantes', async () => {
    await as(ALICE, async () => {
      const s = newSession();
      const r1 = await push(s, 0);
      expect(r1.status).toBe('ok');
      expect(r1.row.version).toBe(1);
      expect(r1.row.metrics).toHaveLength(1);
      const r2 = await push({ ...s, rpe: 8 }, 1);
      expect(r2.status).toBe('ok');
      expect(r2.row.version).toBe(2);
      expect(r2.row.rpe).toBe(8);
      expect(r2.row.server_seq).toBeGreaterThan(r1.row.server_seq);
    });
  });

  it('est idempotente : rejouer la même opération ne crée pas de doublon', async () => {
    await as(ALICE, async () => {
      const s = newSession();
      const op = randomUUID();
      const a = await push(s, 0, op);
      const b = await push(s, 0, op); // ex. réponse perdue, le client renvoie
      expect(a.status).toBe('ok');
      expect(b.status).toBe('ok');
      expect(b.replayed).toBe(true);
      const n = await db.query<{ n: number }>('select count(*)::int as n from public.sessions where id = $1', [s.id]);
      expect(n.rows[0].n).toBe(1);
      expect(b.row.version).toBe(1);
    });
  });

  it("signale un conflit au lieu d'écraser une version plus récente", async () => {
    await as(ALICE, async () => {
      const s = newSession();
      await push(s, 0);
      await push({ ...s, notes: 'modif téléphone' }, 1); // version 2
      const r = await push({ ...s, notes: 'modif PC' }, 1); // basée sur la version 1
      expect(r.status).toBe('conflict');
      expect(r.row.notes).toBe('modif téléphone');
      expect(r.row.version).toBe(2);
    });
  });

  it('garde un historique des corrections', async () => {
    await as(ALICE, async () => {
      const s = newSession();
      await push(s, 0);
      await push({ ...s, program_name: 'Force' }, 1);
      const r = await db.query<{ snapshot: any }>('select snapshot from public.session_revisions where session_id = $1', [s.id]);
      expect(r.rows).toHaveLength(1);
      expect(r.rows[0].snapshot.program_name).toBe('Endurance');
    });
  });

  it('suppression logique synchronisée', async () => {
    await as(ALICE, async () => {
      const s = newSession();
      await push(s, 0);
      const r = await push({ ...s, deleted_at: '2026-12-13T10:00:00Z' }, 1);
      expect(r.row.deleted_at).not.toBeNull();
    });
  });

  it('refuse un utilisateur non connecté', async () => {
    await expect(as(null, () => push(newSession(), 0))).rejects.toThrow();
  });
});

describe('isolation entre comptes (accès croisé)', () => {
  it("Bob ne voit pas les séances d'Alice", async () => {
    const id = await as(ALICE, async () => {
      const s = newSession({ notes: 'privé' });
      await push(s, 0);
      return s.id;
    });
    await as(BOB, async () => {
      const r = await db.query('select * from public.sessions where id = $1', [id]);
      expect(r.rows).toHaveLength(0);
      const m = await db.query('select * from public.session_metrics where session_id = $1', [id]);
      expect(m.rows).toHaveLength(0);
      const pulled = await db.query<{ r: any[] }>('select public.pull_sessions(0, 500) as r');
      expect(pulled.rows[0].r.find((x: any) => x.id === id)).toBeUndefined();
    });
  });

  it("Bob ne peut ni modifier ni écraser une séance d'Alice", async () => {
    const s = newSession();
    await as(ALICE, () => push(s, 0));
    await as(BOB, async () => {
      await expect(push({ ...s, notes: 'piraté' }, 1)).rejects.toThrow();
      await expect(push({ ...s, notes: 'piraté' }, 0)).rejects.toThrow();
      const upd = await db.query('update public.sessions set notes = $2 where id = $1', [s.id, 'piraté']);
      expect(upd.affectedRows ?? 0).toBe(0);
      await expect(
        db.query(`insert into public.session_metrics (session_id, user_id, metric_key) values ($1, $2, 'x')`, [s.id, BOB])
      ).rejects.toThrow();
      await expect(
        db.query(`insert into public.session_metrics (session_id, user_id, metric_key) values ($1, $2, 'x')`, [s.id, ALICE])
      ).rejects.toThrow();
    });
    await as(ALICE, async () => {
      const r = await db.query<{ notes: string | null }>('select notes from public.sessions where id = $1', [s.id]);
      expect(r.rows[0].notes).not.toBe('piraté');
    });
  });

  it("un visiteur anonyme n'a accès à rien", async () => {
    await as(null, async () => {
      await expect(db.query('select * from public.sessions')).rejects.toThrow();
    });
  });

  it("l'utilisateur ne peut pas écrire lui-même dans le journal IA", async () => {
    await as(ALICE, async () => {
      await expect(
        db.query(`insert into public.ai_usage (user_id, operation, model, status) values ($1, 'x', 'y', 'ok')`, [ALICE])
      ).rejects.toThrow();
    });
  });
});

describe('pull_sessions', () => {
  it('renvoie uniquement les séances après le curseur, dans l’ordre', async () => {
    await as(ALICE, async () => {
      const all = (await db.query<{ r: any[] }>('select public.pull_sessions(0, 500) as r')).rows[0].r;
      expect(all.length).toBeGreaterThan(0);
      const seqs = all.map((x) => x.server_seq);
      expect([...seqs].sort((a, b) => a - b)).toEqual(seqs);
      const last = seqs[seqs.length - 1];
      const after = (await db.query<{ r: any[] }>('select public.pull_sessions($1, 500) as r', [last])).rows[0].r;
      expect(after).toHaveLength(0);
    });
  });
});
