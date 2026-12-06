/**
 * Asks a phone for its number pad. `inputMode` has to reach the <input>
 * itself: given to a TextField as a plain prop it lands on the wrapping
 * <div>, where it does nothing, and the person is left typing a quantity on a
 * full letter keyboard. Decimal rather than numeric because quantities such as
 * 1.2 L are real stock.
 */
export const decimalInputSlotProps = {
  htmlInput: { inputMode: "decimal" },
} as const;
