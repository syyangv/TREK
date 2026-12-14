/**
 * The fork's v4.2.1 install (its positional runner's schema_version 209) boots on
 * this release, and the three fork invariants it already held survive the move
 * onto the MikroORM migration list:
 *
 *   1. a to-do's planned start date (`todo_items.start_date`),
 *   2. a journey entry's Google place type (`journey_entries.location_type`),
 *   3. the booking ↔ day-stop link: the dated booking that already had its stop
 *      keeps it (no duplicate), and the dated booking without one gets a stop
 *      appended and bound.
 *
 * The fixture is `tests/fixtures/legacy/legacy-v209.sql`, built by the v4.2.1
 * runner itself (see the file's header). It is deliberately not the shared
 * `describeLegacyUpgrade` suite: that suite asserts rows its own fixtures seed
 * (assignment times, a booked night), which a fork install does not carry.
 */
import { buildApp } from '../../src/bootstrap';
import { db as legacyDb } from '../../src/db/database';
import type { INestApplication } from '@nestjs/common';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/db/database', async () => {
  const { buildDbMock } = await import('../helpers/db-mock');
  const { openLegacyFixture } = await import('../helpers/legacy-fixture');
  return buildDbMock(openLegacyFixture('legacy-v209'));
});

describe('a fork v4.2.1 install (schema_version 209) upgrades onto v5.3.0', () => {
  let app: INestApplication;
  const logged: string[] = [];

  beforeAll(async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(' '));
    });
    try {
      app = await buildApp();
    } finally {
      logSpy.mockRestore();
    }
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    legacyDb.close();
  });

  it('LEGACYUP-FORK-209-001: baselines the fork chain at 209 and applies the rest, in order', () => {
    expect(logged.some((line) => line.includes('Legacy install at schema_version 209'))).toBe(true);
    expect(logged.some((line) => line.startsWith('[DB] Applying '))).toBe(true);
    const marker = legacyDb.prepare('SELECT version FROM schema_version').get() as { version: number };
    expect(marker.version).toBe(209);
    const recorded = legacyDb.prepare('SELECT COUNT(*) AS c FROM mikro_orm_migrations').get() as { c: number };
    expect(recorded.c).toBeGreaterThan(0);
  });

  it('LEGACYUP-FORK-209-002: keeps the to-do start date the fork wrote', () => {
    expect(legacyDb.prepare('SELECT id, name, start_date, due_date FROM todo_items WHERE id = 1').get()).toEqual({
      id: 1,
      name: 'Pack for Paris',
      start_date: '2026-04-30',
      due_date: '2026-05-01',
    });
  });

  it('LEGACYUP-FORK-209-003: keeps the journey entry and its place type', () => {
    expect(
      legacyDb.prepare('SELECT id, title, location_type, location_name FROM journey_entries WHERE id = 1').get(),
    ).toEqual({
      id: 1,
      title: 'Eiffel Tower',
      location_type: 'tourist_attraction',
      location_name: 'Eiffel Tower',
    });
  });

  it('LEGACYUP-FORK-209-004: the booking repair binds the undated stop once and never doubles the existing one', () => {
    const bookings = legacyDb
      .prepare('SELECT id, day_id, place_id, assignment_id FROM reservations ORDER BY id')
      .all() as Array<{ id: number; day_id: number; place_id: number; assignment_id: number | null }>;

    // Booking 2 already pointed at stop 1 on day 1: unchanged.
    expect(bookings[1]).toMatchObject({ id: 2, day_id: 1, place_id: 1, assignment_id: 1 });

    // Booking 1 had no stop: one was appended on its own day and bound to it.
    expect(bookings[0]).toMatchObject({ id: 1, day_id: 2, place_id: 2 });
    expect(bookings[0].assignment_id).not.toBeNull();

    const stopsOnDay2 = legacyDb
      .prepare('SELECT id, place_id FROM day_assignments WHERE day_id = 2 ORDER BY place_id')
      .all() as Array<{ id: number; place_id: number }>;
    expect(stopsOnDay2.filter((stop) => stop.place_id === 2)).toHaveLength(1);
    expect(bookings[0].assignment_id).toBe(stopsOnDay2.find((stop) => stop.place_id === 2)!.id);

    // Day 1 still holds only its original stop.
    const stopsOnDay1 = legacyDb.prepare('SELECT place_id FROM day_assignments WHERE day_id = 1').all() as Array<{
      place_id: number;
    }>;
    expect(stopsOnDay1.map((stop) => stop.place_id)).toEqual([1]);
  });

  it('LEGACYUP-FORK-209-005: the user’s trips, days, places and bookings are all still there', () => {
    const count = (table: string) => (legacyDb.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number }).c;
    expect(count('trips')).toBe(1);
    expect(count('days')).toBe(2);
    expect(count('places')).toBe(2);
    expect(count('reservations')).toBe(2);
    expect(count('todo_items')).toBe(1);
    expect(count('journey_entries')).toBe(1);
  });

  it('LEGACYUP-FORK-209-006: the upstream steps the fork never ran (206–209) are applied, not baselined away', () => {
    const placeColumns = (
      legacyDb.prepare("SELECT name FROM pragma_table_info('places')").all() as Array<{ name: string }>
    ).map((column) => column.name);
    expect(placeColumns).toContain('stop_type');
    for (const table of ['place_shadow_picks', 'roadtrip_vias', 'roadtrip_day_tracks']) {
      const exists = legacyDb
        .prepare("SELECT COUNT(*) AS c FROM sqlite_master WHERE type = 'table' AND name = ?")
        .get(table) as { c: number };
      expect(exists.c, table).toBe(1);
    }
  });
});
