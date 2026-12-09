/** تشغيل مزامنة شجرة التصنيفات لشركة واحدة: npx tsx src/scripts/categorySync.ts --company <uuid> [--apply] (الافتراضي معاينة ثم ROLLBACK). */
import pg from 'pg';
import { syncCategoriesFromMaterials } from '../services/fabricCategorySyncService.js';

const i = process.argv.indexOf('--company');
const company = i >= 0 ? process.argv[i + 1] : undefined;
if (!company) { console.error('حدّد --company'); process.exit(1); }
const apply = process.argv.includes('--apply');
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  await db.query('BEGIN');
  const r = await syncCategoriesFromMaterials(db as unknown as import('pg').PoolClient, company);
  await db.query(apply ? 'COMMIT' : 'ROLLBACK');
  console.log(apply ? 'نُفّذت المزامنة وحُفظت:' : 'معاينة فقط (تراجع):', JSON.stringify(r));
} catch (e) { await db.query('ROLLBACK').catch(() => undefined); console.error('فشل:', (e as Error).message); process.exitCode = 1; }
finally { await db.end(); }
