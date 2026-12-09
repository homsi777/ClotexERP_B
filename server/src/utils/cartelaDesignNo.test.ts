import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanCartelaDesignNo } from './cartelaDesignNo.js';

test('cleanCartelaDesignNo strips system-generated prefixes', () => {
  assert.equal(cleanCartelaDesignNo('IMP-GABARDEEN-POPLIN-264400'), '264400');
  assert.equal(cleanCartelaDesignNo('GABARDEEN POPLIN::264400'), '264400');
  assert.equal(cleanCartelaDesignNo('IMP-AUTO-SUIT-PANTS'), '');
  assert.equal(cleanCartelaDesignNo('  CLO-3 '), 'CLO-3');
  assert.equal(cleanCartelaDesignNo(null), '');
});
