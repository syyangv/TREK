/**
 * `Migration20200101046710_a_booking_links_the_day_stop_it_creates` — the fork's
 * booking-place stop repair, ported onto the MikroORM migration list.
 *
 * Before the booking dialog learned to create a day stop, a dated booking could
 * be saved with only `reservations.place_id`. The upgrade must reuse an existing
 * same-day stop or append one and bind the booking, normalize links that point
 * at a stop on another day/place, and drop a link whose stop belongs to another
 * trip. Undated bookings and hotels are left alone.
 */
import { createMigrationOrm, migrateTo, pendingNames, rawExec, rawQuery } from '../../helpers/migration-step';
import type { MikroORM } from '@mikro-orm/sqlite';

import { afterEach, describe, expect, it } from 'vitest';

const TARGET = 'Migration20200101046710_a_booking_links_the_day_stop_it_creates';

let orm: MikroORM | undefined;

async function ormBeforeTarget(): Promise<MikroORM> {
  const o = await createMigrationOrm();
  const names = await pendingNames(o);
  const index = names.indexOf(TARGET);
  expect(index).toBeGreaterThan(0);
  await migrateTo(o, names[index - 1]);
  orm = o;
  return o;
}

/** The rows the repair reads: one trip, two days, three places, one existing stop. */
async function seed(): Promise<void> {
  await rawExec(orm!, `INSERT INTO users (id, username, email, password_hash) VALUES (1, 'u', 'u@example.test', 'x')`);
  await rawExec(orm!, `INSERT INTO trips (id, user_id, title) VALUES (1, 1, 'San Francisco'), (2, 1, 'Other trip')`);
  await rawExec(
    orm!,
    `INSERT INTO days (id, trip_id, day_number, date) VALUES (7, 1, 7, '2026-08-28'), (9, 1, 9, '2026-08-30'), (11, 2, 1, '2026-09-01')`,
  );
  await rawExec(
    orm!,
    `INSERT INTO places (id, trip_id, name, lat, lng) VALUES
       (24, 1, 'Tennis Courts', 37.751, -122.469),
       (25, 1, 'Lafayette Park', 37.792, -122.426),
       (26, 1, 'Existing stop', 37.78, -122.44),
       (27, 2, 'Foreign place', 37.7, -122.4)`,
  );
  // A pre-existing stop proves the repair appends rather than disturbing order.
  await rawExec(orm!, `INSERT INTO day_assignments (id, day_id, place_id, order_index) VALUES (1, 7, 26, 0)`);
  // The stop a cross-trip link points at.
  await rawExec(orm!, `INSERT INTO day_assignments (id, day_id, place_id, order_index) VALUES (2, 11, 27, 0)`);
}

const reservation = (id: number) =>
  rawQuery<{ id: number; assignment_id: number | null; place_id: number | null; day_id: number | null }>(
    orm!,
    'SELECT id, assignment_id, place_id, day_id FROM reservations WHERE id = ?',
    [id],
  );

const assignmentsForDay = (dayId: number) =>
  rawQuery<{ id: number; place_id: number; order_index: number }>(
    orm!,
    'SELECT id, place_id, order_index FROM day_assignments WHERE day_id = ? ORDER BY id',
    [dayId],
  );

afterEach(async () => {
  await orm?.close(true);
  orm = undefined;
});

describe('the fork booking/day-stop repair migration', () => {
  it('appends a stop for a dated place-linked booking and binds it', async () => {
    await ormBeforeTarget();
    await seed();
    await rawExec(
      orm!,
      `INSERT INTO reservations (id, trip_id, title, status, type, day_id, place_id, assignment_id)
       VALUES (1, 1, 'Tennis', 'confirmed', 'activity', 7, 24, NULL)`,
    );
    await migrateTo(orm!, TARGET);

    const [row] = await reservation(1);
    expect(row.assignment_id).not.toBeNull();
    expect(row.place_id).toBe(24);
    expect(row.day_id).toBe(7);

    const stops = await assignmentsForDay(7);
    expect(stops.map((s) => s.place_id)).toEqual([26, 24]);
    // The existing stop keeps index 0; the appended one follows it.
    expect(stops[0].order_index).toBe(0);
    expect(stops[1].order_index).toBe(1);
  });

  it('reuses an existing same-day stop instead of duplicating it', async () => {
    await ormBeforeTarget();
    await seed();
    await rawExec(
      orm!,
      `INSERT INTO reservations (id, trip_id, title, status, type, day_id, place_id, assignment_id)
       VALUES (2, 1, 'Existing', 'confirmed', 'activity', 7, 26, NULL)`,
    );
    await migrateTo(orm!, TARGET);

    const [row] = await reservation(2);
    expect(row.assignment_id).toBe(1);
    expect((await assignmentsForDay(7)).map((s) => s.place_id)).toEqual([26]);
  });

  it('normalizes a link that disagrees with its stop and clears a foreign-trip link', async () => {
    await ormBeforeTarget();
    await seed();
    await rawExec(
      orm!,
      `INSERT INTO reservations (id, trip_id, title, status, type, day_id, place_id, assignment_id)
       VALUES (3, 1, 'Mismatched', 'confirmed', 'activity', 9, 25, 1),
              (4, 1, 'Foreign', 'confirmed', 'activity', 7, 24, 2)`,
    );
    await migrateTo(orm!, TARGET);

    // 3 pointed at stop 1 while naming another place and day: the stop wins.
    const [mismatched] = await reservation(3);
    expect(mismatched).toMatchObject({ assignment_id: 1, place_id: 26, day_id: 7 });

    // 4 pointed at a stop of trip 2: the link is cleared, then repaired onto a
    // stop of its own trip.
    const [foreign] = await reservation(4);
    expect(foreign.place_id).toBe(24);
    expect(foreign.day_id).toBe(7);
    expect(foreign.assignment_id).not.toBe(2);
    const stop = (await assignmentsForDay(7)).find((s) => s.id === foreign.assignment_id);
    expect(stop?.place_id).toBe(24);
  });

  it('leaves an undated booking and a hotel alone', async () => {
    await ormBeforeTarget();
    await seed();
    await rawExec(
      orm!,
      `INSERT INTO reservations (id, trip_id, title, status, type, day_id, place_id, assignment_id)
       VALUES (5, 1, 'Undated', 'confirmed', 'activity', NULL, 24, NULL),
              (6, 1, 'Hotel', 'confirmed', 'hotel', 7, 24, NULL)`,
    );
    await migrateTo(orm!, TARGET);

    expect((await reservation(5))[0].assignment_id).toBeNull();
    expect((await reservation(6))[0].assignment_id).toBeNull();
    // Neither one added a stop.
    expect((await assignmentsForDay(7)).map((s) => s.place_id)).toEqual([26]);
  });
});
