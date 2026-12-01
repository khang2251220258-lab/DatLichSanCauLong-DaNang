import test from 'node:test';
import assert from 'node:assert/strict';
import { buildVietqrPayload, renderVietqrDataUrl, validateVietqrAccount, vietqrBank } from '../src/modules/payments/vietqr.js';

test('VietQR bank catalog and account validation are strict', () => {
  assert.equal(vietqrBank('970436').name, 'Vietcombank');
  assert.equal(vietqrBank('000000'), null);
  assert.deepEqual(validateVietqrAccount({ bank_bin:'970436', account_number:'113366668888', account_holder:'  NGUYEN VAN A  ' }), {
    bank_bin:'970436', bank_name:'Vietcombank', account_number:'113366668888', account_holder:'NGUYEN VAN A',
  });
  assert.throws(() => validateVietqrAccount({ bank_bin:'970436', account_number:'12', account_holder:'A' }), /INVALID_VIETQR_ACCOUNT/);
});

test('dynamic VietQR payload matches the documented NAPAS example and carries amount/reference', () => {
  const payload = buildVietqrPayload({ bank_bin:'970415', account_number:'113366668888', amount:'79000', transfer_reference:'Ung Ho Quy Vac Xin' });
  assert.equal(payload, '00020101021238560010A0000007270126000697041501121133666688880208QRIBFTTA53037045405790005802VN62220818Ung Ho Quy Vac Xin63043ACF');
  assert.match(payload, /540579000/);
  assert.match(payload, /62220818Ung Ho Quy Vac Xin/);
});

test('dynamic VietQR rejects unsafe values and renders a real PNG data URL', async () => {
  assert.throws(() => buildVietqrPayload({ bank_bin:'970415', account_number:'113366668888', amount:'0', transfer_reference:'CLDN 1' }), /INVALID_VIETQR_PAYMENT/);
  assert.throws(() => buildVietqrPayload({ bank_bin:'970415', account_number:'113366668888', amount:'30000', transfer_reference:'CLDN #1' }), /INVALID_VIETQR_PAYMENT/);
  const payload = buildVietqrPayload({ bank_bin:'970415', account_number:'113366668888', amount:'30000', transfer_reference:'CLDN 123' });
  assert.match(await renderVietqrDataUrl(payload), /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/);
});
