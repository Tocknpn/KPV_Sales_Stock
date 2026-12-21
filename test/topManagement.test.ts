import { expect, it } from 'vitest';
import { app } from '../src/index';
import { asAdmin, asManager, call, freshApp, login } from './helpers';
// @ts-expect-error plain browser ES module without types
import * as session from '../public/js/session.js';

it('keeps company-wide visibility separate from frontend write permissions', () => {
  for (const role of ['staff','manager','admin','top_management']) {
    const user = {role};
    expect(session.isAdmin(user)).toBe(role === 'admin');
    expect(session.isManager(user)).toBe(['admin','manager'].includes(role));
    expect(session.canReadAllBranches(user)).toBe(['admin','top_management'].includes(role));
    expect(session.isViewOnly(user)).toBe(role === 'top_management');
  }
});

it('allows management to inspect all branches but denies business writes and account access', async () => {
  freshApp();
  const admin = await asAdmin();
  const body = { username: 'leadership', displayName: 'Leadership', role: 'top_management', password: 'demo-only' };
  expect((await call(await asManager(), 'POST', '/users', body)).status).toBe(403);
  const created = await call(admin, 'POST', '/users', body);
  expect(created.status).toBe(200);
  const viewer = await login(created.json.id, body.password);
  const meta = (await call(viewer, 'GET', '/app-meta')).json;
  expect(meta.user).toMatchObject({role: body.role, branchId: null});
  expect(meta.branches.length).toBeGreaterThan(1);
  for (const path of ['/executive','/report','/dashboard','/documents','/sku-units','/sku-types','/sku-weights','/audit',
    '/stock/desk/MM-D01','/stock/desk/VTC-D01','/skus?branchId=B-MM','/executive?branchId=B-MM']) {
    const result = await call(viewer, 'GET', path);
    expect(result.status, path).toBe(200);
    expect(result.json, path).toEqual((await call(admin, 'GET', path)).json);
  }
  for (const path of ['/settings/summary','/users/x/password','/skus/export?branchId=B-MM','/auth/accounts']) {
    expect((await call(viewer, 'GET', path)).status, path).toBe(403);
  }
  const checked = new Set<string>();
  for (const {method,path} of app.routes) {
    if (!['POST','PUT','PATCH','DELETE'].includes(method) || path.startsWith('/api/auth/')) continue;
    if (checked.has(`${method} ${path}`)) continue;
    checked.add(`${method} ${path}`);
    const result = await call(viewer, method, path.slice(4).replace(/:[^/]+/g, 'x'), {});
    expect(result.status, path).toBe(403);
    expect(result.json.code, path).toBe('ROLE_DENIED');
  }
  expect(checked).toContain('POST /api/skus');
  expect(checked).toContain('POST /api/documents');
  expect((await call(viewer, 'POST', '/auth/logout')).status).toBe(200);
  expect((await call(admin,'PATCH',`/users/${created.json.id}`,{role:'staff',branchId:'B-MM'})).status).toBe(200);
  expect((await call(viewer,'GET','/executive')).status).toBe(401);
  expect((await call(admin,'PATCH',`/users/${created.json.id}`,{role:body.role})).status).toBe(200);
});