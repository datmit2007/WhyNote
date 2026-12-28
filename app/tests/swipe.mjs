// Run with node --test app/tests/swipe.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { swipeAxis, palmContact } from '../ui/touch.js'

test('one-finger pan has a 25 degree tolerance on both axes in every quadrant', () => {
  for (const x of [-1, 1]) {
    for (const y of [-1, 1]) {
      for (const degrees of [0, 12, 24.9, 25.1, 35, 45, 60, 64.9, 65.1, 80, 90]) {
        const angle = degrees * Math.PI / 180
        const mode = swipeAxis(x * Math.cos(angle), y * Math.sin(angle))
        assert.equal(mode, degrees < 25 ? 'x' : degrees > 65 ? 'y' : 'free')
      }
    }
  }
})

test('reject broad contacts but keep narrow fingers usable after Pencil', () => {
  assert.equal(palmContact(18, 22, true), false)
  assert.equal(palmContact(52, 22, false), true)
  assert.equal(palmContact(63.72, 63.72, true), false)
  assert.equal(palmContact(75, 75, true), true)
  assert.equal(palmContact(63, 63, false, 27), true)
  assert.equal(palmContact(82, 82, false), true)
  assert.equal(palmContact(30, 35, false), false)
})
