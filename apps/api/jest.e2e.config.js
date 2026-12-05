// End-to-end tests: test/**/*.e2e-spec.ts against real Postgres/Redis (scripts/test-services.sh).
const split = require('./test/coverage-split');

module.exports = {
  rootDir: '.',
  testEnvironment: 'node',
  testMatch: ['<rootDir>/test/**/*.e2e-spec.ts'],
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.json' }] },
  moduleFileExtensions: ['ts', 'js', 'json'],
  globalSetup: '<rootDir>/test/e2e/global-setup.ts',
  setupFilesAfterEnv: ['<rootDir>/test/e2e/fixed-hour.ts'],
  collectCoverageFrom: split.e2e,
  coverageDirectory: 'coverage-e2e',
  coverageThreshold: { global: { lines: 85, branches: 70, functions: 85, statements: 85 } },
  testTimeout: 30000,
  maxWorkers: 1,
};
