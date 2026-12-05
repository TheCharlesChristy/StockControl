export type ConfigurationEnvironment = Readonly<Record<string, string | undefined>>;

const trimmedOrUndefined = (value: string | undefined): string | undefined => {
  const trimmed = value?.trim();
  return trimmed === undefined || trimmed.length === 0 ? undefined : trimmed;
};

const readPositiveInteger = (
  environment: ConfigurationEnvironment,
  name: string,
  defaultValue: number,
): number => {
  const value = trimmedOrUndefined(environment[name]);
  if (value === undefined) return defaultValue;
  if (!/^[1-9]\d*$/u.test(value)) throw new Error(`${name} must be a positive integer.`);
  return Number(value);
};

export interface RecognitionPipelineConfiguration {
  readonly braveSearchApiKey: string | undefined;
  readonly webFetchTimeoutMilliseconds: number;
  /**
   * recognition-core, used only to turn a photograph into an embedding for the
   * own-photo match. Undefined switches the match off; it is never a reason
   * for a job to fail.
   */
  readonly recognitionCoreUrl: string | undefined;
  readonly recognitionCoreTimeoutMilliseconds: number;
  /** How long to wait for the sleeping core to wake before asking it anything. */
  readonly recognitionServiceWakeMilliseconds: number;
}

/**
 * The AI provider is configured separately (`AI_API_URL`, `AI_API_KEY`,
 * `AI_MODEL`, read by `@stockcontrol/platform-ai`). What is left here is the
 * optional web-evidence stage, which degrades to Unavailable when it has no
 * key, per specification section 9.3's per-stage guarantee.
 */
export const loadRecognitionPipelineConfiguration = (
  environment: ConfigurationEnvironment = process.env,
): RecognitionPipelineConfiguration => ({
  braveSearchApiKey: trimmedOrUndefined(environment.BRAVE_SEARCH_API_KEY),
  webFetchTimeoutMilliseconds: readPositiveInteger(environment, "WEB_FETCH_TIMEOUT_MS", 5_000),
  recognitionCoreUrl: trimmedOrUndefined(environment.RECOGNITION_CORE_URL)?.replace(/\/+$/u, ""),
  recognitionCoreTimeoutMilliseconds: readPositiveInteger(
    environment,
    "RECOGNITION_CORE_TIMEOUT_MS",
    20_000,
  ),
  recognitionServiceWakeMilliseconds: readPositiveInteger(
    environment,
    "RECOGNITION_SERVICE_WAKE_MS",
    30_000,
  ),
});
