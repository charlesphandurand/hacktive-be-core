import 'reflect-metadata';

// Ensure safe, deterministic test environment defaults
process.env.NODE_ENV = 'test';
process.env.SCHEDULER_ENABLED = 'false';
process.env.DIRECT_API_MOCK_MODE = 'true';
process.env.EXPO_PUSH_ENABLED = 'false';
process.env.TZ = 'Asia/Jakarta';
