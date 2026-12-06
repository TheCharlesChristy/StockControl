import type {
  DailyCostPoint,
  RailwayResource,
  RailwayResourceCost,
  RailwayServiceCost,
} from "@stockcontrol/contracts";
import { railwayResources } from "@stockcontrol/contracts";

import { roundUsd } from "./dates";
import { RAILWAY_MEASUREMENTS } from "./railway-pricing";

export interface UsageRow {
  readonly measurement: string;
  /** Null when Railway could not tie the usage to a service, as with some volumes. */
  readonly serviceId: string | null;
  readonly value: number;
}

export interface DailyUsage {
  readonly date: string;
  readonly rows: readonly UsageRow[];
}

export interface ServiceName {
  readonly id: string;
  readonly name: string;
}

export const UNATTRIBUTED_SERVICE_ID = "unattributed";
const MINUTES_PER_DAY = 1440;

interface Accumulator {
  readonly quantity: Record<RailwayResource, number>;
  readonly cost: Record<RailwayResource, number>;
  readonly daily: number[];
}

const emptyByResource = (): Record<RailwayResource, number> => ({
  cpu: 0,
  memory: 0,
  network: 0,
  volume: 0,
});

/** One row's dollar cost, or null when the measurement is not one we bill. */
export function rowCost(row: UsageRow): { resource: RailwayResource; cost: number } | null {
  const rule = RAILWAY_MEASUREMENTS[row.measurement];
  if (rule === undefined || !Number.isFinite(row.value) || row.value < 0) {
    return null;
  }
  return { resource: rule.resource, cost: row.value * rule.pricePerUnit };
}

export function costOfRows(rows: readonly UsageRow[]): number {
  return rows.reduce((sum, row) => sum + (rowCost(row)?.cost ?? 0), 0);
}

function resourceCosts(
  totals: Pick<Accumulator, "quantity" | "cost">,
): readonly RailwayResourceCost[] {
  return railwayResources.map((resource) => {
    const rule = Object.values(RAILWAY_MEASUREMENTS).find(
      (candidate) => candidate.resource === resource,
    );
    return {
      resource,
      costUsd: roundUsd(totals.cost[resource]),
      quantity: Math.round(totals.quantity[resource] * 1000) / 1000,
      unit: rule?.unit ?? "",
    };
  });
}

export interface RailwayAnalysis {
  readonly totalUsd: number;
  readonly byResource: readonly RailwayResourceCost[];
  readonly byService: readonly RailwayServiceCost[];
  readonly daily: readonly DailyCostPoint[];
}

/**
 * Turns per-day, per-service usage into costs by resource, by service and by
 * day. A service Railway no longer lists keeps its own row (as a removed
 * service) rather than being folded into "other", because a deleted service
 * that was expensive is exactly what an Admin wants to see.
 */
export function analyseRailwayUsage(
  days: readonly DailyUsage[],
  services: readonly ServiceName[],
  today: string,
): RailwayAnalysis {
  const names = new Map(services.map((service) => [service.id, service.name]));
  const perService = new Map<string, Accumulator>();
  const overall: Pick<Accumulator, "quantity" | "cost"> = {
    quantity: emptyByResource(),
    cost: emptyByResource(),
  };

  const accumulatorFor = (serviceId: string): Accumulator => {
    const existing = perService.get(serviceId);
    if (existing !== undefined) {
      return existing;
    }
    const created: Accumulator = {
      quantity: emptyByResource(),
      cost: emptyByResource(),
      daily: days.map(() => 0),
    };
    perService.set(serviceId, created);
    return created;
  };

  const daily: DailyCostPoint[] = [];

  days.forEach((day, index) => {
    let dayCost = 0;
    for (const row of day.rows) {
      const priced = rowCost(row);
      if (priced === null) {
        continue;
      }
      const serviceId = row.serviceId ?? UNATTRIBUTED_SERVICE_ID;
      const target = accumulatorFor(serviceId);
      target.quantity[priced.resource] += row.value;
      target.cost[priced.resource] += priced.cost;
      target.daily[index] = (target.daily[index] ?? 0) + priced.cost;
      overall.quantity[priced.resource] += row.value;
      overall.cost[priced.resource] += priced.cost;
      dayCost += priced.cost;
    }
    daily.push({ date: day.date, costUsd: roundUsd(dayCost), partial: day.date === today });
  });

  const totalMinutes = Math.max(1, days.length * MINUTES_PER_DAY);

  const byService: RailwayServiceCost[] = [...perService.entries()]
    .map(([serviceId, accumulator]) => {
      const cost = railwayResources.reduce((sum, resource) => sum + accumulator.cost[resource], 0);
      return {
        serviceId,
        name:
          serviceId === UNATTRIBUTED_SERVICE_ID
            ? "Storage and other (not tied to one service)"
            : (names.get(serviceId) ?? `Removed service (${serviceId.slice(0, 8)})`),
        costUsd: roundUsd(cost),
        byResource: resourceCosts(accumulator),
        dailyCostUsd: accumulator.daily.map(roundUsd),
        averageMemoryGb: Math.round((accumulator.quantity.memory / totalMinutes) * 1000) / 1000,
      };
    })
    .sort((left, right) => right.costUsd - left.costUsd);

  // A service with no usage at all still belongs in the list, so a sleeping
  // service shows as costing nothing instead of vanishing.
  for (const service of services) {
    if (!perService.has(service.id)) {
      byService.push({
        serviceId: service.id,
        name: service.name,
        costUsd: 0,
        byResource: resourceCosts({ quantity: emptyByResource(), cost: emptyByResource() }),
        dailyCostUsd: days.map(() => 0),
        averageMemoryGb: 0,
      });
    }
  }

  const totalUsd = railwayResources.reduce((sum, resource) => sum + overall.cost[resource], 0);

  return {
    totalUsd: roundUsd(totalUsd),
    byResource: resourceCosts(overall),
    byService,
    daily,
  };
}
