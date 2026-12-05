import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { isCopyStatement } from './types';

describe('isCopyStatement', () => {
  test('recognises COPY in any case and with leading whitespace', () => {
    assert.equal(isCopyStatement('COPY (SELECT 1) TO STDOUT'), true);
    assert.equal(isCopyStatement("  copy ltss TO PROGRAM 'id'"), true);
    assert.equal(isCopyStatement('\n\tCopy t FROM STDIN'), true);
  });

  test('leaves other statements alone', () => {
    assert.equal(isCopyStatement('SELECT copy_count FROM t'), false);
    assert.equal(isCopyStatement('SELECT 1'), false);
    assert.equal(isCopyStatement('copying_table'), false);
  });
});
