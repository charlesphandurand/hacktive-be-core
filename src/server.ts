import 'reflect-metadata';
import 'dotenv/config';
import http from 'http';
import { closeDatabase, initializeDatabase } from '../db/data-source';
import { logger } from '../lib/logger';
import { app } from './app';
import { startSchedulerCronJobs, stopSchedulerCronJobs } from './scheduler/scheduler.route';

let serverInstance: http.Server | null = null;
let shutdownHooksRegistered = false;

async function shutdown(signal: string): Promise<void> {
  logger.info('Received shutdown signal, closing HTTP server and DB pool', { signal });
  stopSchedulerCronJobs();

  if (serverInstance) {
    await new Promise<void>((resolve) => {
      serverInstance!.close(() => resolve());
    });
    serverInstance = null;
  }

  await closeDatabase();
  process.exit(0);
}

export async function startServer(): Promise<http.Server> {
  await initializeDatabase();
  startSchedulerCronJobs();

  const port = Number(process.env.PORT || 3000);
  serverInstance = app.listen(port, () => {
    logger.info('wondr SubSync core-be HTTP server listening', {
      port,
      env: process.env.NODE_ENV || 'development',
      tz: process.env.TZ || 'Asia/Jakarta',
    });
  });

  if (!shutdownHooksRegistered) {
    shutdownHooksRegistered = true;
    process.on('SIGINT', () => {
      void shutdown('SIGINT');
    });
    process.on('SIGTERM', () => {
      void shutdown('SIGTERM');
    });
  }

  return serverInstance;
}

if (require.main === module) {
  startServer().catch(async (err) => {
    logger.error('Failed to start core-be server', {
      error: err instanceof Error ? err.message : String(err),
    });
    await closeDatabase();
    process.exit(1);
  });
}
