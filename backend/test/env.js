const fs = require('fs'); const os = require('os'); const path = require('path');
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = fs.readFileSync(path.join(os.tmpdir(), 'nexus-test-url'), 'utf8');
process.env.JWT_ACCESS_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.ACCESS_TTL_SECONDS = '900';
