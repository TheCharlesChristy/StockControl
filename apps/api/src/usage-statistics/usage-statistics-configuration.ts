/**
 * On unless somebody says otherwise. Counting is anonymous and covered by the
 * statistical-purposes exception, so there is nothing to wait for; the switch
 * is for an installation whose legal adviser wants it off, such as one with
 * users in a country that requires consent for any analytics.
 */
export const isUsageStatisticsEnabled = (
  environment: Readonly<Record<string, string | undefined>> = process.env,
): boolean => environment.USAGE_STATISTICS_ENABLED?.trim().toLowerCase() !== "false";
