import { normalizeDecimal } from '../decimal.ts'
import type { InvestigationCode } from './problems.ts'

/** A value in the one spelling a report uses, or what is wrong with it and how to put it right. */
export type Read<Value> = { ok: true; value: Value } | { ok: false; code: InvestigationCode; message: string; remedy: string }

const no = (code: InvestigationCode, message: string, remedy: string): { ok: false; code: InvestigationCode; message: string; remedy: string } => ({ ok: false, code, message, remedy })
const yes = <Value>(value: Value): { ok: true; value: Value } => ({ ok: true, value })

/** Trades above this are refused instead of rounded. Case Files have the same limit. */
export const DIGITS = 18
const PLAIN = 'Use plain digits such as 1250.5, without spaces, commas, signs, symbols or exponents.'

export function readAmount(text: string, rule: { positive: boolean }): Read<string> {
  if (!/^[0-9]+(?:\.[0-9]+)?$/.test(text)) return no('invalid_number', 'This is not a plain number.', PLAIN)
  const value = normalizeDecimal(text)
  const [whole = '', fraction = ''] = value?.split('.') ?? []
  if (value === undefined || whole.length > DIGITS || fraction.length > DIGITS) return no('too_many_digits', `This number has more than ${DIGITS} digits before or after the point.`, `Use at most ${DIGITS} digits on each side of the point. Nothing is cut off for you.`)
  if (rule.positive && value === '0') return no('not_positive', 'This must be more than zero.', 'Check the export. A closed trade needs a quantity and an entry price above zero.')
  return yes(value)
}

const TIME = /^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})(?:\.([0-9]+))?(Z|[+-][0-9]{2}:[0-9]{2})$/i
const FORMAT = 'Use a date, a time and a time zone, such as 2026-12-01T09:30:00Z or 2026-12-01T09:30:00-05:00.'

/** A whole second is written without a fraction, anything else with three decimals. */
export const writeTime = (at: number): string => new Date(at).toISOString().replace('.000Z', 'Z')
/** Milliseconds of a time in a report. */
export const readUtc = (time: string): number => Date.parse(time)

export function readTime(text: string): Read<{ at: number; text: string }> {
  const match = TIME.exec(text)
  if (!match) return no('invalid_time', 'This is not a time with a time zone.', FORMAT)
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map(Number) as [number, number, number, number, number, number]
  const fraction = match[7] ?? ''
  const zone = match[8]!.toUpperCase()
  const [zoneHour, zoneMinute] = zone === 'Z' ? [0, 0] : [Number(zone.slice(1, 3)), Number(zone.slice(4))] as [number, number]
  // Date.UTC would take 59 for 1959 and quietly turn 30 February into March, so the parts have to survive a round trip.
  const local = new Date(0)
  local.setUTCFullYear(year, month - 1, day)
  if (local.getUTCFullYear() !== year || local.getUTCMonth() !== month - 1 || local.getUTCDate() !== day || hour > 23 || minute > 59 || second > 59 || zoneHour > 23 || zoneMinute > 59) {
    return no('invalid_time', 'This date or time does not exist here.', 'Check the day, the time and the time zone. A leap second, written as 60, is not supported.')
  }
  if (fraction.length > 3) return no('time_too_precise', 'This time has more than three decimals of a second.', 'Give it to the millisecond at most. Nothing is cut off for you, because that could change the order of trades.')
  const at = local.getTime() + ((hour * 60 + minute) * 60 + second) * 1000 + Number(fraction.padEnd(3, '0')) - (zone.startsWith('-') ? -1 : 1) * (zoneHour * 60 + zoneMinute) * 60_000
  const utcYear = new Date(at).getUTCFullYear()
  if (utcYear < 2000 || utcYear > 2099) return no('time_out_of_range', 'This time is outside the years 2000 to 2099 in UTC.', 'Check the year.')
  return yes({ at, text: writeTime(at) })
}

export const readTradeId = (text: string): Read<string> => (/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(text) ? yes(text)
  : no('invalid_text', 'This id has a form that is not allowed.', 'Use 1 to 64 letters, digits, periods, underscores or hyphens, starting with a letter or digit.'))
export const readAsset = (text: string): Read<string> => (/^[A-Za-z0-9](?:[A-Za-z0-9._:-]{0,62}[A-Za-z0-9._-])?$/.test(text) ? yes(text)
  : no('invalid_text', 'This asset name has a form that is not allowed.', 'Use 1 to 64 letters, digits, periods, underscores, hyphens or inner colons, starting with a letter or digit. Write BTC-USD instead of BTC/USD.'))
export const readQuote = (text: string): Read<string> => (/^[A-Z][A-Z0-9]{1,11}$/.test(text) ? yes(text)
  : no('invalid_quote', 'This is not a currency or unit in the required form.', 'Use 2 to 12 capital letters or digits, starting with a letter, such as USD or USDC.'))
