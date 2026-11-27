import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { freshDb, expectPgError } from './db';

const migration = () => readFileSync(join(process.cwd(), 'supabase', 'migrations', '20261127_24_proposal_receive.sql'), 'utf8');

describe('20261127_24_proposal_receive', () => {
  it('a proposal may be received; an unknown status is still refused; received frees the case', async () => {
    const db = await freshDb({ withBase: true });
    await db.exec(`insert into desks (desk_id, branch_id, display_name) values ('MM-D01','B-MM','a')`);
    const insert = (no: string, status: string) =>
      db.query(
        `insert into documents (doc_no, title, branch_id, desk_id, created_by, created_by_account, doc_date, kind, status) values ($1,'t','B-MM','MM-D01','x','acc-1','2026-11-27','proposal',$2)`,
        [no, status],
      );
    await insert('P1', 'received');
    await insert('P2', 'pending'); // a received proposal is not live
    await expectPgError(insert('P3', 'shipped'), 'documents_status_check');
    const cols = await db.query<{ column_name: string }>(
      `select column_name from information_schema.columns
        where (table_name = 'documents' and column_name in ('decision_note','received_by','received_at','created_by_account'))
           or (table_name = 'document_rows' and column_name = 'received_qty')`,
    );
    expect(cols.rows).toHaveLength(5);
  });

  it('re-runs cleanly', async () => {
    const db = await freshDb({ withBase: true });
    await db.exec(migration());
    await db.exec(migration());
  });
});
