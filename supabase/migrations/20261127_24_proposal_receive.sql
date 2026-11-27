-- Proposal tracking (decided 2026-11-27). Idempotent; safe to re-run.
--
--   * Staff may now send a reorder proposal too; the branch's Sales Sup (not
--     the admin) approves or rejects it.
--   * A new final status 'received': when the gold arrives the Sales Sup
--     enters the pieces that came per line (document_rows.received_qty).
--     "Received all" or "received part" is read from those numbers.
--   * documents.decision_note: why it was rejected (shown to the sender).
--   * documents.created_by_account: the sender's account, so staff can edit
--     or delete only their own pending proposal and filter "Mine".

alter table documents drop constraint if exists documents_status_check;
alter table documents add constraint documents_status_check
  check (status in ('pending','approved','rejected','received'));

alter table documents add column if not exists decision_note text;
alter table documents add column if not exists received_by text;
alter table documents add column if not exists received_at timestamptz;
alter table documents add column if not exists created_by_account text;
create index if not exists idx_documents_created_by_account on documents(created_by_account) where created_by_account is not null;

alter table document_rows add column if not exists received_qty numeric(12,3);
