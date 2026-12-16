# December 16 KPV inventory implementation plan

Goal: replace the seven Morning Market cases from the December 16 workbook only, preserving staff and effective minimums. Worker + Supabase + existing JS/Tailwind UI.

- [x] Verify the December 16 workbook and seven cases. Preserve ring notes, empty sizes and zero balances.
- [x] Implement normalized name/type/size preview, minimum inheritance including zero, unmatched default one, and explicit duplicate decisions.
- [x] Add company-mode entry, search over the existing draft, card, reporting and print changes. Retain movement adjustments and locks.
- [x] Add 15/4/10 conversion controls with admin confirmation, preview and audit.
- [x] Verify Vitest, local database rehearsal and rollback, typecheck, build and browser search persistence. The local export test simulates reloading the export in memory, not a production disk backup.
- [x] Require private archive and export comparison before typed owner apply. Reject stale data, other branches, pending transfers or new activity.

## Production gates — not part of the local commit

- [ ] Review live matches and approve duplicate decisions. Confirm recoverable project backup, inventory archive and independent export.
- [ ] Obtain the separate typed authorization, execute and reconcile the live baseline, and deploy the matching Worker. See [cutover instructions](../../dec16-cutover.md).