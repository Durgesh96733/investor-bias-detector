import { daysBetween } from './dates';
import type { CostMethod, Trade } from './types';

/**
 * Cost-basis ledger. Buy fees are added to cost; sell fees reduce proceeds.
 * - average: one pooled cost per symbol; a sale removes cost pro rata.
 * - fifo: lots are consumed oldest first; remaining cost = sum of remaining lots.
 * Trades must already be sorted (compareTrades) and free of oversells.
 */

export interface PositionSnapshot {
  qty: number;
  costPerShare: number;
  openDate: string;
}

export interface SellRecord {
  trade: Trade;
  /** Cost per share of the shares sold, under the chosen method (incl. buy fees). */
  costPerShare: number;
  /** Proceeds per share net of sell fees. */
  proceedsPerShare: number;
  realizedPnl: number;
  closedPosition: boolean;
}

export interface DayRecord {
  date: string;
  /** Positions held at the start of the day — recorded only on days with sales. */
  start: ReadonlyMap<string, PositionSnapshot> | null;
  buys: Trade[];
  sells: SellRecord[];
}

export interface RoundTrip {
  symbol: string;
  openDate: string;
  closeDate: string;
  holdingDays: number;
  pnl: number;
  rows: number[];
}

export interface LedgerResult {
  method: CostMethod;
  days: DayRecord[];
  roundTrips: RoundTrip[];
  open: Map<string, PositionSnapshot>;
}

interface Lot {
  qty: number;
  cps: number;
}

class Position {
  qty = 0;
  totalCost = 0;
  lots: Lot[] = [];
  openDate = '';
  tripPnl = 0;
  tripRows: number[] = [];

  snapshot(): PositionSnapshot {
    return { qty: this.qty, costPerShare: this.totalCost / this.qty, openDate: this.openDate };
  }
}

export function runLedger(trades: readonly Trade[], method: CostMethod): LedgerResult {
  const positions = new Map<string, Position>();
  const days: DayRecord[] = [];
  const roundTrips: RoundTrip[] = [];

  let i = 0;
  while (i < trades.length) {
    const date = (trades[i] as Trade).date;
    let j = i;
    while (j < trades.length && (trades[j] as Trade).date === date) j++;
    const dayTrades = trades.slice(i, j);
    i = j;

    const hasSell = dayTrades.some((t) => t.side === 'SELL');
    let start: Map<string, PositionSnapshot> | null = null;
    if (hasSell) {
      start = new Map();
      for (const [sym, p] of positions) if (p.qty > 0) start.set(sym, p.snapshot());
    }
    const day: DayRecord = { date, start, buys: [], sells: [] };

    for (const t of dayTrades) {
      let p = positions.get(t.symbol);
      if (!p) {
        p = new Position();
        positions.set(t.symbol, p);
      }
      if (t.side === 'BUY') {
        if (p.qty === 0) {
          p.openDate = t.date;
          p.tripPnl = 0;
          p.tripRows = [];
        }
        const cost = t.quantity * t.price + t.fees;
        p.qty += t.quantity;
        p.totalCost += cost;
        p.lots.push({ qty: t.quantity, cps: cost / t.quantity });
        p.tripRows.push(t.row);
        day.buys.push(t);
        continue;
      }
      if (t.quantity > p.qty) throw new Error(`Ledger: oversell on row ${t.row}`);
      let costSold: number;
      if (method === 'average') {
        costSold = (p.totalCost * t.quantity) / p.qty;
        // keep lots consistent for completeness (not used for average cost)
        consumeLots(p.lots, t.quantity);
        p.totalCost -= costSold;
      } else {
        costSold = consumeLots(p.lots, t.quantity);
        p.totalCost = p.lots.reduce((s, l) => s + l.qty * l.cps, 0);
      }
      p.qty -= t.quantity;
      const proceeds = t.quantity * t.price - t.fees;
      const pnl = proceeds - costSold;
      p.tripPnl += pnl;
      p.tripRows.push(t.row);
      const closed = p.qty === 0;
      day.sells.push({
        trade: t,
        costPerShare: costSold / t.quantity,
        proceedsPerShare: proceeds / t.quantity,
        realizedPnl: pnl,
        closedPosition: closed,
      });
      if (closed) {
        roundTrips.push({
          symbol: t.symbol,
          openDate: p.openDate,
          closeDate: t.date,
          holdingDays: daysBetween(p.openDate, t.date),
          pnl: p.tripPnl,
          rows: p.tripRows,
        });
        p.totalCost = 0;
        p.lots = [];
      }
    }
    days.push(day);
  }

  const open = new Map<string, PositionSnapshot>();
  for (const [sym, p] of positions) if (p.qty > 0) open.set(sym, p.snapshot());
  return { method, days, roundTrips, open };
}

/** Remove `qty` shares from the front of `lots`; returns their total cost. */
function consumeLots(lots: Lot[], qty: number): number {
  let remaining = qty;
  let cost = 0;
  while (remaining > 0) {
    const lot = lots[0];
    if (!lot) throw new Error('Ledger: lots exhausted');
    const take = Math.min(lot.qty, remaining);
    cost += take * lot.cps;
    lot.qty -= take;
    remaining -= take;
    if (lot.qty === 0) lots.shift();
  }
  return cost;
}
