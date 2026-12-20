/*
 * What a process writes to its log when it cannot start.
 *
 * A driver error at startup carries the connection string, and a connection
 * string carries the password, so the message and stack of an arbitrary error
 * must not be written down. The exception is this codebase's own configuration
 * errors ("AI is partly configured: AI_API_KEY must also be set"): they are
 * written to be read by whoever is fixing the deploy, they name settings and
 * never values, and without them a refused start cannot be diagnosed.
 */
export const describeBootstrapFailure = (
  error: unknown,
): { readonly name: string; readonly message?: string } => {
  if (!(error instanceof Error)) return { name: "UnknownError" };
  return error.name.endsWith("ConfigurationError")
    ? { name: error.name, message: error.message }
    : { name: error.name };
};
