import type {
  JobDetailView,
  LocationBalanceView,
  ReservationView,
  StoreHoldingView,
} from "@stockcontrol/contracts";

import { formatAmount } from "../../components/DataStates";
import type { QueuedCommand } from "../../offline/storage";

/**
 * One part on a job, with everything the job knows about it. The job page used
 * to show "committed" and "already at site" as two tables listing the same
 * parts, which meant reading both and matching them up by eye.
 */
export interface JobStockRow {
  readonly key: string;
  readonly itemId: string | undefined;
  readonly name: string;
  readonly unit: string | undefined;
  readonly open: readonly ReservationView[];
  readonly balance: LocationBalanceView | undefined;
  readonly setAside: number;
  readonly onSite: number;
  /** Set aside and not yet taken, leaving out what this phone has still to send. */
  readonly left: number;
  readonly waitingToSend: number;
  /** The most that can be taken now: what is left, or less when the stores are short. */
  readonly most: number;
}

/** One movement for the server: part of one reservation, out of one store. */
export interface TakeStep {
  readonly reservationId: string;
  readonly sourceLocationId: string;
  readonly sourceCode: string;
  readonly quantity: string;
}

/*
 * The ledger keeps three decimals. Counting in thousandths keeps 0.1 + 0.2 from
 * becoming a quantity the server refuses.
 */
const toThousandths = (value: string | number): number => Math.round(Number(value) * 1000);
const fromThousandths = (value: number): number => value / 1000;

const total = (values: readonly (string | number)[]): number =>
  values.reduce<number>((sum, value) => sum + toThousandths(value), 0);

/**
 * What has been taken with no signal and not yet sent, by reservation. The page
 * still shows the figures from before, so without this the same parts look
 * untaken and are easily booked a second time. One the server refused does not
 * count: it never moved.
 */
export function waitingToSend(queue: readonly QueuedCommand[]): ReadonlyMap<string, number> {
  const waiting = new Map<string, number>();

  for (const command of queue) {
    const id = /^\/reservations\/(.+)\/collect$/u.exec(command.path)?.[1];
    const quantity = Number(command.body["quantity"]);
    if (id === undefined || command.status !== "waiting" || !Number.isFinite(quantity)) continue;
    waiting.set(id, (waiting.get(id) ?? 0) + quantity);
  }

  return waiting;
}

/**
 * Every reservation of one part lists the same stores, so the first that has
 * them speaks for all. Undefined is a page this phone saved before the stores
 * were sent, which is not the same as there being none.
 */
export const storesOf = (
  open: readonly ReservationView[],
): readonly StoreHoldingView[] | undefined =>
  open.find((reservation) => reservation.stores !== undefined)?.stores;

export function buildJobStockRows(
  job: JobDetailView,
  waiting: ReadonlyMap<string, number> = new Map(),
): readonly JobStockRow[] {
  const open = new Map<string, readonly ReservationView[]>();
  for (const reservation of job.reservations) {
    if (reservation.status !== "Open") continue;
    open.set(reservation.itemId, [...(open.get(reservation.itemId) ?? []), reservation]);
  }
  const balances = new Map<string, LocationBalanceView>();
  for (const balance of job.jobSiteStock) {
    balances.set(balance.itemId ?? balance.locationName, balance);
  }

  return [...new Set([...open.keys(), ...balances.keys()])].map((key) => {
    const reservations = open.get(key) ?? [];
    const balance = balances.get(key);
    /* A part that has all been taken has no open line, but an earlier one still knows its name. */
    const known = job.reservations.find((reservation) => reservation.itemId === key);
    const unsent = total(reservations.map((reservation) => waiting.get(reservation.id) ?? 0));
    const left = Math.max(
      0,
      total(reservations.map((reservation) => reservation.quantityOutstanding)) - unsent,
    );
    const inStores = total((storesOf(reservations) ?? []).map((store) => store.quantity)) - unsent;

    return {
      key,
      itemId: known?.itemId ?? balance?.itemId,
      name: known?.itemName ?? balance?.locationName ?? "",
      unit: known?.unit ?? balance?.unit,
      open: reservations,
      balance,
      setAside: fromThousandths(
        total(reservations.map((reservation) => reservation.quantityReserved)),
      ),
      onSite: balance === undefined ? 0 : Number(balance.quantity),
      left: fromThousandths(left),
      waitingToSend: fromThousandths(unsent),
      most: fromThousandths(Math.max(0, Math.min(left, inStores))),
    };
  });
}

/** Still something to fetch, or taken on this phone and not sent yet. */
export const isToTake = (row: JobStockRow): boolean => row.left > 0 || row.waitingToSend > 0;

/**
 * Turns "take this many" into the movements that do it. Somebody at a shelf
 * thinks of one part and one number; the ledger needs each reservation and each
 * store by name. The fullest store goes first, so one stop is enough whenever
 * one store can fill it.
 */
export function planTake(
  row: JobStockRow,
  quantity: number,
  waiting: ReadonlyMap<string, number> = new Map(),
): readonly TakeStep[] {
  const stores = (storesOf(row.open) ?? []).map((store) => ({
    store,
    left: toThousandths(store.quantity),
  }));
  const steps: TakeStep[] = [];
  let wanted = toThousandths(quantity);

  for (const reservation of row.open) {
    let owed = Math.min(
      wanted,
      toThousandths(reservation.quantityOutstanding) -
        toThousandths(waiting.get(reservation.id) ?? 0),
    );
    for (const source of stores) {
      const part = Math.min(owed, source.left);
      if (part <= 0) continue;
      steps.push({
        reservationId: reservation.id,
        sourceLocationId: source.store.locationId,
        sourceCode: source.store.code,
        quantity: String(fromThousandths(part)),
      });
      source.left -= part;
      owed -= part;
      wanted -= part;
    }
  }

  return steps;
}

/** What is wrong with the amount typed for a part, in the words shown under it. */
export function amountProblem(row: JobStockRow, typed: string): string | undefined {
  const amount = Number(typed);

  /* Three decimals is what the ledger keeps; the server refuses a fourth. */
  if (!/^\d*\.?\d{0,3}$/u.test(typed.trim()) || !(amount > 0)) {
    return "Enter how many you are taking.";
  }
  if (amount > row.most) {
    const most = formatAmount(String(row.most), row.unit);

    return row.most < row.left ? `Only ${most} in the store.` : `Only ${most} to take.`;
  }

  return undefined;
}

/** One more or one fewer, never past what can be taken and never down to nothing. */
export function stepAmount(row: JobStockRow, typed: string, by: 1 | -1): string {
  const current = Number(typed);
  const next = (Number.isFinite(current) ? toThousandths(current) : 0) + by * 1000;
  const most = toThousandths(row.most);

  return String(fromThousandths(Math.min(most, Math.max(Math.min(1000, most), next))));
}
