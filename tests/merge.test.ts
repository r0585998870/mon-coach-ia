import { describe, it, expect } from 'vitest';
import { normalize, threeWayMerge, sameContent } from '../src/sync/merge';

const base = normalize({
  id: 'a',
  device_type: 'velo',
  started_at: '2026-12-13T08:00:00Z',
  duration_seconds: 1200,
  rpe: 5,
  notes: 'x',
  metrics: [{ metric_key: 'distance', value_numeric: 8, unit: 'km' } as any]
});

describe('normalize', () => {
  it('rend comparables les formats serveur et client', () => {
    const server = normalize({ ...base, started_at: '2026-12-13T08:00:00+00:00', notes: 'x', metrics: [{ id: 'zzz', metric_key: 'distance', value_numeric: '8', unit: 'km' } as any] });
    expect(sameContent(base, server)).toBe(true);
  });
  it('traite chaîne vide comme absence de valeur', () => {
    expect(normalize({ id: 'b', notes: '' }).notes).toBeNull();
  });
});

describe('threeWayMerge', () => {
  it('garde les modifications de chaque côté', () => {
    const { merged, conflicts } = threeWayMerge(base, { ...base, rpe: 7 }, { ...base, notes: 'y' });
    expect(conflicts).toEqual([]);
    expect(merged.rpe).toBe(7);
    expect(merged.notes).toBe('y');
  });
  it('même modification des deux côtés = pas de conflit', () => {
    expect(threeWayMerge(base, { ...base, rpe: 9 }, { ...base, rpe: 9 }).conflicts).toEqual([]);
  });
  it('modifications différentes du même champ = conflit', () => {
    expect(threeWayMerge(base, { ...base, rpe: 6 }, { ...base, rpe: 8 }).conflicts).toEqual(['rpe']);
  });
  it('sans base connue, toute différence est un conflit', () => {
    expect(threeWayMerge(null, { ...base, rpe: 6 }, base).conflicts).toEqual(['rpe']);
  });
});
