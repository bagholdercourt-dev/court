import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formatDecimal, normalizeDecimal, parseDecimal, percentOf, subtract } from '../packages/casefile/src/decimal.ts'

const percent = (part: string, whole: string) => formatDecimal(percentOf(parseDecimal(part), parseDecimal(whole)), 4)

test('sums that go wrong in floating point stay exact', () => {
  assert.equal(formatDecimal(subtract(parseDecimal('0.3'), parseDecimal('0.1')), 18).text, '0.2')
  assert.equal(formatDecimal(subtract(parseDecimal('999999999999999999.999999999999999999'), parseDecimal('0.000000000000000001')), 18).text, '999999999999999999.999999999999999998')
})

test('percentages round halves away from zero and say when they rounded', () => {
  assert.deepEqual(percent('700', '300'), { text: '233.3333', rounded: true })
  assert.deepEqual(percent('2', '3'), { text: '66.6667', rounded: true })
  assert.deepEqual(percent('-2', '3'), { text: '-66.6667', rounded: true })
  assert.deepEqual(percent('0.0000005', '1'), { text: '0.0001', rounded: true })
  assert.deepEqual(percent('-0.0000005', '1'), { text: '-0.0001', rounded: true })
  assert.deepEqual(percent('0.0000004', '1'), { text: '0', rounded: true })
  assert.deepEqual(percent('-0.0000004', '1'), { text: '0', rounded: true })
  assert.deepEqual(percent('1', '8'), { text: '12.5', rounded: false })
  assert.throws(() => percent('1', '0'))
})

test('rounding matches a separate long-division calculation', () => {
  let seed = 20261225
  const next = (limit: number): number => { seed = (seed * 48271) % 2147483647; return seed % limit }
  for (let run = 0; run < 5000; run += 1) {
    const part = next(1_000_000) - 500_000
    const whole = next(99_999) + 1
    const size = Math.abs(part) * 1_000_000
    const units = Math.floor(size / whole) + ((size % whole) * 2 >= whole ? 1 : 0)
    const { text, rounded } = percent(String(part), String(whole))
    assert.equal(Math.round(Number(text) * 10_000), part < 0 && units ? -units : units, `${part} / ${whole}`)
    assert.equal(rounded, size % whole !== 0)
  }
})

test('only plain decimals are read', () => {
  assert.deepEqual(['1000.50', '007', '0.0', '-0', '-1.10', '12'].map(normalizeDecimal), ['1000.5', '7', '0', '0', '-1.1', '12'])
  for (const text of ['', ' 1', '1 ', '+1', '1e3', '1,000', '.5', '5.', 'NaN', 'Infinity', '0x10', '--1', '1.2.3', '١', '9'.repeat(41)]) assert.equal(normalizeDecimal(text), undefined, text)
})
