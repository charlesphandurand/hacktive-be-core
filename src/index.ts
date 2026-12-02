import 'reflect-metadata';
import 'dotenv/config';
import { AppDataSource } from '../db/data-source';
import { logger } from '../lib/logger';
import { app, createApp } from './app';
import { startServer } from './server';

export { app, createApp, startServer, AppDataSource };

if (require.main === module) {
  startServer().catch((err) => {
    logger.error('Fatal startup error', {
      error: err instanceof Error ? err.message : String(err),
    });
    process.exit(1);
  });
}
