import dotenv from 'dotenv';
import { bookingDirectPendingLimit, bookingFlowVersion, bookingV3FlowVariant, recurringV3DirectEnabled } from '../modules/bookings/config.js';
import { resolveFrontendOrigin, resolvePublicCatalogOnly } from './runtime-mode.js';
import { parseVerifiedFacilityIds } from './verified-facilities.js';

const manualRehearsal = process.env.BOOKING_V3_MANUAL_REHEARSAL === '1';
const manualDemo = process.env.BOOKING_V3_DEMO_MANUAL === '1';
const localUat = process.env.BOOKING_PHASE12_UAT === '1';
if ([manualRehearsal, manualDemo, localUat].filter(Boolean).length > 1) throw new Error('BOOKING_V3_ISOLATED_MODE_CONFLICT');
if (!manualRehearsal && !manualDemo && !localUat) dotenv.config({ quiet: true });

const frontendOrigin = resolveFrontendOrigin(process.env.FRONTEND_URL, { production: process.env.NODE_ENV === 'production' });

const port = Number(process.env.PORT || 3000);
const host = process.env.BIND_HOST || undefined;

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535');
}
if ((manualRehearsal || manualDemo || localUat) && host !== '127.0.0.1') throw new Error('BOOKING_V3_MANUAL_BIND_HOST_INVALID');

function googleOAuthConfig() {
  const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID || '';
  const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET || '';
  const redirectUri = process.env.GOOGLE_OAUTH_REDIRECT_URI || '';
  const stateSecret = process.env.GOOGLE_OAUTH_STATE_SECRET || '';
  const values = [clientId, clientSecret, redirectUri, stateSecret];
  if (values.every(value => !value)) return Object.freeze({ enabled: false });
  if (values.some(value => !value) || [...stateSecret].length < 32) throw new Error('GOOGLE_OAUTH_CONFIG_INVALID');
  let parsed;
  try { parsed = new URL(redirectUri); } catch { throw new Error('GOOGLE_OAUTH_CONFIG_INVALID'); }
  if (parsed.protocol !== 'https:' && !(process.env.NODE_ENV !== 'production' && parsed.protocol === 'http:' && parsed.hostname === 'localhost')) throw new Error('GOOGLE_OAUTH_CONFIG_INVALID');
  return Object.freeze({ enabled: true, clientId, clientSecret, redirectUri: parsed.toString(), stateSecret });
}

const publicCatalogOnly = resolvePublicCatalogOnly(process.env.PUBLIC_CATALOG_ONLY, {
  required: process.env.NODE_ENV === 'production',
});
if (!publicCatalogOnly && process.env.NODE_ENV === 'production' && process.env.PUBLIC_VERIFIED_FACILITY_IDS !== undefined) {
  throw new Error('PUBLIC_VERIFIED_FACILITY_IDS_REQUIRES_PUBLIC_CATALOG_ONLY');
}
const publicVerifiedFacilityIds = publicCatalogOnly
  ? parseVerifiedFacilityIds(process.env.PUBLIC_VERIFIED_FACILITY_IDS)
  : null;
const configuredBookingFlowVersion = publicCatalogOnly ? 1 : bookingFlowVersion(process.env.BOOKING_FLOW_VERSION, { required: process.env.NODE_ENV === 'production' });
const configuredBookingV3FlowVariant = publicCatalogOnly ? null : bookingV3FlowVariant(process.env.BOOKING_V3_FLOW_VARIANT, configuredBookingFlowVersion);
if (!publicCatalogOnly && process.env.NODE_ENV === 'production'
  && (configuredBookingFlowVersion !== 3 || configuredBookingV3FlowVariant !== 'DIRECT_OWNER_CONTACT')) {
  throw new Error('PRODUCTION_BOOKING_FLOW_CONFIG_INVALID');
}

export const env = {
  port,
  host,
  nodeEnv: process.env.NODE_ENV || 'development',
  frontendUrl: frontendOrigin,
  publicCatalogOnly,
  publicVerifiedFacilityIds,
  bookingFlowVersion: configuredBookingFlowVersion,
  bookingV3FlowVariant: configuredBookingV3FlowVariant,
  bookingDirectPendingLimit: bookingDirectPendingLimit(process.env.BOOKING_DIRECT_PENDING_LIMIT),
  recurringV3DirectEnabled: recurringV3DirectEnabled(process.env.RECURRING_V3_DIRECT_ENABLED),
  bookingTermsV2Enabled: process.env.BOOKING_TERMS_V2_ENABLED === '1',
  bookingTermsV2SchemaVerified: process.env.BOOKING_TERMS_V2_SCHEMA_VERIFIED === '1',
  graduationDemoAnalytics: process.env.GRADUATION_DEMO_ANALYTICS === '1',
  exclusiveRoles: process.env.EXCLUSIVE_ROLES_SCHEMA_VERIFIED === '1',
  googleOAuth: googleOAuthConfig(),
};
