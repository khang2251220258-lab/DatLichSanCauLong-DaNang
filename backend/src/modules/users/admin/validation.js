import { AuthError } from '../../auth/errors.js';

const invalid = message => { throw new AuthError(422, 'VALIDATION_ERROR', message); };
export function adminUserId(value) {
  if (!/^[1-9][0-9]*$/.test(String(value || ''))) invalid('User ID không hợp lệ.');
  return BigInt(value);
}
export function adminUserQuery(query = {}) {
  const allowed = new Set(['page','page_size','status','capability','q']);
  if (Object.keys(query).some(key => !allowed.has(key))) invalid('Tham số danh sách User không hợp lệ.');
  const page = query.page === undefined ? 1 : Number(query.page), page_size = query.page_size === undefined ? 20 : Number(query.page_size);
  if (!Number.isInteger(page) || page < 1 || !Number.isInteger(page_size) || page_size < 1 || page_size > 100) invalid('Phân trang không hợp lệ.');
  const status = query.status === undefined ? undefined : String(query.status);
  if (status && !['ACTIVE','LOCKED'].includes(status)) invalid('Trạng thái User không hợp lệ.');
  const capability = query.capability === undefined ? undefined : String(query.capability);
  if (capability && !['CUSTOMER','OWNER'].includes(capability)) invalid('Capability User không hợp lệ.');
  const q = query.q === undefined ? undefined : String(query.q).trim().normalize('NFC');
  if (q !== undefined && (q.length < 1 || [...q].length > 200)) invalid('Từ khóa phải có từ 1 đến 200 ký tự.');
  return { page, page_size, status, capability, q };
}
