/** Exact decimal arithmetic. A value is a fraction of two whole numbers, so nothing is rounded until it is written down. */
export interface Exact { readonly n: bigint; readonly d: bigint }

export const PERCENT_PLACES = 4
export const AMOUNT_PLACES = 18

const PLAIN_DECIMAL = /^(-?)([0-9]{1,40})(?:\.([0-9]{1,40}))?$/

/** Reads a plain decimal string. Signs other than "-", exponents and separators are refused. */
export function parseDecimal(text: string): Exact {
  const match = PLAIN_DECIMAL.exec(text)
  if (!match) throw new RangeError('Not a plain decimal number')
  const fraction = match[3] ?? ''
  const n = BigInt(match[2]! + fraction)
  return { n: match[1] ? -n : n, d: 10n ** BigInt(fraction.length) }
}

export const ZERO: Exact = { n: 0n, d: 1n }
export const add = (a: Exact, b: Exact): Exact => ({ n: a.n * b.d + b.n * a.d, d: a.d * b.d })
export const subtract = (a: Exact, b: Exact): Exact => ({ n: a.n * b.d - b.n * a.d, d: a.d * b.d })
export const multiply = (a: Exact, b: Exact): Exact => ({ n: a.n * b.n, d: a.d * b.d })
export function compare(a: Exact, b: Exact): -1 | 0 | 1 {
  const left = a.n * b.d
  const right = b.n * a.d
  return left < right ? -1 : left > right ? 1 : 0
}

/** change / basis x 100. The basis must be greater than zero. */
export function percentOf(change: Exact, basis: Exact): Exact {
  if (basis.n <= 0n) throw new RangeError('A percentage needs a basis greater than zero')
  return { n: change.n * basis.d * 100n, d: change.d * basis.n }
}

/** Writes a value with at most `places` decimals, rounding halves away from zero, and says whether it had to round. */
export function formatDecimal(value: Exact, places: number): { text: string; rounded: boolean } {
  const scale = 10n ** BigInt(places)
  const size = (value.n < 0n ? -value.n : value.n) * scale
  const units = (size * 2n + value.d) / (value.d * 2n)
  const digits = units.toString().padStart(places + 1, '0')
  const whole = digits.slice(0, digits.length - places)
  const fraction = digits.slice(digits.length - places).replace(/0+$/, '')
  const text = fraction ? `${whole}.${fraction}` : whole
  return { text: value.n < 0n && units > 0n ? `-${text}` : text, rounded: size % value.d !== 0n }
}

/** Turns "1000.50" or "007" into the one spelling a Case File accepts. Returns undefined when it is not a plain decimal. */
export function normalizeDecimal(text: string): string | undefined {
  const match = PLAIN_DECIMAL.exec(text)
  if (!match) return undefined
  const whole = match[2]!.replace(/^0+(?=[0-9])/, '')
  const fraction = (match[3] ?? '').replace(/0+$/, '')
  const plain = fraction ? `${whole}.${fraction}` : whole
  return plain === '0' ? '0' : `${match[1]}${plain}`
}
