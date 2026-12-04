// Files whose behaviour depends on Postgres/Redis are measured by the e2e suite; everything
// else by unit tests. Together they cover all of src/.
const integration = [
  'src/**/*.controller.ts',
  'src/auth/auth.service.ts',
  'src/auth/refresh-token.service.ts',
  'src/auth/session-version.service.ts',
  'src/auth/lockout.service.ts',
  'src/auth/two-factor.service.ts',
  'src/audit/audit.service.ts',
  'src/prisma/prisma.service.ts',
  'src/redis/redis.module.ts',
  'src/docs/swagger.ts',
  'src/seed/seed.service.ts',
  'src/challenges/challenge-import.service.ts',
  'src/seed/seed.data.ts',
  'src/prisma/migrations.ts',
  'src/teams/*.service.ts',
  'src/users/*.service.ts',
  'src/admin/*.service.ts',
  'src/notifications/*.service.ts',
  'src/ctf/*.service.ts',
  'src/categories/*.service.ts',
  'src/scoring/scoring.service.ts',
  'src/challenges/challenges.service.ts',
  'src/challenges/author-challenges.service.ts',
  'src/files/files.service.ts',
  'src/instances/*.service.ts',
  'src/redis/lock.ts',
  'src/realtime/realtime.gateway.ts',
  'src/realtime/presence.service.ts',
];
const common = [
  '!src/main.ts',
  '!src/seed.ts',
  '!src/**/*.module.ts',
  '!src/**/index.ts',
  '!src/**/*.types.ts',
];
module.exports = {
  unit: [
    'src/**/*.ts',
    ...common,
    ...integration.map((g) => `!${g}`),
    'src/health/health.controller.ts',
  ],
  e2e: [...integration, '!src/health/health.controller.ts', 'src/redis/redis.module.ts'],
};
