import test from 'node:test';
import assert from 'node:assert/strict';
import { legacyBankSnapshotInput } from '../src/modules/bookings/legacy-bank.js';

test('legacy booking bank snapshot validation remains strict without exposing Owner CRUD', () => {
  const bank = { bank_name: ' Ngân hàng Abc ', account_number: ' 00aB123 ', account_holder: ' Nguyễn Văn A ' };
  assert.deepEqual(legacyBankSnapshotInput(bank), { bank_name: 'Ngân hàng Abc', account_number: '00aB123', account_holder: 'Nguyễn Văn A' });
  for (const key of Object.keys(bank)) for (const value of [null, 1, ' ', 'x'.repeat(key === 'account_number' ? 51 : 151)])
    assert.throws(() => legacyBankSnapshotInput({ ...bank, [key]: value }), { status: 422 });
  for (const account_number of ['ab 12', '12-34', '12.34', 'á123', '１２３', '123_'])
    assert.throws(() => legacyBankSnapshotInput({ ...bank, account_number }), { status: 422 });
  assert.throws(() => legacyBankSnapshotInput({ ...bank, facility_id: '1' }), { status: 422 });
  assert.throws(() => legacyBankSnapshotInput({}), { status: 422 });
});
