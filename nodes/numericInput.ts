/** Coerce mapped decimal text, but never booleans, empty strings, or containers. */
export function numericInput(value: unknown): number {
 if (typeof value === 'number') return value;
 if (typeof value === 'string' && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim())) return Number(value.trim());
 return NaN;
}
export function optionalNumericInput(value: unknown): number | undefined {
 return value === null || value === undefined ? undefined : numericInput(value);
}
