// Unit + HTTP/WebSocket tests against a fake ttyd (no Redis, no Docker).
module.exports = {
  rootDir: '.',
  testEnvironment: 'node',
  testMatch: ['<rootDir>/test/*.spec.ts'],
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.json' }] },
  moduleFileExtensions: ['ts', 'js', 'json'],
  // The Redis adapter is exercised by the integration suite.
  collectCoverageFrom: ['src/**/*.ts', '!src/main.ts', '!src/store.ts'],
  coverageThreshold: { global: { lines: 90, branches: 80, functions: 90, statements: 90 } },
  testTimeout: 20_000,
  clearMocks: true,
};
