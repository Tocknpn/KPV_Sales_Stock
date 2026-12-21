import { it } from 'vitest';
import { freshDb, asActor, expectPgError } from './db';

it('blocks management actors before business writes', async () => {
  const db = await freshDb({withRoles:true, withBase:true});
  try {
    const {rows} = await db.query<{id:string}>(`insert into staff_accounts(display_name,pin_hash,role) values ('Viewer','h','top_management') returning id`);
    await asActor(db, rows[0].id);
    for (const table of ['desk_days','daily_stock_ledger','desks','documents','master_sku','staff_accounts','system_config']) {
      await expectPgError(db.exec(`delete from ${table} where false`), 'ROLE_DENIED');
    }
  } finally { await db.close(); }
});