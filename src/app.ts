import crypto from 'crypto';
import cors from 'cors';
import express, { Express, NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { checkDatabaseHealth } from '../db/data-source';
import { NotFoundError } from '../lib/errors';
import { errorHandler } from '../lib/middleware/error-handler';
import { sendSuccess } from '../lib/response';
import apiV1Router from './routes';

function parseAllowedOrigins(): string[] {
  const raw = process.env.ALLOWED_ORIGINS || 'http://localhost:5173,http://localhost:3001';
  return raw
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}

/**
 * Builds and returns the Express application without binding a port or starting cron jobs.
 * Imported directly by Supertest integration tests and src/server.ts.
 */
export function createApp(): Express {
  const app = express();
  app.set('trust proxy', 1);
  const allowedOrigins = parseAllowedOrigins();

  app.use(helmet());
  app.use(
    cors({
      origin(origin, callback) {
        // Allow non-browser clients (mobile apps, curl, Postman, Supertest) and allowlisted web origins
        if (!origin || allowedOrigins.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(new Error(`Origin ${origin} not allowed by CORS`));
      },
      credentials: true,
    })
  );
  app.use(express.json({ limit: '1mb' }));

  app.use((req: Request, res: Response, next: NextFunction) => {
    const incomingId = req.header('x-request-id');
    const requestId = incomingId && incomingId.trim() ? incomingId.trim() : crypto.randomUUID();
    req.requestId = requestId;
    res.setHeader('x-request-id', requestId);
    next();
  });

  app.get('/health', async (_req: Request, res: Response) => {
    const dbStatus = await checkDatabaseHealth();
    const overallStatus = dbStatus === 'degraded' ? 'degraded' : 'ok';
    sendSuccess(res, 200, 'Health check completed', {
      service: 'wondr-subsync-core-be',
      status: overallStatus,
      database: dbStatus,
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/v1', apiV1Router);

  app.use((req: Request, _res: Response, next: NextFunction) => {
    next(new NotFoundError('ROUTE_NOT_FOUND', `Route ${req.method} ${req.originalUrl} not found`));
  });

  app.use(errorHandler);

  return app;
}

export const app = createApp();
export default app;
