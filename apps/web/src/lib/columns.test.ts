import assert from 'node:assert/strict'
import { test } from 'node:test'
import { shift } from './columns'

test('resizing moves width between neighbours and keeps every column usable', () => {
  assert.deepEqual(shift([1, 1, 1], 0, 0.25), [1.25, 0.75, 1])
  assert.deepEqual(shift([1, 1, 1], 1, -10).map((w) => Math.round(w * 100) / 100), [1, 0.54, 1.46])
  assert.equal(shift([1, 1], 0, 5).reduce((a, b) => a + b, 0), 2)
})
