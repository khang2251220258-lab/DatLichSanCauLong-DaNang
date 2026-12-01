export const persistentParent = 'E:\\BOOKING_REHEARSAL';
export const persistentName = 'phase12-uat-4f78bdfa-2bf6-4a69-b1eb-68793918afb4';
export const persistentRoot = persistentParent + '\\' + persistentName;
export const persistentSetupApproval = 'I_APPROVE_PHASE12_PERSISTENT_SETUP_ONCE';
export const persistentRuntimeApproval = 'I_APPROVE_PHASE12_PERSISTENT_RUNTIME';
export const persistentMarker = 'phase12-persistent-ready';

export function persistentSetupPassword(env) {
  if (!/^[a-f0-9]{64}$/u.test(env.PHASE12_PG_PASSWORD ?? '')) throw new Error('PHASE12_PERSISTENT_PASSWORD_REQUIRED');
  return env.PHASE12_PG_PASSWORD;
}
