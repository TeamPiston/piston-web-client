/** {0}, {1}을 값으로 바꾼다. */
export function format(text: string, values: unknown[]): string {
  return values.length === 0
    ? text
    : text.replace(/\{(\d+)\}/g, (match, index) => Number(index) in values ? String(values[Number(index)] ?? "") : match);
}
