/** @type {import('ts-jest').JestConfigWithTsJest} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/test'],
  testMatch: ['**/*.test.ts'],
  setupFilesAfterEnv: ['<rootDir>/test/setup.ts'],
  collectCoverageFrom: [
    'src/**/*.ts',
    'lib/**/*.ts',
    '!src/server.ts',
    '!**/*.d.ts',
  ],
  coverageDirectory: 'coverage',
  clearMocks: true,
};
