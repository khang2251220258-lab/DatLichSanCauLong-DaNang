import { invalid } from '../auth/errors.js';

// Compatibility validation for persisted V1/V2 and V3 VietQR booking snapshots.
// The main application no longer exposes Owner BankAccount configuration.
export function legacyBankSnapshotInput(body) {
  const keys = ['bank_name', 'account_number', 'account_holder'];
  if (!body || typeof body !== 'object' || Array.isArray(body)
    || Object.keys(body).length !== keys.length || keys.some(key => !Object.hasOwn(body, key))) throw invalid();
  const result = {};
  for (const key of keys) {
    if (typeof body[key] !== 'string') throw invalid();
    const value = body[key].trim();
    if (!value || [...value].length > (key === 'account_number' ? 50 : 150)) throw invalid();
    if (key === 'account_number' && !/^[A-Za-z0-9]+$/.test(value)) throw invalid();
    result[key] = value;
  }
  return result;
}
