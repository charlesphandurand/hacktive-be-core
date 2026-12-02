import Decimal from 'decimal.js';
import { BadRequestError } from './errors';

Decimal.set({
  precision: 20,
  rounding: Decimal.ROUND_HALF_UP,
  toExpNeg: -9,
  toExpPos: 20,
});

export { Decimal };

/**
 * Strict arbitrary-precision money helper backed by decimal.js.
 * Native JS float arithmetic (+, -, *, /, parseFloat) is forbidden for money values.
 */
export const Money = {
  /**
   * Parses a numeric string, number, or Decimal into a validated finite Decimal.
   */
  from(value: Decimal.Value): Decimal {
    if (value === null || value === undefined) {
      throw new BadRequestError('INVALID_MONEY_VALUE', 'Monetary value cannot be null or undefined');
    }

    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (!trimmed) {
        throw new BadRequestError('INVALID_MONEY_VALUE', 'Monetary value cannot be empty');
      }
      value = trimmed;
    }

    if (typeof value === 'number' && !Number.isFinite(value)) {
      throw new BadRequestError('INVALID_MONEY_VALUE', 'Monetary value must be finite');
    }

    let parsed: Decimal;
    try {
      parsed = new Decimal(value);
    } catch {
      throw new BadRequestError('INVALID_MONEY_VALUE', `Invalid monetary value: ${String(value)}`);
    }

    if (!parsed.isFinite()) {
      throw new BadRequestError('INVALID_MONEY_VALUE', 'Monetary value must be finite');
    }

    return parsed;
  },

  add(a: Decimal.Value, b: Decimal.Value): Decimal {
    return Money.from(a).plus(Money.from(b));
  },

  sub(a: Decimal.Value, b: Decimal.Value): Decimal {
    return Money.from(a).minus(Money.from(b));
  },

  mul(a: Decimal.Value, b: Decimal.Value): Decimal {
    return Money.from(a).times(Money.from(b));
  },

  div(a: Decimal.Value, b: Decimal.Value): Decimal {
    const divisor = Money.from(b);
    if (divisor.isZero()) {
      throw new BadRequestError('DIVISION_BY_ZERO', 'Cannot divide monetary value by zero');
    }
    return Money.from(a).dividedBy(divisor);
  },

  gte(a: Decimal.Value, b: Decimal.Value): boolean {
    return Money.from(a).gte(Money.from(b));
  },

  gt(a: Decimal.Value, b: Decimal.Value): boolean {
    return Money.from(a).gt(Money.from(b));
  },

  lte(a: Decimal.Value, b: Decimal.Value): boolean {
    return Money.from(a).lte(Money.from(b));
  },

  lt(a: Decimal.Value, b: Decimal.Value): boolean {
    return Money.from(a).lt(Money.from(b));
  },

  eq(a: Decimal.Value, b: Decimal.Value): boolean {
    return Money.from(a).eq(Money.from(b));
  },

  isPositive(a: Decimal.Value): boolean {
    return Money.from(a).gt(0);
  },

  isNonNegative(a: Decimal.Value): boolean {
    return Money.from(a).gte(0);
  },

  /**
   * Formats a monetary value to a fixed 2-decimal string (e.g., "54990.00") using ROUND_HALF_UP.
   */
  toFixed2(value: Decimal.Value): string {
    return Money.from(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
  },

  sum(values: Decimal.Value[]): Decimal {
    return values.reduce<Decimal>((acc, current) => acc.plus(Money.from(current)), new Decimal(0));
  },

  /**
   * Computes percentage increase: ((current - previous) / previous) * 100.
   * Returns 0 when previous <= 0.
   */
  percentIncrease(previous: Decimal.Value, current: Decimal.Value): Decimal {
    const prev = Money.from(previous);
    if (prev.lte(0)) {
      return new Decimal(0);
    }
    const curr = Money.from(current);
    return curr.minus(prev).dividedBy(prev).times(100);
  },
};
