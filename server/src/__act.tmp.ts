import pg from 'pg';
import { setCompanyActivationStatus } from './services/activationService.js';
const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
await c.connect();
const co = (await c.query("select id from companies where code='UI'")).rows[0].id;
await setCompanyActivationStatus(c as never, co, { planCode: 'T', activatedAt: new Date().toISOString(), keySuffix: 'T' } as never);
console.log('activated');
await c.end();
