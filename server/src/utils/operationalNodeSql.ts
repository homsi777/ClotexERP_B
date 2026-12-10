/** operational node: active, not a technical code (IMP-/AUTO-), and no inactive/technical ancestor. (alias = اسم جدول fabric_categories) */
export const operationalNodeSql = (c = 'c') => `(${c}.is_active AND ${c}.name !~* '^(IMP|AUTO)-' AND NOT EXISTS (
  WITH RECURSIVE up AS (SELECT x.parent_id AS pid FROM fabric_categories x WHERE x.id = ${c}.id
    UNION ALL SELECT p.parent_id FROM fabric_categories p JOIN up ON p.id = up.pid)
  SELECT 1 FROM fabric_categories a JOIN up ON a.id = up.pid WHERE NOT a.is_active OR a.name ~* '^(IMP|AUTO)-'))`;
