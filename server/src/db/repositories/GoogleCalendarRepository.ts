import type { EntityManager } from '@mikro-orm/core';

/**
 * The raw reads and writes the fork's Google Calendar mirror needs.
 *
 * The mirror joins reservations to places, trips and stays and touches a JSON
 * metadata column; no entity can express those statements, and the fork's
 * service is deliberately not a domain repository (it owns an integration, not
 * a table). SQL lives here, under `db/`, like every other statement in the
 * codebase; the service keeps only the mapping and the network calls.
 *
 * Built over the context-resolving global `EntityManager` by
 * `GoogleCalendarModule`'s factory, so each call sees the request's fork.
 * Every method awaits: the retired synchronous handle is gone.
 *
 * It deliberately does not assert a request context the way the entity
 * repositories do: it owns no entity, the service that calls it is reached only
 * behind the booking routes it already guards, and the unit suite builds it over
 * its own test fork.
 */
export class GoogleCalendarRepository {
  constructor(private readonly em: EntityManager) {}

  /** One `app_settings` row's value, or null. */
  async getSetting(key: string): Promise<string | null> {
    const rows = (await this.em.getConnection().execute('SELECT value FROM app_settings WHERE key = ?', [key])) as Array<{
      value?: string | null;
    }>;
    return rows[0]?.value ?? null;
  }

  /** Upsert one `app_settings` row. */
  async setSetting(key: string, value: string): Promise<void> {
    await this.em
      .getConnection()
      .execute('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [
        key,
        value,
      ]);
  }

  /** A reservation with the place and trip columns the event mapping reads. */
  async findReservationForEvent(reservationId: number | string): Promise<Record<string, unknown> | null> {
    const rows = (await this.em.getConnection().execute(
      `SELECT r.*,
              p.name as place_name, p.address as place_address, p.lat as place_lat, p.lng as place_lng,
              t.title as trip_title
         FROM reservations r
         LEFT JOIN places p ON r.place_id = p.id
         JOIN trips t ON r.trip_id = t.id
        WHERE r.id = ?`,
      [reservationId],
    )) as Array<Record<string, unknown>>;
    return rows[0] ?? null;
  }

  /** A reservation's transportation endpoints, in sequence. */
  async listEndpoints(reservationId: number | string): Promise<
    Array<{
      role: string;
      sequence: number;
      name: string;
      code?: string | null;
      lat: number;
      lng: number;
      timezone?: string | null;
      local_time?: string | null;
      local_date?: string | null;
    }>
  > {
    return (await this.em
      .getConnection()
      .execute('SELECT * FROM reservation_endpoints WHERE reservation_id = ? ORDER BY sequence ASC', [
        reservationId,
      ])) as Array<{
      role: string;
      sequence: number;
      name: string;
      code?: string | null;
      lat: number;
      lng: number;
      timezone?: string | null;
      local_time?: string | null;
      local_date?: string | null;
    }>;
  }

  /** The stay a hotel booking links, with its start and end day dates. */
  async findStay(accommodationId: number | string): Promise<{
    start_date?: string | null;
    end_date?: string | null;
    check_in?: string | null;
    check_out?: string | null;
  } | null> {
    const rows = (await this.em.getConnection().execute(
      `SELECT a.*, sd.date as start_date, ed.date as end_date
         FROM day_accommodations a
        LEFT JOIN days sd ON a.start_day_id = sd.id
        LEFT JOIN days ed ON a.end_day_id = ed.id
        WHERE a.id = ?`,
      [accommodationId],
    )) as Array<{ start_date?: string | null; end_date?: string | null; check_in?: string | null; check_out?: string | null }>;
    return rows[0] ?? null;
  }

  /** A trip place whose name matches the booking's title, for a booking without a linked place. */
  async findPlaceByName(
    tripId: number | string,
    name: string,
  ): Promise<{ name?: string | null; lat?: number | null; lng?: number | null; address?: string | null } | null> {
    const rows = (await this.em.getConnection().execute(
      'SELECT name, lat, lng, address FROM places WHERE trip_id = ? AND name = ? AND lat IS NOT NULL LIMIT 1',
      [tripId, name],
    )) as Array<{ name?: string | null; lat?: number | null; lng?: number | null; address?: string | null }>;
    return rows[0] ?? null;
  }

  /** Any geocoded place of the trip, for its timezone. */
  async findAnyPlace(tripId: number | string): Promise<{ lat?: number | null; lng?: number | null } | null> {
    const rows = (await this.em
      .getConnection()
      .execute('SELECT lat, lng FROM places WHERE trip_id = ? AND lat IS NOT NULL LIMIT 1', [tripId])) as Array<{
      lat?: number | null;
      lng?: number | null;
    }>;
    return rows[0] ?? null;
  }

  /** A reservation's `metadata` column, as stored text. */
  async getReservationMetadata(reservationId: number | string): Promise<string | null> {
    const rows = (await this.em
      .getConnection()
      .execute('SELECT metadata FROM reservations WHERE id = ?', [reservationId])) as Array<{
      metadata?: string | null;
    }>;
    return rows[0]?.metadata ?? null;
  }

  /** Writes the reservation's `metadata` column. */
  async setReservationMetadata(reservationId: number | string, metadata: string): Promise<void> {
    await this.em
      .getConnection()
      .execute('UPDATE reservations SET metadata = ? WHERE id = ?', [metadata, reservationId]);
  }

  /**
   * Every reservation of an unarchived trip that is current or upcoming, for the
   * bulk backfill. The one-day grace window is a bound UTC date computed here:
   * `date('now', …)` is SQLite-only, and the column is text on both engines, so
   * a `YYYY-MM-DD` parameter compares correctly without a dialect function.
   */
  async listUpcoming(): Promise<Array<{ id: number; trip_id: number; title: string }>> {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    return (await this.em.getConnection().execute(
      `SELECT r.id, r.trip_id, r.title
         FROM reservations r
         JOIN trips t ON r.trip_id = t.id
        WHERE t.is_archived = 0
          AND (
            r.reservation_time >= ?
            OR r.reservation_end_time >= ?
            OR t.end_date >= ?
            OR t.end_date IS NULL
          )
        ORDER BY r.reservation_time ASC, r.id ASC`,
      [since, since, since],
    )) as Array<{ id: number; trip_id: number; title: string }>;
  }
}
