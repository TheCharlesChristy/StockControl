import { useEffect, useRef, useState } from "react";

import { ApiError, isQueued } from "../../api/ApiClient";
import { useApi } from "../../api/ApiContext";
import { formatAmount } from "../../components/DataStates";
import { usage, type TaskHandle } from "../../usage/tracker";
import { amountProblem, isToTake, planTake, type JobStockRow } from "./job-stock";

export interface StockPicking {
  /** The amount beside a ticked part, or undefined for one that is not ticked. */
  readonly amountOf: (row: JobStockRow) => string | undefined;
  readonly problemOf: (row: JobStockRow) => string | undefined;
  readonly toggle: (row: JobStockRow) => void;
  readonly setAmount: (row: JobStockRow, amount: string) => void;
  readonly count: number;
  readonly taking: boolean;
  readonly ready: boolean;
  /** Said once after a take that worked. */
  readonly taken: string | undefined;
  readonly dismissTaken: () => void;
  readonly take: () => Promise<void>;
}

const parts = (count: number): string => `${String(count)} ${count === 1 ? "part" : "parts"}`;

/**
 * Ticking parts off as they come off the shelf, then moving them all to site in
 * one press. Each part is its own movement on the server, so one that is
 * refused keeps its tick and says why while the rest still go.
 */
export function useStockPicking(
  rows: readonly JobStockRow[],
  waiting: ReadonlyMap<string, number>,
  onTaken: () => void,
): StockPicking {
  const api = useApi();
  const [ticked, setTicked] = useState<ReadonlyMap<string, string | null>>(new Map());
  const [refused, setRefused] = useState<ReadonlyMap<string, string>>(new Map());
  const [taking, setTaking] = useState(false);
  const [taken, setTaken] = useState<string | undefined>(undefined);
  const task = useRef<TaskHandle | null>(null);

  /* Read against the rows as they are now: somebody else may have taken a part since it was ticked. */
  const picked = rows.filter((row) => isToTake(row) && row.most > 0 && ticked.has(row.key));
  const picking = picked.length > 0;

  useEffect(() => {
    if (!picking) return undefined;
    const started = usage.startTask("take-to-site");
    task.current = started;

    return (): void => {
      started.abandon();
      task.current = null;
    };
  }, [picking]);

  /* An amount nobody has touched follows what is left, rather than freezing at what it was. */
  const amountOf = (row: JobStockRow): string | undefined =>
    picked.includes(row) ? (ticked.get(row.key) ?? String(row.most)) : undefined;

  const typedProblem = (row: JobStockRow): string | undefined => {
    const amount = amountOf(row);

    return amount === undefined ? undefined : amountProblem(row, amount);
  };

  const forgetRefusal = (key: string): void =>
    setRefused((current) => new Map([...current].filter(([other]) => other !== key)));

  const take = async (): Promise<void> => {
    setTaking(true);
    setTaken(undefined);
    const problems = new Map<string, string>();
    const done: string[] = [];
    let unreachable = false;
    let saved = false;

    for (const row of picked) {
      if (unreachable) break;
      try {
        for (const step of planTake(row, Number(amountOf(row)), waiting)) {
          const result = await api.collect(
            step.reservationId,
            { sourceLocationId: step.sourceLocationId, quantity: step.quantity },
            `Take ${formatAmount(step.quantity, row.unit)} × ${row.name} to site`,
          );
          saved ||= isQueued(result);
        }
        done.push(row.key);
      } catch (caught) {
        /* With nothing answering, asking for each of the rest would only make somebody wait longer. */
        unreachable = !(caught instanceof ApiError) || caught.status === 0;
        problems.set(
          row.key,
          caught instanceof ApiError ? caught.message : "Could not reach StockControl.",
        );
      }
    }

    if (problems.size === 0) task.current?.done();
    setTicked((current) => new Map([...current].filter(([key]) => !done.includes(key))));
    setRefused(problems);
    /* With no signal the frame already says it is saved on this phone, which is the truer thing to say. */
    setTaken(done.length === 0 || saved ? undefined : `${parts(done.length)} taken to site.`);
    setTaking(false);
    onTaken();
  };

  return {
    amountOf,
    problemOf: (row) => typedProblem(row) ?? refused.get(row.key),
    toggle: (row) => {
      forgetRefusal(row.key);
      setTicked((current) => {
        const next = new Map(current);
        if (!next.delete(row.key)) next.set(row.key, null);
        return next;
      });
    },
    setAmount: (row, amount) => {
      forgetRefusal(row.key);
      setTicked((current) => new Map(current).set(row.key, amount));
    },
    count: picked.length,
    taking,
    ready: picking && !taking && picked.every((row) => typedProblem(row) === undefined),
    taken,
    dismissTaken: () => setTaken(undefined),
    take,
  };
}

export const takeLabel = (picking: StockPicking): string =>
  picking.taking
    ? "Taking…"
    : picking.count === 0
      ? "Tick what you pick up"
      : `Take ${parts(picking.count)} to site`;
