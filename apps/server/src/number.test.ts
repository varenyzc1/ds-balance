import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stepValue } from '@ds-balance/shared';

test('number steppers move by their increment, keep decimal precision and stay within bounds', () => {
  const money = { by: 1, min: '0', step: '0.0001' };
  assert.equal(stepValue('10', true, money), '11');
  assert.equal(stepValue('10.25', true, money), '11.25');
  assert.equal(stepValue('0.4', false, money), '0', 'clamped to min');
  assert.equal(stepValue('0', false, money), null, 'already at min');
  assert.equal(stepValue('', true, money), '0', 'empty starts from min');
  assert.equal(stepValue('0.1', true, { by: 0.2, step: '0.1' }), '0.3', 'no float noise');
  assert.equal(stepValue('1435', true, { by: 5, min: '5', max: '1440', step: '1' }), '1440');
  assert.equal(stepValue('1440', true, { by: 5, min: '5', max: '1440', step: '1' }), null);
  assert.equal(stepValue('', false, { by: 1 }), '0', 'no min: starts from 0');
  assert.equal(stepValue('2', true, { by: 0.5, min: '1.5', max: '100', step: '0.5' }), '2.5');
});
