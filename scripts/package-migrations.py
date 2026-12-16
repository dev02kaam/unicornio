"""Build the PostgreSQL handoff from the same migrations used by npm run migrate."""
import hashlib
import json
import re
import subprocess
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


ROOT = Path(__file__).resolve().parents[1]
POSTCHECK = "docs/postcheck-migracion-bbdd.sql"
FILES = (
    ".node-version",
    "package.json",
    "package-lock.json",
    "scripts/migrate.js",
    "server/migrations/index.js",
    "docs/entrega-migracion-bbdd.md",
    "docs/preflight-migracion-bbdd.sql",
    POSTCHECK,
)


def load_migrations():
    result = subprocess.run(
        ["node", "-e", "process.stdout.write(JSON.stringify(require('./server/migrations').migrations))"],
        cwd=ROOT, check=True, stdout=subprocess.PIPE,
    )
    migrations = json.loads(result.stdout)
    ids = [migration["id"] for migration in migrations]
    for number, identifier in enumerate(ids, 1):
        if not re.fullmatch(rf"{number:03d}-[a-z0-9-]+", identifier):
            raise ValueError(f"Secuencia de migraciones incorrecta en {identifier}")
    check = (ROOT / POSTCHECK).read_text(encoding="utf-8")
    if not ids or ids != re.findall(r"\('(\d{3}-[a-z0-9-]+)'\)", check):
        raise ValueError(f"Revisar el listado de migraciones de {POSTCHECK}")
    return migrations


def render_sql(migrations):
    ids = ",\n    ".join(f"'{m['id']}'" for m in migrations)
    steps = []
    for number, migration in enumerate(migrations, 1):
        delimiter = f"$migration_{number:03d}$"
        sql = migration["sql"]
        if not sql.strip() or delimiter in sql or "$unicornio_bundle$" in sql:
            raise ValueError(f"Revisar SQL de {migration['id']}")
        steps.append(f"""
  IF applied_count < {number} THEN
    RAISE NOTICE 'Aplicando %', expected[{number}];
    EXECUTE {delimiter}
{sql}
{delimiter};
    INSERT INTO unicornio_migrations (id) VALUES (expected[{number}]);
  END IF;
""")
    return f"""-- Generado por scripts/package-migrations.py. Ejecutar completo con el rol DDL.
-- Revisar antes docs/entrega-migracion-bbdd.md y docs/preflight-migracion-bbdd.sql.
BEGIN;
SET LOCAL client_encoding = 'UTF8';
DO $unicornio_bundle$
DECLARE
  target_schema name := current_schema();
  expected text[] := ARRAY[
    {ids}
  ];
  applied text[];
  applied_count integer;
BEGIN
  IF target_schema IS NULL OR to_regclass('unicornio_migrations') IS DISTINCT FROM
      to_regclass(format('%I.unicornio_migrations', target_schema)) THEN
    RAISE EXCEPTION 'Verifica el esquema activo y el registro de migraciones.';
  END IF;
  PERFORM set_config('search_path', format('%I, pg_temp', target_schema), true);
  CREATE TABLE IF NOT EXISTS unicornio_migrations (
    id text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now()
  );
  LOCK TABLE unicornio_migrations IN SHARE ROW EXCLUSIVE MODE;
  SELECT coalesce(array_agg(id ORDER BY id), ARRAY[]::text[]) INTO applied FROM unicornio_migrations;
  applied_count := cardinality(applied);
  IF applied <> expected[1:applied_count] THEN
    RAISE EXCEPTION 'El historial contiene huecos o versiones desconocidas. Revisa unicornio_migrations.';
  END IF;
  IF applied_count = 0 AND EXISTS (
    SELECT 1 FROM pg_tables WHERE schemaname = target_schema
      AND starts_with(tablename, 'unicornio_') AND tablename <> 'unicornio_migrations'
  ) THEN
    RAISE EXCEPTION 'Existen tablas de Unicornio sin historial. Revisa el origen de los datos.';
  END IF;
{''.join(steps)}
END
$unicornio_bundle$;
COMMIT;
SELECT current_database(), current_schema(), count(*) AS applied_migrations FROM unicornio_migrations;
"""


def main():
    migrations = load_migrations()
    versions = f"001-{len(migrations):03d}"
    output = ROOT / f"entrega-migracion-bbdd-{versions}.zip"
    paths = [*FILES, *(f"server/migrations/{m['id']}.js" for m in migrations)]
    files = {path: (ROOT / path).read_text(encoding="utf-8").encode("utf-8") for path in paths}
    files[f"migracion-unicornio-{versions}.sql"] = render_sql(migrations).encode("utf-8")
    files["SHA256SUMS"] = "".join(
        f"{hashlib.sha256(data).hexdigest()}  {name}\n" for name, data in files.items()
    ).encode("ascii")
    with ZipFile(output, "w") as archive:
        for name, data in files.items():
            entry = ZipInfo(name)
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, data, compress_type=ZIP_DEFLATED)
    print(f"{output.name}  SHA-256 {hashlib.sha256(output.read_bytes()).hexdigest()}")


if __name__ == "__main__":
    main()
