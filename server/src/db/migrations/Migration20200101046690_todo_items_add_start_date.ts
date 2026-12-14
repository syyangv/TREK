import { addColumnIfMissing } from '../migration-utils';
import { Migration } from '@mikro-orm/migrations';

/**
 * Fork-only vertical slice: a to-do can carry the date it is planned to START,
 * separately from the date it is DUE.
 *
 * The fork shipped this column in its positional migration list; v5 replaced
 * that runner with MikroORM and rebuilt the schema from the new list, so an
 * install coming from the fork's line arrives here without it. Guarded by
 * `addColumnIfMissing`, so a database that already has the column (or reaches
 * this step twice) is left alone.
 */
export class Migration20200101046690_todo_items_add_start_date extends Migration {
  override name = 'Migration20200101046690_todo_items_add_start_date';

  override async up(): Promise<void> {
    await addColumnIfMissing(this, 'todo_items', 'start_date', {
      sqlite: 'start_date TEXT',
      postgres: '"start_date" text null',
    });
  }
}
