/**
 * Sent on the window when what the Goods in list holds has changed, so the
 * sidebar's count can be re-read at once rather than at its next tick.
 */
export const QUEUE_CHANGED_EVENT = "stockcontrol:queue-changed";
