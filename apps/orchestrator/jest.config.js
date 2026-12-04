// Unit tests: no Docker, no Redis. Pure logic with in-memory fakes.
module.exports = {
  rootDir: '.',
  testEnvironment: 'node',
  testMatch: ['<rootDir>/src/**/*.spec.ts', '<rootDir>/test/unit/**/*.spec.ts'],
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.json' }] },
  moduleFileExtensions: ['ts', 'js', 'json'],
  // Docker/Redis adapters and the entrypoint are exercised by the integration suite.
  collectCoverageFrom: [
    'src/**/*.ts',
    '!src/main.ts',
    '!src/docker-runtime.ts',
    '!src/redis-state.ts',
    '!src/ports.ts',
  ],
  coverageThreshold: { global: { lines: 90, branches: 80, functions: 90, statements: 90 } },
  clearMocks: true,
};
