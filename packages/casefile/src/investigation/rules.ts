import { findDuplicateKey } from '../duplicate-keys.ts'
import { isObject } from '../plain-json.ts'
import { Problems, refuse, type InvestigationCode, type Outcome } from './problems.ts'
import type { Rule, RuleSet } from './types.ts'
import { readAmount, readQuote, readTime, type Read } from './values.ts'

/** Largest rules file parseRules reads: 64 KiB. */
export const MAX_RULES_BYTES = 64 * 1024
export const MAX_COOLDOWN_SECONDS = 31_536_000

const TYPES = { max_entry_notional: ['quote', 'limit'], cooldown_after_loss: ['seconds'] } as const
const isType = (value: unknown): value is keyof typeof TYPES => typeof value === 'string' && Object.hasOwn(TYPES, value)
const isName = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value)
const NAME = 'Use 1 to 64 letters, digits, periods, underscores or hyphens, starting with a letter or digit.'

/**
 * Reads the rules to compare trades with, all or nothing. Leaving rules out altogether means that there are none. An empty list
 * is an error, because it does not say whether something is missing. quote is the currency of the trades.
 */
export function readRules(input: unknown, quote: string): Outcome<RuleSet> {
  if (!isObject(input)) return refuse('schema', '', 'These are not rules.', 'Give an object with scope, version and rules.')
  const problems = new Problems()
  const add = (path: string, code: InvestigationCode, message: string, remedy: string): void => problems.add({ code, path, message, remedy })
  if (Object.keys(input).some((key) => !['scope', 'version', 'rules'].includes(key))) add('', 'unknown_field', 'There is a field that is not known.', 'Use only scope, version and rules.')
  if (input['scope'] !== 'submitted_book') add('/scope', 'schema', 'The scope is missing or not known.', 'Write submitted_book. The rules then apply to every trade given here.')
  if (!isName(input['version'])) add('/version', 'invalid_text', 'The version is missing or has a form that is not allowed.', `Name this version of your rules as text, such as "1". ${NAME}`)
  const list = input['rules']
  if (!Array.isArray(list)) add('/rules', 'schema', 'The list of rules is missing.', 'Give a list with one or two rules.')
  else if (!list.length) add('/rules', 'no_rules', 'The list of rules is empty.', 'Add a rule, or leave the rules out completely to look at the trades without any.')
  else if (list.length > 2) add('/rules', 'too_many_rules', 'There are more than two rules.', 'Give at most one rule of each type.')
  if (problems.total) return problems.refuse()

  const names = new Set<string>()
  const types = new Set<string>()
  const rules = (list as unknown[]).map((item, index): Rule | undefined => {
    const path = `/rules/${index}`
    const before = problems.total
    if (!isObject(item)) { add(path, 'schema', 'This is not a rule.', 'Give an object with id, type and the values of that type.'); return undefined }
    const { type, id } = item
    if (!isType(type)) { add(`${path}/type`, 'unknown_rule_type', 'This type of rule is missing or not known.', `Use ${Object.keys(TYPES).join(' or ')}. Other rules cannot be checked here.`); return undefined }
    if (types.has(type)) add(`${path}/type`, 'duplicate_rule_type', 'An earlier rule already has this type.', 'Give at most one rule of each type. Look at another version of a rule on its own.')
    types.add(type)
    if (!isName(id)) add(`${path}/id`, 'invalid_text', 'The id is missing or has a form that is not allowed.', NAME)
    else if (names.has(id)) add(`${path}/id`, 'duplicate_id', 'An earlier rule already has this id.', 'Give every rule its own id.')
    else names.add(id)
    if (Object.keys(item).some((key) => !['id', 'type', 'declared_at', 'effective_from', ...TYPES[type]].includes(key))) add(path, 'unknown_field', 'This rule has a field that is not known.', `Use only id, type, ${TYPES[type].join(', ')}, declared_at and effective_from.`)
    const read = <Value>(field: string, as: (text: string) => Read<Value>): Value | undefined => {
      const value = item[field]
      if (typeof value !== 'string' || value === '') { add(`${path}/${field}`, value === undefined || value === '' ? 'missing_value' : 'invalid_text', value === undefined || value === '' ? 'This value is missing.' : 'This value is not text.', field.endsWith('_at') || field.endsWith('_from') ? 'Give a time with a time zone, or leave the field out if nobody knows it.' : 'Give it as text with quotation marks.'); return undefined }
      const result = as(value)
      if (result.ok) return result.value
      add(`${path}/${field}`, result.code, result.message, result.code === 'not_positive' ? 'Give a limit above zero.' : result.remedy)
      return undefined
    }
    const date = (field: 'declared_at' | 'effective_from') => { const time = Object.hasOwn(item, field) ? read(field, readTime) : undefined; return time ? { [field]: time.text } : {} }
    let rule: Omit<Rule, 'id'> | undefined
    if (type === 'max_entry_notional') {
      const unit = read('quote', readQuote)
      if (unit !== undefined && unit !== quote) add(`${path}/quote`, 'mixed_quote', 'This rule uses another currency than the trades.', 'Give the limit in the currency of the trades. Nothing is converted.')
      rule = { type, quote, limit: read('limit', (text) => readAmount(text, { positive: true })) ?? '' } as Rule
    } else {
      const { seconds } = item
      if (typeof seconds !== 'number' || !Number.isInteger(seconds) || seconds < 1 || seconds > MAX_COOLDOWN_SECONDS) add(`${path}/seconds`, 'out_of_range', 'This is not a whole number of seconds from 1 to 31536000.', 'Give the time as a JSON number without quotation marks, such as 7200 for two hours. The longest is 365 days.')
      rule = { type, seconds } as Rule
    }
    const full = { id, ...rule, ...date('declared_at'), ...date('effective_from') } as Rule
    return problems.total === before ? full : undefined
  })
  if (problems.total) return problems.refuse()
  return { ok: true, value: { scope: 'submitted_book', version: input['version'] as string, rules: rules as Rule[] } }
}

/** Reads the text or bytes of a rules file. */
export function parseRules(input: string | Uint8Array, quote: string): Outcome<RuleSet> {
  const tooLarge = () => refuse('too_large', '', 'The rules are larger than 64 KiB.', 'Two rules need only a few lines. Check that this is the right file.')
  if (input.length > MAX_RULES_BYTES) return tooLarge()
  let text: string
  if (typeof input === 'string') {
    if (new TextEncoder().encode(input).length > MAX_RULES_BYTES) return tooLarge()
    text = input
  } else {
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(input) } catch { return refuse('not_text', '', 'The file is not UTF-8 text.', 'Save it as UTF-8.') }
  }
  let value: unknown
  try { value = JSON.parse(text) } catch { return refuse('not_json', '', 'The rules are not valid JSON.', 'Check quotation marks, commas and brackets.') }
  if (findDuplicateKey(text)) return refuse('duplicate_key', '', 'The rules repeat a field name, so their meaning is unclear.', 'Keep each field once.')
  return readRules(value, quote)
}
