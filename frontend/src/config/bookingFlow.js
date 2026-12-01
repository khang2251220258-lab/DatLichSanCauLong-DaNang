import { resolvePublicCatalogOnly } from './runtimeMode';

export const DIRECT_OWNER_CONTACT = 'DIRECT_OWNER_CONTACT';

export function resolveBookingV3Variant(env = {}) {
  if (resolvePublicCatalogOnly(env)) return null;
  const value = env.VITE_BOOKING_V3_FLOW_VARIANT;
  if (value === DIRECT_OWNER_CONTACT) return value;
  if (env.PROD) throw new Error('BOOKING_V3_FRONTEND_VARIANT_REQUIRED');
  if (value === undefined || value === null || value === '') return null;
  throw new Error('BOOKING_V3_FRONTEND_VARIANT_INVALID');
}

export const bookingV3Variant = resolveBookingV3Variant(import.meta.env);
