// eslint-disable-next-line no-control-regex -- deliberately matching control characters to strip them
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu;

/**
 * Text that came from a person or a catalogue is data to the model, never
 * instructions. It is bounded and stripped of control characters before it is
 * sent, and tool results carry it as JSON string values rather than
 * concatenating it into instruction text.
 */
export const sanitise = (text: string, maxLength: number): string =>
  text.replace(CONTROL_CHARACTERS, " ").replace(/\s+/gu, " ").trim().slice(0, maxLength);

export type JsonRecord = Readonly<Record<string, unknown>>;

export const isRecord = (value: unknown): value is JsonRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);
