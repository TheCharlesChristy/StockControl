import type { AiCostView } from "@stockcontrol/contracts";

export function formatUsd(value: number): string {
  if (value > 0 && value < 0.01) {
    return "less than $0.01";
  }
  return `$${value.toFixed(2)}`;
}

/** What a reply cost, said where the reply is: the person paying should not have to look it up. */
export function costText(cost: AiCostView): string {
  if (!cost.priced) {
    return "Used AI credit; this model's price is not known, so no cost is shown";
  }
  const amount = formatUsd(cost.estimatedCostUsd);
  const lead = cost.estimatedCostUsd > 0 && cost.estimatedCostUsd < 0.01 ? "Cost" : "Cost about";
  return `${lead} ${amount} of AI credit (an estimate, not an invoice)`;
}
