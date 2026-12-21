# Top Management Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Company-wide read access without authority to write.

**Architecture:** Resolve the live actor before permitting approved reads. Keep administrative predicates unchanged and independently reject business DML in Postgres.

**Tech Stack:** Hono, vanilla JS, Postgres, Vitest/PGlite.

**Spec:** Approved Option B: Dashboard default, reports, stock, documents and printing, audit, SKU and conversion display only.

## Global Constraints
No record changes, calculation changes or new permissions for existing roles.

- [ ] Run test/topManagement.test.ts and test/sql/topManagement.test.ts before implementation; expect account creation failures.
- [ ] Extend src/types.ts and src/routes/settings.ts for a branchless role. Guard requests in src/auth.ts; scope reads in src/app.ts and src/routes/auth.ts; suppress undo in src/routes/stock.ts.
- [ ] Extend supabase/users_roles.sql (reapply after migrations before enabling accounts). Test header-based actor denial on operational and settings tables.
- [ ] In public/js, separate session predicates, route the default in app.js, gate stock/day and documents, enable exec-data filters, restrict settings/index and its SKU, converter, audit and user views. Check deep links and role labels.
- [ ] Run npm test, npm run test:sql, npm run typecheck and npm run build. Review diff and compare failures against baseline.

## Review focus
Stale sessions, former document creators, draft links, account details and SQL writes bypassing the Worker.