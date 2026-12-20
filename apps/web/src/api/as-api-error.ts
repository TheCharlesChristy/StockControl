import { ApiError } from "./ApiClient";

/** Whatever a request threw, as something a screen can show in plain English. */
export function asApiError(caught: unknown): ApiError {
  return caught instanceof ApiError
    ? caught
    : new ApiError(0, "network.unreachable", "Could not reach StockControl.");
}
