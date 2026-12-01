import QRCode from 'qrcode';

// Curated from VietQR's public bank catalog. Only institutions currently marked transferSupported are offered.
export const VIETQR_BANKS = Object.freeze([
  ['970415','VietinBank'],['970436','Vietcombank'],['970418','BIDV'],['970405','Agribank'],
  ['970448','OCB'],['970422','MBBank'],['970407','Techcombank'],['970416','ACB'],
  ['970432','VPBank'],['970423','TPBank'],['970403','Sacombank'],['970437','HDBank'],
  ['970441','VIB'],['970443','SHB'],['970431','Eximbank'],['970426','MSB'],
  ['970400','SaigonBank'],['970409','BacABank'],['970412','PVcomBank'],['970414','MBV'],
  ['970419','NCB'],['970424','ShinhanBank'],['970425','ABBANK'],['970427','VietABank'],
  ['970428','NamABank'],['970430','PGBank'],['970433','VietBank'],['970438','BaoVietBank'],
  ['970440','SeABank'],['970446','COOPBANK'],['970449','LPBank'],['970452','KienLongBank'],
  ['970444','Vietcombank Neo'],['970457','Woori'],['970462','KookminHN'],['970463','KookminHCM'],
].map(([bin,name]) => Object.freeze({ bin, name })));
const banks = new Map(VIETQR_BANKS.map(bank => [bank.bin, bank]));
const field = (id, value) => `${id}${String(value.length).padStart(2,'0')}${value}`;
const crc16 = value => {
  let crc = 0xffff;
  for (const byte of Buffer.from(value, 'utf8')) {
    crc ^= byte << 8;
    for (let bit=0; bit<8; bit++) crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4,'0');
};
export function vietqrBank(bin) { return banks.get(String(bin)) || null; }
export function validateVietqrAccount({ bank_bin, account_number, account_holder }) {
  const bank = vietqrBank(bank_bin);
  if (!bank || !/^\d{6,19}$/.test(account_number || '')) throw new Error('INVALID_VIETQR_ACCOUNT');
  const holder = String(account_holder || '').trim().normalize('NFC');
  if (!holder || [...holder].length > 150) throw new Error('INVALID_VIETQR_ACCOUNT');
  return { bank_bin: bank.bin, bank_name: bank.name, account_number, account_holder: holder };
}
export function buildVietqrPayload({ bank_bin, account_number, amount, transfer_reference }) {
  validateVietqrAccount({ bank_bin, account_number, account_holder: 'VALID HOLDER' });
  const money = String(amount);
  const reference = String(transfer_reference || '');
  if (!/^[1-9]\d{0,12}$/.test(money) || !/^[A-Za-z0-9 ]{1,25}$/.test(reference)) throw new Error('INVALID_VIETQR_PAYMENT');
  const beneficiary = field('00', bank_bin) + field('01', account_number);
  const merchant = field('00','A000000727') + field('01',beneficiary) + field('02','QRIBFTTA');
  const additional = field('08',reference);
  const withoutCrc = field('00','01') + field('01','12') + field('38',merchant) + field('53','704')
    + field('54',money) + field('58','VN') + field('62',additional) + '6304';
  return withoutCrc + crc16(withoutCrc);
}
export const renderVietqrDataUrl = payload => QRCode.toDataURL(payload, { errorCorrectionLevel:'M', margin:2, width:420, type:'image/png' });
