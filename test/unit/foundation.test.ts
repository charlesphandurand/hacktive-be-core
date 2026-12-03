import request from 'supertest';
import { AppDataSource } from '../../db/data-source';
import { ALL_ENTITIES } from '../../db/entities';
import { BadRequestError } from '../../lib/errors';
import { Decimal, Money } from '../../lib/money';
import { decimalTransformer, oracleBooleanTransformer } from '../../lib/oracle-transformers';
import { app } from '../../src/app';

describe('Foundation: Money (decimal.js), Transformers, DB Config & HTTP Bootstrap', () => {
  describe('Money strict arithmetic', () => {
    it('avoids IEEE-754 floating-point errors', () => {
      const result = Money.add('0.1', '0.2');
      expect(Money.toFixed2(result)).toBe('0.30');

      const totalDebited = Money.add('54990.00', '1500.00');
      expect(Money.toFixed2(totalDebited)).toBe('56490.00');
    });

    it('calculates exact percentage increase for >20% price hike boundary', () => {
      const exact20 = Money.percentIncrease('100000.00', '120000.00');
      expect(Money.toFixed2(exact20)).toBe('20.00');
      expect(Money.gt('120000.00', Money.mul('100000.00', '1.20'))).toBe(false);
      expect(Money.gt('120000.01', Money.mul('100000.00', '1.20'))).toBe(true);
    });

    it('rejects NaN, Infinity, empty strings, and division by zero', () => {
      expect(() => Money.from(Number.NaN)).toThrow(BadRequestError);
      expect(() => Money.from(Number.POSITIVE_INFINITY)).toThrow(BadRequestError);
      expect(() => Money.from('')).toThrow(BadRequestError);
      expect(() => Money.div('100.00', '0')).toThrow(BadRequestError);
    });
  });

  describe('Oracle TypeORM transformers', () => {
    it('round-trips Decimal values as fixed 2-decimal strings', () => {
      const dec = Money.from('8500000.00');
      expect(decimalTransformer.to(dec)).toBe('8500000.00');
      const restored = decimalTransformer.from('8500000.00') as Decimal;
      expect(restored).toBeInstanceOf(Decimal);
      expect(Money.eq(restored, '8500000.00')).toBe(true);
    });

    it('round-trips Oracle CHAR(1) Y/N flags to boolean', () => {
      expect(oracleBooleanTransformer.to(true)).toBe('Y');
      expect(oracleBooleanTransformer.to(false)).toBe('N');
      expect(oracleBooleanTransformer.from('Y')).toBe(true);
      expect(oracleBooleanTransformer.from('N')).toBe(false);
      expect(oracleBooleanTransformer.from(null)).toBe(false);
    });
  });

  describe('TypeORM DataSource & 11-Entity Registry', () => {
    it('registers all 11 Oracle entities with synchronize strictly disabled', () => {
      expect(ALL_ENTITIES).toHaveLength(11);
      expect(AppDataSource.options.type).toBe('oracle');
      expect(AppDataSource.options.synchronize).toBe(false);
      expect(AppDataSource.options.migrationsTableName).toBe('TYPEORM_MIGRATIONS');
    });
  });

  describe('Express app factory (Supertest)', () => {
    it('GET /health returns 200 with standard envelope and disconnected DB status before init', async () => {
      const res = await request(app).get('/health');
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.service).toBe('wondr-subsync-core-be');
      expect(res.body.data.database).toBe('disconnected');
      expect(res.headers['x-request-id']).toBeTruthy();
    });

    it('GET /api/v1 returns 200 API banner', async () => {
      const res = await request(app).get('/api/v1');
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.version).toBe('1.0.0');
    });

    it('returns 404 standard error envelope for unknown routes', async () => {
      const res = await request(app).get('/api/v1/non-existent');
      expect(res.status).toBe(404);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe('ROUTE_NOT_FOUND');
      expect(res.body.error.requestId).toBeTruthy();
    });
  });
});
