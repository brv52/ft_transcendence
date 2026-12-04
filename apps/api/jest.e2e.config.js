// End-to-end tests: test/**/*.e2e-spec.ts against real Postgres/Redis (scripts/test-services.sh).
module.exports = {
  rootDir: '.',
  testEnvironment: 'node',
  testMatch: ['<rootDir>/test/**/*.e2e-spec.ts'],
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.json' }] },
  moduleFileExtensions: ['ts', 'js', 'json'],
  globalSetup: '<rootDir>/test/e2e/global-setup.ts',
  testTimeout: 30000,
  maxWorkers: 1,
};
