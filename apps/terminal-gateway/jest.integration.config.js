// Integration tests: the Lua scripts of the Redis store against a real Redis (scripts/test-services.sh).
module.exports = {
  rootDir: '.',
  testEnvironment: 'node',
  testMatch: ['<rootDir>/test/integration/**/*.spec.ts'],
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.json' }] },
  moduleFileExtensions: ['ts', 'js', 'json'],
  collectCoverageFrom: ['src/store.ts'],
  coverageThreshold: { global: { lines: 90 } },
  testTimeout: 20_000,
};
