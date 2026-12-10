export function formatUsd(value: number): string {
  if (value > 0 && value < 0.01) {
    return "less than $0.01";
  }
  return `$${value.toFixed(2)}`;
}
