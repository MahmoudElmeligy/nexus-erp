// Starts a throwaway real PostgreSQL, applies the migrations, and stops it after the tests.
const EmbeddedPostgres = require('embedded-postgres').default;
const { execSync } = require('child_process');
const fs = require('fs'); const os = require('os'); const path = require('path');
module.exports = async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-test-pg-'));
  const port = 5440 + Math.floor(Math.random() * 500);
  const pg = new EmbeddedPostgres({ databaseDir: dir, user: 'nexus', password: 'nexus', port, persistent: false });
  await pg.initialise(); await pg.start(); await pg.createDatabase('nexus_test');
  const url = `postgresql://nexus:nexus@localhost:${port}/nexus_test`;
  process.env.DATABASE_URL = url;
  execSync('npx prisma migrate deploy', { env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe' });
  global.__PG__ = pg; global.__PGDIR__ = dir;
  fs.writeFileSync(path.join(os.tmpdir(), 'nexus-test-url'), url);
};
