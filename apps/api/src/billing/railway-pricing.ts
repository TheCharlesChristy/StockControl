import type { RailwayResource } from "@stockcontrol/contracts";

/**
 * Railway's published usage prices, from docs.railway.com/pricing/plans
 * ("Resource usage pricing"). They are the same on every plan; the plan only
 * changes how much usage the subscription fee already covers.
 *
 * Railway bills per minute, so the API's CPU, memory and disk figures are
 * treated as amounts accumulated per minute (vCPU-minutes, GB-minutes) and
 * network as gigabytes. If Railway ever reports them in other units, the
 * reconciliation against its own total is what makes that visible instead of
 * leaving the page quietly wrong.
 */
export const RAILWAY_PRICES_USD = {
  cpuPerVcpuMinute: 0.000463,
  memoryPerGbMinute: 0.000231,
  networkPerGb: 0.05,
  volumePerGbMinute: 0.000003472222222,
} as const;

export interface RailwayMeasurementRule {
  readonly resource: RailwayResource;
  readonly unit: string;
  readonly pricePerUnit: number;
}

/** Keys are Railway's `MetricMeasurement` names. */
export const RAILWAY_MEASUREMENTS: Readonly<Record<string, RailwayMeasurementRule>> = {
  CPU_USAGE: {
    resource: "cpu",
    unit: "vCPU-minutes",
    pricePerUnit: RAILWAY_PRICES_USD.cpuPerVcpuMinute,
  },
  MEMORY_USAGE_GB: {
    resource: "memory",
    unit: "GB-minutes",
    pricePerUnit: RAILWAY_PRICES_USD.memoryPerGbMinute,
  },
  NETWORK_TX_GB: {
    resource: "network",
    unit: "GB sent",
    pricePerUnit: RAILWAY_PRICES_USD.networkPerGb,
  },
  DISK_USAGE_GB: {
    resource: "volume",
    unit: "GB-minutes",
    pricePerUnit: RAILWAY_PRICES_USD.volumePerGbMinute,
  },
};

export const RAILWAY_MEASUREMENT_NAMES: readonly string[] = Object.keys(RAILWAY_MEASUREMENTS);

export const RESOURCE_LABELS: Readonly<Record<RailwayResource, string>> = {
  cpu: "CPU",
  memory: "Memory",
  network: "Network traffic",
  volume: "Volume storage",
};
