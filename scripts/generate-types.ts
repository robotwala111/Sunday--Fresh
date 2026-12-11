import { mkdir, writeFile } from 'node:fs/promises';
import { developmentDatabase } from './database-harness.ts';
async function main() {
  const db = await developmentDatabase();
  function tsType(pg: string): string {
    if (pg.endsWith('[]')) return `${tsType(pg.slice(0, -2))}[]`;
    if (['integer', 'bigint', 'smallint', 'numeric', 'double precision', 'real'].includes(pg))
      return 'number';
    if (pg === 'boolean') return 'boolean';
    if (['jsonb', 'json'].includes(pg)) return 'Json';
    if (pg === 'void') return 'undefined';
    return 'string';
  }
  try {
    const columns = (
      await db.query<{
        table_name: string;
        column_name: string;
        type: string;
        nullable: boolean;
        has_default: boolean;
      }>(
        `select c.relname table_name,a.attname column_name,format_type(a.atttypid,a.atttypmod) type,not a.attnotnull nullable,(a.atthasdef or a.attidentity<>'') has_default from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','v') and c.relname like 'fc_%' and a.attnum>0 and not a.attisdropped order by c.relname,a.attnum`,
      )
    ).rows;
    const relations = (
      await db.query<{ name: string; kind: string }>(
        `select c.relname name,c.relkind kind from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','v') and c.relname like 'fc_%' order by c.relname`,
      )
    ).rows;
    const foreignKeys = (
      await db.query<{
        table_name: string;
        name: string;
        columns: string[];
        referenced_table: string;
        referenced_columns: string[];
        one_to_one: boolean;
      }>(`select src.relname table_name,k.conname name,
        array(select a.attname from unnest(k.conkey) with ordinality u(num,ord) join pg_attribute a on a.attrelid=k.conrelid and a.attnum=u.num order by u.ord) columns,
        dst.relname referenced_table,
        array(select a.attname from unnest(k.confkey) with ordinality u(num,ord) join pg_attribute a on a.attrelid=k.confrelid and a.attnum=u.num order by u.ord) referenced_columns,
        exists(select 1 from pg_constraint uq where uq.conrelid=k.conrelid and uq.contype in ('p','u') and uq.conkey=k.conkey) one_to_one
        from pg_constraint k join pg_class src on src.oid=k.conrelid join pg_class dst on dst.oid=k.confrelid
        join pg_namespace sn on sn.oid=src.relnamespace join pg_namespace dn on dn.oid=dst.relnamespace
        where k.contype='f' and sn.nspname='public' and dn.nspname='public' and src.relname like 'fc_%' order by src.relname,k.conname`)
    ).rows;
    const tables = relations
      .filter((r) => r.kind === 'r')
      .map((r) => r.name)
      .map((name) => {
        const fields = columns.filter((c) => c.table_name === name);
        const shape = (kind: 'Row' | 'Insert' | 'Update') =>
          `{ ${fields.map((c) => `${c.column_name}${kind === 'Update' || (kind === 'Insert' && (c.nullable || c.has_default)) ? '?' : ''}: ${tsType(c.type)}${c.nullable ? ' | null' : ''}`).join('; ')} }`;
        const relationships = foreignKeys
          .filter((f) => f.table_name === name)
          .map(
            (f) =>
              `{ foreignKeyName: ${JSON.stringify(f.name)}; columns: ${JSON.stringify(f.columns)}; isOneToOne: ${f.one_to_one}; referencedRelation: ${JSON.stringify(f.referenced_table)}; referencedColumns: ${JSON.stringify(f.referenced_columns)} }`,
          )
          .join(', ');
        return `${name}: { Row: ${shape('Row')}; Insert: ${shape('Insert')}; Update: ${shape('Update')}; Relationships: [${relationships}] }`;
      })
      .join(';\n');
    const views = relations
      .filter((r) => r.kind === 'v')
      .map(
        (r) =>
          `${r.name}: { Row: { ${columns
            .filter((c) => c.table_name === r.name)
            .map((c) => `${c.column_name}: ${tsType(c.type)}${c.nullable ? ' | null' : ''}`)
            .join('; ')} }; Relationships: [] }`,
      )
      .join(';\n');
    const funcs = (
      await db.query<{
        name: string;
        names: string[];
        types: string[];
        defaults: number;
        result: string;
      }>(
        `select p.proname name,p.proargnames names,array(select format_type(x,null) from unnest(p.proargtypes::oid[]) x) types,p.pronargdefaults defaults,format_type(p.prorettype,null) result from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'fc_%' and p.prorettype<>'trigger'::regtype order by p.proname`,
      )
    ).rows;
    const functions = funcs
      .map(
        (f) =>
          `${f.name}: { Args: ${f.types.length ? `{ ${f.types.map((t, i) => `${f.names[i]}${i >= f.types.length - f.defaults ? '?' : ''}: ${tsType(t)}`).join('; ')} }` : 'Record<string, never>'}; Returns: ${tsType(f.result)} }`,
      )
      .join(';\n');
    await mkdir('frontend/src/types', { recursive: true });
    await writeFile(
      'frontend/src/types/database.generated.ts',
      `// Generated from versioned SQL via PostgreSQL catalog introspection. Run npm run db:types.\nexport type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];\nexport type Database = { public: { Tables: {\n${tables}\n}; Views: {${views}}; Functions: {\n${functions}\n}; Enums: Record<string, never>; CompositeTypes: Record<string, never> } };\nexport type Tables<T extends keyof (Database["public"]["Tables"] & Database["public"]["Views"])> = (Database["public"]["Tables"] & Database["public"]["Views"])[T]["Row"];\n`,
    );
    console.log(
      `Generated ${relations.filter((r) => r.kind === 'r').length} table types, ${relations.filter((r) => r.kind === 'v').length} views, ${foreignKeys.length} relationships and ${funcs.length} function types.`,
    );
  } finally {
    await db.close();
  }
}
void main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
