import { ValueTransformer } from 'typeorm';
import { Decimal, Money } from './money';

/**
 * Maps Oracle NUMBER(p, 2) columns to strict decimal.js Decimal instances
 * while persisting exact 2-decimal strings to avoid JS IEEE-754 float drift.
 */
export const decimalTransformer: ValueTransformer = {
  to(value?: Decimal | string | number | null): string | null {
    if (value === null || value === undefined) {
      return null;
    }
    return Money.toFixed2(value);
  },
  from(value?: string | number | Decimal | null): Decimal | null {
    if (value === null || value === undefined) {
      return null;
    }
    return Money.from(String(value));
  },
};

/**
 * Maps Oracle CHAR(1) 'Y' / 'N' columns to native TypeScript booleans.
 */
export const oracleBooleanTransformer: ValueTransformer = {
  to(value?: boolean | null): 'Y' | 'N' | null {
    if (value === null || value === undefined) {
      return null;
    }
    return value ? 'Y' : 'N';
  },
  from(value?: string | null): boolean {
    return value === 'Y';
  },
};
