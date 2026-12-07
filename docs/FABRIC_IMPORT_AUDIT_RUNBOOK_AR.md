# تشغيل تدقيق الاستيرادات على الإنتاج — قراءة فقط (دليل التنفيذ)

> لا شيء هنا يُنفَّذ تلقائياً. الخطوات 0–2 ينفّذها مالك المشروع يدوياً على السيرفر. الخطوة 4 فقط أنفّذها أنا بعد موافقتك على الأمر الحرفي.

## ضمانات القراءة فقط (على مستوى قاعدة البيانات لا على مستوى الأداة)
1. **دور قاعدة بيانات مخصّص `clotex_audit_ro`**: بلا superuser/createdb/createrole/bypassrls، و`SELECT` فقط على 7 جداول (لا INSERT/UPDATE/DELETE/TRUNCATE على أي جدول، ولا أي صلاحية DDL).
2. `default_transaction_read_only = on` على مستوى الدور نفسه + كل جلسة تفتح `BEGIN READ ONLY` وتنتهي بـ `ROLLBACK`.
3. الأداة ترفض الاتصال إلا بالمستخدم `clotex_audit_ro` وعبر النفق المحلي `127.0.0.1:5433` فقط (ترفض `erp_user`).
4. قبل أي استعلام تدقيق تتحقق الأداة من: الدور بلا صلاحيات كتابة (`has_table_privilege`)، وأن المعاملة READ ONLY، وتجرّب فعلياً إنشاء جدول مؤقت وتشترط أن يُرفض بالخطأ `25006`؛ وإلا تتوقف.
5. لا Migration ولا تهيئة ولا إنشاء جداول: الأداة لا تستورد ملفات الترحيل ولا تستدعي `migrate`.
6. كلمة المرور لا تُطبع ولا تُحفظ بالمشروع؛ تُقرأ من ملف خارج المستودع.

## 0) نسخة احتياطية (قاعدة Rule 6 — قبل أي تغيير على الإنتاج، ومنه إنشاء دور)
نفس أمر النسخ الذي تستخدمه سابقاً (pg_dump + تنزيل + `pg_restore --list`). إنشاء الدور لا يلمس أي جدول، لكن نلتزم بالقاعدة.

## 1) إنشاء دور القراءة (على السيرفر، بصلاحية postgres، يدوياً)
```bash
ssh -p 2727 ubuntu@65.21.136.217
sudo -u postgres psql -d fabric_erp
```
داخل psql (كلمة المرور بـ `\password` فلا تظهر بالسجل):
```sql
CREATE ROLE clotex_audit_ro LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION CONNECTION LIMIT 2;
\password clotex_audit_ro
ALTER ROLE clotex_audit_ro SET default_transaction_read_only = on;
ALTER ROLE clotex_audit_ro SET statement_timeout = '120s';
GRANT CONNECT ON DATABASE fabric_erp TO clotex_audit_ro;
GRANT USAGE ON SCHEMA public TO clotex_audit_ro;
GRANT SELECT ON TABLE public.purchase_import_batches, public.purchase_import_rows, public.fabric_rolls,
  public.fabric_items, public.fabric_colors, public.inventory_movements, public.warehouses TO clotex_audit_ro;
GRANT SELECT (id, name) ON public.companies TO clotex_audit_ro;
```
تحقق:
```sql
SELECT rolname, rolsuper, rolcreatedb, rolcreaterole, rolcanlogin FROM pg_roles WHERE rolname='clotex_audit_ro';
SELECT has_table_privilege('clotex_audit_ro','public.fabric_rolls','UPDATE') AS can_update,
       has_table_privilege('clotex_audit_ro','public.fabric_rolls','SELECT') AS can_select;
-- المتوقع: can_update=false, can_select=true
```
## 2) ملف الاتصال المحلي (على جهازك، خارج المستودع)
`%USERPROFILE%\.clotex-audit-ro.url` وفيه سطر واحد:
`postgresql://clotex_audit_ro:<كلمة المرور>@127.0.0.1:5433/fabric_erp`

## 3) النفق (PowerShell على جهازك، اتركه مفتوحاً)
```powershell
ssh -p 2727 -N -L 5433:127.0.0.1:5432 ubuntu@65.21.136.217
```
## 4) التدقيق (أنفّذه أنا بعد موافقتك على هذه الأوامر حرفياً)
```bash
cd /d/projects/clotex
npx tsx scripts/run-import-audit-readonly.ts --list-companies
npx tsx scripts/run-import-audit-readonly.ts --company <معرّف-الشركة> --file "D:\projects\clotex\CLOTEX_import_meter_corrected.xlsx"
```
(بلا `--batch` تُدقَّق **كل** دفعات الاستيراد المتاحة. تُضاف ملفات أخرى بتكرار `--file`.)
المخرجات: `%USERPROFILE%\clotex-audit-reports\import-audit-<وقت>.xlsx` و`.json` — خارج المستودع.

## 5) بعد الانتهاء (يدوياً من مالك المشروع)
إغلاق النفق، ثم حذف الدور إن أردت: `DROP ROLE clotex_audit_ro;` (بعد `REVOKE`/`DROP OWNED BY clotex_audit_ro;` داخل القاعدة). لا أنفّذ أي حذف.
