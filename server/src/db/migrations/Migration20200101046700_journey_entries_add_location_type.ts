import { addColumnIfMissing } from '../migration-utils';
import { Migration } from '@mikro-orm/migrations';

/**
 * Fork-only vertical slice: a journey entry keeps the canonical Google Places
 * type of its location (`airport`, `museum`, …), so the journal can show the
 * same icon the planner does.
 *
 * Nullable keeps manually entered and OpenStreetMap locations valid — a place
 * found through Nominatim has no Google type at all. The fork shipped this
 * column in its positional migration list; v5 rebuilt the schema from MikroORM
 * migrations, so an install coming from the fork's line arrives here without
 * it. `addColumnIfMissing` keeps that upgrade and a fresh install idempotent.
 */
export class Migration20200101046700_journey_entries_add_location_type extends Migration {
  override name = 'Migration20200101046700_journey_entries_add_location_type';

  override async up(): Promise<void> {
    await addColumnIfMissing(this, 'journey_entries', 'location_type', {
      sqlite: 'location_type TEXT',
      postgres: '"location_type" text null',
    });
  }
}
