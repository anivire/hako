const MIN_SHARE = 0.18

export function shift(widths: number[], index: number, delta: number): number[] {
  const total = widths.reduce((a, b) => a + b, 0)
  const min = total * MIN_SHARE
  const pair = widths[index]! + widths[index + 1]!
  const left = Math.min(pair - min, Math.max(min, widths[index]! + delta))
  return widths.map((w, i) => (i === index ? left : i === index + 1 ? pair - left : w))
}
