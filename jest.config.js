/** @type {import('jest').Config} */
const shared = {
  testEnvironment: 'node',
  transform: {},
  moduleFileExtensions: ['js', 'json'],
};

export default {
  testTimeout: 120000,
  collectCoverageFrom: [
    'services/*/src/**/*.js',
    'packages/*/src/**/*.js',
    'serverless/src/gateway.js',
    '!**/server.js',
    '!**/db/knexfile.js',
    '!**/db/migrate.js',
    '!**/db/migrations/**',
    '!**/db/seeds/**',
  ],
  coverageReporters: ['text-summary', 'lcov', 'json-summary'],
  coverageDirectory: 'coverage',
  projects: [
    {
      ...shared,
      displayName: 'unit',
      testMatch: ['<rootDir>/{packages,services}/*/tests/unit/**/*.test.js'],
    },
    {
      ...shared,
      displayName: 'integration',
      testMatch: [
        '<rootDir>/{packages,services}/*/tests/integration/**/*.test.js',
        '<rootDir>/serverless/tests/integration/**/*.test.js',
      ],
    },
  ],
};
