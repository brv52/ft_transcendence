// Integration tests: real Redis (scripts/test-services.sh) and the local Docker daemon.
module.exports = {
  rootDir: '.',
  testEnvironment: 'node',
  testMatch: ['<rootDir>/test/integration/**/*.spec.ts'],
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.json' }] },
  moduleFileExtensions: ['ts', 'js', 'json'],
  testTimeout: 60_000,
  collectCoverageFrom: ['src/docker-runtime.ts', 'src/redis-state.ts', 'src/ports.ts'],
  coverageThreshold: { global: { lines: 85 } },
};
