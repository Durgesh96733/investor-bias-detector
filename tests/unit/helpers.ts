import { PriceBook } from '../../src/core/prices';
import { weekdayCalendar } from '../../src/core/sampleGen';
import type { PriceSeries, Side, Trade } from '../../src/core/types';

let rowCounter = 2;

export function t(date: string, symbol: string, side: Side, quantity: number, price: number, fees = 0): Trade {
  return { row: rowCounter++, date, symbol, side, quantity, price, fees, id: null };
}

export function resetRows(): void {
  rowCounter = 2;
}

export function series(symbol: string, dates: readonly string[], close: readonly number[], volume?: readonly number[]): PriceSeries {
  return { symbol, dates: [...dates], close: [...close], volume: volume ? [...volume] : close.map(() => 1000) };
}

/** Constant-price series over a calendar. */
export function flat(symbol: string, dates: readonly string[], price: number): PriceSeries {
  return series(
    symbol,
    dates,
    dates.map(() => price),
  );
}

export function book(...s: PriceSeries[]): PriceBook {
  return new PriceBook(s);
}

export const noTick = (): void => {};

export { weekdayCalendar };

export const TODAY = '2026-12-19';
