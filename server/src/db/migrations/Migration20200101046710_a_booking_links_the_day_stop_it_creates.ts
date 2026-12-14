import { forEngine } from '../dialect/ddl';
import { Migration } from '@mikro-orm/migrations';

interface LegacyBookingRow {
  reservation_id: number | string;
  day_id: number | string;
  place_id: number | string;
}

interface AssignmentIdRow {
  id: number | string;
}

interface NextOrderRow {
  order_index: number | string | null;
}

interface MismatchRow {
  id: number | string;
  place_id: number | string;
  day_id: number | string;
}

const page = <T>(rows: unknown): T[] => (Array.isArray(rows) ? (rows as T[]) : []);

/**
 * Fork-only repair, ported from the fork's `backfillBookingPlaceStops` and
 * `synchronizeBookingPlaceAssignments` positional steps.
 *
 * A booking that links a place on a trip day is meant to be part of that day's
 * plan. Older builds (and imports that bypassed the booking dialog) could
 * persist `place_id` + `day_id` with no `day_assignments` row, so the place
 * still read as unplanned. This runs, in order:
 *
 * 1. Clears `assignment_id` links that point at a stop outside the booking's
 *    own trip (a stale or cross-trip id must not survive the upgrade).
 * 2. Normalizes every remaining link to its assignment's canonical place/day,
 *    so a booking can never disagree with the stop it points at.
 * 3. Reuses an existing same-day stop, or appends one, for every dated
 *    non-hotel booking that has a trip-valid place and no assignment yet.
 *
 * Undated bookings are deliberately left alone: they have no day to place a
 * stop on. Hotels are excluded — their stay row owns the schedule. Every step
 * is idempotent and trip-scoped, so re-running the migration is a no-op.
 */
export class Migration20200101046710_a_booking_links_the_day_stop_it_creates extends Migration {
  override name = 'Migration20200101046710_a_booking_links_the_day_stop_it_creates';

  override async up(): Promise<void> {
    await this.execute(
      `UPDATE reservations
          SET assignment_id = NULL
        WHERE assignment_id IS NOT NULL
          AND COALESCE(type, 'other') <> 'hotel'
          AND NOT EXISTS (
            SELECT 1
              FROM day_assignments da
              JOIN days d ON d.id = da.day_id
             WHERE da.id = reservations.assignment_id
               AND d.trip_id = reservations.trip_id
          )`,
    );

    // SQLite's null-safe `IS NOT` is Postgres's `IS DISTINCT FROM`: the same
    // comparison spelled per engine, because `IS NOT` between two columns reads
    // as a type error there. A NULL on either side is a difference in both.
    const differs = forEngine(this.getEntityManager().getPlatform(), {
      sqlite: 'r.place_id IS NOT da.place_id OR r.day_id IS NOT da.day_id',
      postgres: 'r.place_id IS DISTINCT FROM da.place_id OR r.day_id IS DISTINCT FROM da.day_id',
    });
    const mismatches = page<MismatchRow>(
      await this.execute(
        `SELECT r.id, da.place_id, da.day_id
           FROM reservations r
           JOIN day_assignments da ON da.id = r.assignment_id
           JOIN days d ON d.id = da.day_id AND d.trip_id = r.trip_id
          WHERE COALESCE(r.type, 'other') <> 'hotel'
            AND (${differs})`,
      ),
    );
    for (const row of mismatches) {
      await this.execute('UPDATE reservations SET place_id = ?, day_id = ? WHERE id = ?', [
        row.place_id,
        row.day_id,
        row.id,
      ]);
    }

    const bookings = page<LegacyBookingRow>(
      await this.execute(
        `SELECT r.id AS reservation_id, r.day_id, r.place_id
           FROM reservations r
           JOIN days d ON d.id = r.day_id AND d.trip_id = r.trip_id
           JOIN places p ON p.id = r.place_id AND p.trip_id = r.trip_id
          WHERE r.assignment_id IS NULL
            AND r.day_id IS NOT NULL
            AND r.place_id IS NOT NULL
            AND COALESCE(r.type, 'other') <> 'hotel'
          ORDER BY r.id ASC`,
      ),
    );

    for (const booking of bookings) {
      const existing = page<AssignmentIdRow>(
        await this.execute(
          'SELECT id FROM day_assignments WHERE day_id = ? AND place_id = ? ORDER BY id ASC LIMIT 1',
          [booking.day_id, booking.place_id],
        ),
      )[0];

      let assignmentId = existing?.id;
      if (assignmentId == null) {
        const next = page<NextOrderRow>(
          await this.execute(
            'SELECT COALESCE(MAX(order_index), -1) + 1 AS order_index FROM day_assignments WHERE day_id = ?',
            [booking.day_id],
          ),
        )[0];
        await this.execute(
          'INSERT INTO day_assignments (day_id, place_id, order_index) VALUES (?, ?, ?)',
          [booking.day_id, booking.place_id, next?.order_index ?? 0],
        );
        // `last_insert_rowid()` is SQLite's; Postgres needs RETURNING, and the
        // two spellings cannot share one statement. Read it back by the pair
        // just written instead — idempotent because the row is unique there.
        const inserted = page<AssignmentIdRow>(
          await this.execute(
            `SELECT id FROM day_assignments
              WHERE day_id = ? AND place_id = ?
              ORDER BY id DESC LIMIT 1`,
            [booking.day_id, booking.place_id],
          ),
        )[0];
        assignmentId = inserted?.id;
      }

      if (assignmentId == null) continue;
      await this.execute('UPDATE reservations SET assignment_id = ? WHERE id = ? AND assignment_id IS NULL', [
        assignmentId,
        booking.reservation_id,
      ]);
    }
  }
}
