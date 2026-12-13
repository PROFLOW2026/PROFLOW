/**
 * Applies the migration chain to the disposable private-works Postgres only.
 * The URL is hardcoded. This file does not read .env or .env.local.
 */
import { execFileSync } from 'node:child_process';
import postgres from 'postgres';
import { applySqlMigrationsPostgres } from '../../setup/database';

const published = execFileSync('docker', ['port', 'exlfy-private-works-test', '5432/tcp'], {
  encoding: 'utf8',
}).trim();
if (!published.split('\n').some((line) => line.trim() === '127.0.0.1:55433')) {
  throw new Error('refusing SQL: container port is not 127.0.0.1:55433');
}

const url = new URL('postgres://postgres:postgres@127.0.0.1:55433/private_works_test');

if (url.hostname !== '127.0.0.1' || url.port !== '55433' || url.pathname !== '/private_works_test') {
  throw new Error('refusing SQL: target is not the isolated private-works database');
}

const client = postgres(url.toString(), { max: 1, prepare: false, onnotice: () => {} });

const identity = await client<{ db: string; port: number }[]>`
  select current_database() as db, inet_server_port() as port
`;
const row = identity[0];
if (!row || row.db !== 'private_works_test' || row.port !== 5432) {
  await client.end();
  throw new Error('refusing SQL: server identity is not the isolated database');
}

console.log(`ISOLATED=YES db=${row.db} host=127.0.0.1 mapped_port=55433`);
await applySqlMigrationsPostgres(client);
const applied = await client<{ tag: string }[]>`
  select hash as tag from drizzle.__drizzle_migrations order by created_at desc limit 1
`;
console.log(`MIGRATIONS=APPLIED latest_hash_present=${Boolean(applied[0]?.tag)}`);
await client.end();
