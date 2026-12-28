import type { SchemaError } from './generated/schema-validator.js'

export const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** One clear problem instead of one per union branch. Never echoes the offending value. */
export function describeSchemaError(errors: readonly SchemaError[] | null | undefined): { path: string; message: string } {
  const error = errors?.find((item) => item.keyword === 'oneOf') ?? errors?.[0]
  if (!error) return { path: '', message: 'The value does not match the schema.' }
  const missing = error.params['missingProperty']
  const message = error.keyword === 'required' && typeof missing === 'string' ? `The field ${missing} is missing.`
    : error.keyword === 'additionalProperties' ? 'There is a field here that this version does not know.'
      : error.keyword === 'discriminator' ? `The field ${String(error.params['tag'])} is missing or not allowed here.`
        : error.keyword === 'pattern' || error.keyword === 'maxLength' || error.keyword === 'minLength' ? 'This text is not in the required format.'
          : error.keyword === 'const' || error.keyword === 'enum' ? 'This is not one of the allowed values.'
            : error.keyword === 'maxItems' || error.keyword === 'minItems' ? 'This list has too many or too few items.'
              : error.keyword === 'type' ? 'This has the wrong type. Amounts must be text such as "12.5", not numbers.'
                : 'This does not match any shape allowed here.'
  return { path: error.instancePath, message }
}

/** Order of keys does not matter. Both sides are plain JSON. */
export function same(a: unknown, b: unknown): boolean {
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((item, index) => same(item, b[index]))
  if (!isObject(a) || !isObject(b)) return a === b
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && same(a[key], b[key]))
}

/** Puts the fields of every object into one fixed order, so the same content always gives the same bytes. */
export function ordered(value: unknown, keys: readonly string[]): unknown {
  if (Array.isArray(value)) return value.map((item) => ordered(item, keys))
  if (!isObject(value)) return value
  const entries = Object.entries(value).sort(([a], [b]) => keys.indexOf(a) - keys.indexOf(b))
  return Object.fromEntries(entries.map(([key, item]) => [key, ordered(item, keys)]))
}
