// Unit tests: src/**/*.spec.ts and test/unit (no external services).
const split = require('./test/coverage-split');

module.exports = {
  rootDir: '.',
  testEnvironment: 'node',
  testMatch: ['<rootDir>/src/**/*.spec.ts', '<rootDir>/test/unit/**/*.spec.ts'],
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.json' }] },
  moduleFileExtensions: ['ts', 'js', 'json'],
  collectCoverageFrom: split.unit,
  coverageThreshold: { global: { lines: 90, branches: 80, functions: 90, statements: 90 } },
  clearMocks: true,
};
