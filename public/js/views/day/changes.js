// Pure helpers for the values staged locally on a day screen.
export function changesForFields(rows, stored, fields) {
  return rows.flatMap((row) =>
    fields
      .filter((field) => (row[field] ?? 0) !== (stored.get(row.sku_id)?.[field] ?? 0))
      .map((field) => ({
        sku_id: row.sku_id,
        field,
        from: stored.get(row.sku_id)?.[field] ?? 0,
        to: row[field] ?? 0,
      }))
  );
}

export function restoreStoredRows(rows, stored) {
  return rows.map((row) => ({ ...(stored.get(row.sku_id) ?? row) }));
}
