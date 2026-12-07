import assert from 'node:assert/strict';
import { canTaxonomy } from './fabricTaxonomyRoutes.js';

const u = (o: Record<string, unknown>) => ({ sub: 'u', companyId: 'c', username: 'x', role: 'manager', permissions: [], isPlatformAdmin: false, ...o }) as never;
assert.equal(canTaxonomy(undefined, 'edit'), false);
assert.equal(canTaxonomy(u({ role: 'admin' }), 'undo'), true);
assert.equal(canTaxonomy(u({}), 'merge'), false, 'manager has no implicit taxonomy rights');
assert.equal(canTaxonomy(u({ permissions: ['taxonomy.merge'] }), 'merge'), true);
assert.equal(canTaxonomy(u({ permissions: ['taxonomy.merge'] }), 'move'), false);
assert.equal(canTaxonomy(u({ customPerms: true, matrix: ['p:taxonomy.view_log'] }), 'view_log'), true);
console.log('fabricTaxonomyPermissions.test.ts: OK');
