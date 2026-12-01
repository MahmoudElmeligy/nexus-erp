// Starts a local PostgreSQL (no Docker needed) for development and tests.
const EmbeddedPostgres = require('embedded-postgres').default;
const fs = require('fs');
const dir = process.env.PGDIR || '/tmp/nexus-pg';
(async () => {
  const pg = new EmbeddedPostgres({ databaseDir: dir, user: 'nexus', password: 'nexus', port: 5433, persistent: true });
  if (!fs.existsSync(dir + '/PG_VERSION')) await pg.initialise();
  await pg.start();
  try { await pg.createDatabase('nexus'); } catch {}
  try { await pg.createDatabase('nexus_test'); } catch {}
  console.log('postgres ready on 5433');
  process.on('SIGTERM', async () => { await pg.stop(); process.exit(0); });
})();
