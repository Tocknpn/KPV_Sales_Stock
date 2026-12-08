// Adapts a single screen snapshot to the existing Store read API.  Keeping the
// business calculations in TypeScript avoids duplicating stock/carry rules in
// SQL; the production database still receives one RPC request, not 18–21.
import type { Store, StockReadSnapshot, DeskDayFilter, LedgerFilter, TransferFilter, DocumentFilter, ClosedDayFilter } from "./store";
import type { DeskDay, DocumentRecord, LedgerRow } from "./types";

const clone = <T>(value: T): T => structuredClone(value);
const dated = (row: { ledger_date?: string; closed_date?: string }, f: LedgerFilter & { before?: string; after?: string }) => {
  const d = row.ledger_date ?? row.closed_date ?? "";
  return (!f.date || d === f.date) && (!f.from || d >= f.from) && (!f.to || d <= f.to) && (!f.before || d < f.before) && (!f.after || d > f.after);
};

function days(rows: DeskDay[], f: DeskDayFilter) {
  let out = rows.filter((r) => dated(r, f) && (!f.branchId || r.branch_id === f.branchId) && (!f.deskId || r.desk_id === f.deskId) && (!f.status || r.status === f.status) && (!f.notStatus || r.status !== f.notStatus));
  out = out.sort((a, b) => (a.ledger_date === b.ledger_date ? a.desk_id.localeCompare(b.desk_id) : (f.order === "desc" ? b.ledger_date.localeCompare(a.ledger_date) : a.ledger_date.localeCompare(b.ledger_date))));
  return clone(f.limit ? out.slice(0, f.limit) : out);
}

function ledger(rows: LedgerRow[], f: LedgerFilter) {
  const pair = f.pairs ? new Set(f.pairs.map((p) => `${p.deskId}|${p.date}`)) : null;
  return clone(rows.filter((r) => dated(r, f) && (!f.branchId || r.branch_id === f.branchId) && (!f.deskId || r.desk_id === f.deskId) && (!pair || pair.has(`${r.desk_id}|${r.ledger_date}`))));
}

function latestDays(rows: DeskDay[], f: { branchId?: string; deskId?: string }) {
  const byDesk = new Map<string, DeskDay>();
  for (const row of rows) {
    if ((f.branchId && row.branch_id !== f.branchId) || (f.deskId && row.desk_id !== f.deskId)) continue;
    if (!byDesk.has(row.desk_id) || byDesk.get(row.desk_id)!.ledger_date < row.ledger_date) byDesk.set(row.desk_id, row);
  }
  return clone([...byDesk.values()].sort((a, b) => a.desk_id.localeCompare(b.desk_id)));
}

export function snapshotStore(raw: Store, data: StockReadSnapshot): Store {
  return new Proxy(raw, {
    get(target, prop, receiver) {
      if (prop === "desks") return async () => clone(data.desks);
      if (prop === "branches") return async () => clone(data.branches);
      if (prop === "skus") return async () => clone(data.skus);
      if (prop === "staffAccounts") return async () => clone(data.staffAccounts);
      if (prop === "skuWeights") return async () => clone(data.weights);
      if (prop === "skuTypes") return async () => clone(data.types);
      if (prop === "config") return async () => clone(data.config);
      if (prop === "goldPrice") return async () => clone(data.goldRow);
      if (prop === "goldPriceHistory") return async (from: string, to: string) => clone(data.goldHistory.filter((r) => r.price_date >= from && r.price_date <= to));
      if (prop === "rules") return async () => clone(data.rules);
      if (prop === "mainCases") return async (f: { staffId?: string } = {}) => clone(data.mainCases.filter((r) => !f.staffId || r.staff_id === f.staffId));
      if (prop === "branchSkus") return async (f: { branchId?: string } = {}) => clone(data.branchSkus.filter((r) => !f.branchId || r.branch_id === f.branchId));
      if (prop === "deskDays") return async (f: DeskDayFilter) => days(data.days, f);
      if (prop === "latestDeskDays") return async (f: { branchId?: string; deskId?: string }) => latestDays(data.days, f);
      if (prop === "ledger") return async (f: LedgerFilter) => ledger(data.ledgerRows, f);
      if (prop === "ledgerLatest") return async (f: { branchId?: string; deskId?: string }) => {
        const ds = latestDays(data.days, f);
        const pairs = new Set(ds.map((d) => `${d.desk_id}|${d.ledger_date}`));
        return clone(data.ledgerRows.filter((r) => pairs.has(`${r.desk_id}|${r.ledger_date}`)));
      };
      if (prop === "transfers") return async (f: TransferFilter) => clone(data.transfers.filter((r) =>
        (!f.branchId || r.from_branch_id === f.branchId || r.to_branch_id === f.branchId) && (!f.fromDeskId || r.from_desk_id === f.fromDeskId) && (!f.toDeskId || r.to_desk_id === f.toDeskId) && (!f.status || r.status === f.status) && (!f.sentDate || r.sent_date === f.sentDate) && (!f.ticketId || r.ticket_id === f.ticketId)));
      if (prop === "closedDays") return async (f: ClosedDayFilter) => clone(data.closedDays.filter((r) => (!f.branchId || r.branch_id === f.branchId) && dated(r, f)));
      if (prop === "documents") return async (f: DocumentFilter) => {
        const rows = data.documents.filter((d: DocumentRecord) => (!f.branchId || d.branch_id === f.branchId) && (!f.deskId || d.desk_id === f.deskId) && (!f.date || d.doc_date === f.date) && (!f.dateFrom || d.doc_date >= f.dateFrom) && (!f.dateTo || d.doc_date <= f.dateTo) && (!f.kind || d.kind === f.kind) && (!f.status || d.status === f.status) && (!f.statusIn || f.statusIn.includes(d.status!)));
        const page = f.page ?? 1, size = f.pageSize ?? rows.length;
        return { rows: clone(rows.slice((page - 1) * size, page * size)), total: rows.length };
      };
      return Reflect.get(target, prop, receiver);
    },
  });
}
