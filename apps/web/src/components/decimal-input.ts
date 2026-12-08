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

/**
 * A phone set to a comma-decimal language (most of Europe) puts "1,5" in the
 * box from the decimal keypad, and the server and the Goods in rule both want
 * "1.5". Quantities never carry thousands separators, so every comma is a
 * decimal point. Without this the person saw a validation error for a number
 * they had typed correctly for their own phone.
 */
export const decimalText = (value: string): string => value.replaceAll(",", ".");
