import { createFacilityService } from './modules/facilities/service.js';
import { createBookingService } from './modules/bookings/service.js';
import { createAdminBookingService } from './modules/bookings/admin-service.js';
import { adminBookingRoutes } from './modules/bookings/admin-routes.js';
import { bookingRoutes } from './modules/bookings/routes.js';
import { createBookingSeriesService } from './modules/bookings/series-service.js';
import { readBookingTerms } from './modules/bookings/facility-terms.js';
import { createTermsLifecycleService, termsLifecycleRoutes } from './modules/bookings/terms-lifecycle.js';
import { recurringCreateRoutes, customerSeriesRoutes, ownerSeriesRoutes } from './modules/bookings/series-routes.js';
import { paymentRoutes } from './modules/payments/routes.js';
import { createPaymentService } from './modules/payments/service.js';
import { createProofStorage } from './modules/payments/storage.js';
import { createOwnerPaymentService } from './modules/payments/owner-service.js';
import { ownerPaymentRoutes } from './modules/payments/owner-routes.js';
import { createRefundService } from './modules/refunds/service.js';
import { refundRoutes } from './modules/refunds/routes.js';
import { createPublicFacilityService } from './modules/facilities/public/service.js';
import { publicFacilityRoutes } from './modules/facilities/public/routes.js';
import { createRecurringSearchService } from './modules/facilities/recurring/service.js';
import { facilityRoutes } from './modules/facilities/routes.js';
import { createCourtService } from './modules/courts/service.js';
import { createAvailabilityService } from './modules/courts/availability/service.js';
import { availabilityRoutes } from './modules/courts/availability/routes.js';
import { courtRoutes } from './modules/courts/routes.js';
import { createBookingConfigurationService } from './modules/facilities/booking-configuration/service.js';
import { bookingConfigurationRoutes } from './modules/facilities/booking-configuration/routes.js';
import { createPresentationService } from './modules/facilities/presentation/service.js';
import { presentationRoutes } from './modules/facilities/presentation/routes.js';
import { createImageStorage } from './modules/facilities/presentation/storage.js';
import express from 'express';
import cors from 'cors';
import { env } from './config/env.js';
import { createHealthRoutes } from './routes/index.js';
import { prisma } from './config/prisma.js';
import { createAuthService } from './modules/auth/service.js';
import { authRoutes, apiError } from './modules/auth/routes.js';
import { createResetEmail } from './modules/auth/email.js';
import { createGoogleOAuth } from './modules/auth/google.js';
import { createOwnerRequestService } from './modules/users/owner-requests/service.js';
import { ownerRequestRoutes } from './modules/users/owner-requests/routes.js';
import { createProfileService } from './modules/users/profile/service.js';
import { profileRoutes } from './modules/users/profile/routes.js';
import { createAdminUserService } from './modules/users/admin/service.js';
import { adminUserRoutes } from './modules/users/admin/routes.js';
import { createOwnerAnalyticsService } from './modules/analytics/owner-service.js';
import { createOccurrenceInsightsService } from './modules/analytics/occurrence-insights.js';
import { adminAnalyticsRoutes } from './modules/analytics/admin-routes.js';
import { ownerAnalyticsRoutes } from './modules/analytics/owner-routes.js';
import { createNotificationService } from './modules/notifications/service.js';
import { notificationRoutes } from './modules/notifications/routes.js';

export function createApp(db = prisma, config = env, limits, emailAdapter = createResetEmail(config), facilityDistricts, imageStorage = createImageStorage(), imageLogger = console, proofStorage = createProofStorage(), proofLogger = console) {
  if (config.nodeEnv === 'production' && (!config.frontendUrl.startsWith('https://') || new URL(config.frontendUrl).origin !== config.frontendUrl)) throw new Error('PRODUCTION_FRONTEND_ORIGIN_INVALID');
  if (config.publicCatalogOnly && !Array.isArray(config.publicVerifiedFacilityIds)) throw new Error('PUBLIC_VERIFIED_FACILITY_IDS_REQUIRED');
  const app = express();
  app.use(cors({ origin: config.frontendUrl, credentials: true }));
  app.use(express.json({ limit: '16kb' }));
  app.use('/api/v1', createHealthRoutes(db));
  app.use('/api/v1/courts', availabilityRoutes(createAvailabilityService(db, config.publicVerifiedFacilityIds)));
  const publicFacilities = createPublicFacilityService(db, imageStorage, config.publicVerifiedFacilityIds);
  if (!config.publicCatalogOnly && config.bookingTermsV2Enabled === true) {
    const detail = publicFacilities.detail;
    publicFacilities.detail = async id => {
      const facility = await detail(id);
      const terms = await readBookingTerms(db, id);
      return { ...facility, booking_terms: terms, terms_available: terms !== null };
    };
  }
  app.use('/api/v1/facilities', publicFacilityRoutes(
    publicFacilities,
    createRecurringSearchService(db, imageStorage, config.publicVerifiedFacilityIds),
  ));
  if (config.publicCatalogOnly) {
    app.use('/api/v1', (_request, response) => response.status(404).json({
      error: { code: 'RESOURCE_NOT_FOUND', message: 'Resource not found' },
    }));
    app.use(apiError);
    return app;
  }
  const authService = createAuthService(db, emailAdapter, config);
  const auth = authRoutes(authService, config, limits, createGoogleOAuth(config));
  app.locals.passwordTasks = auth.passwordTasks;
  app.use('/api/v1/auth', auth);
  const series = createBookingSeriesService(db, proofStorage, {
    exclusiveRoles: config.exclusiveRoles,
    bookingTermsV2Enabled: config.bookingTermsV2Enabled,
    bookingTermsV2SchemaVerified: config.bookingTermsV2SchemaVerified,
    recurringV3DirectEnabled: config.recurringV3DirectEnabled,
    directPendingLimit: config.bookingDirectPendingLimit,
  });
  app.use('/api/v1/bookings/recurring', recurringCreateRoutes(series, authService, config));
  app.use('/api/v1/booking-series', customerSeriesRoutes(series, authService, config));
  const termsLifecycle = createTermsLifecycleService(db, config);
  app.use('/api/v1/bookings', termsLifecycleRoutes(termsLifecycle, authService, config, false));
  app.use('/api/v1/owner/bookings', termsLifecycleRoutes(termsLifecycle, authService, config, true));
  app.use('/api/v1/bookings', bookingRoutes(createBookingService(db, proofStorage, {
    exclusiveRoles: config.exclusiveRoles,
    flowVersion: config.bookingFlowVersion,
    flowVariant: config.bookingV3FlowVariant,
    bookingTermsV2Enabled: config.bookingTermsV2Enabled,
    bookingTermsV2SchemaVerified: config.bookingTermsV2SchemaVerified,
    recurringV3DirectEnabled: config.recurringV3DirectEnabled,
    directPendingLimit: config.bookingDirectPendingLimit,
  }), authService, config));
  app.use('/api/v1/admin/bookings', adminBookingRoutes(createAdminBookingService(db, config), authService, config));
  app.use('/api/v1/owner/booking-series', ownerSeriesRoutes(series, authService, config));
  const analyticsInsights = createOccurrenceInsightsService(db, config);
  app.use('/api/v1/owner/analytics', ownerAnalyticsRoutes(createOwnerAnalyticsService(db, config), authService, config, analyticsInsights));
  app.use('/api/v1/admin/analytics', adminAnalyticsRoutes(analyticsInsights, authService));
  app.use('/api/v1/payments', paymentRoutes(createPaymentService(db, proofStorage, proofLogger), authService, config));
  app.use('/api/v1/owner', ownerPaymentRoutes(createOwnerPaymentService(db, proofStorage, config), authService, config));
  const refunds = createRefundService(db, proofStorage, proofLogger, config);
  app.use('/api/v1/refunds', refundRoutes(refunds, authService, config));
  app.use('/api/v1/owner/refunds', refundRoutes(refunds, authService, config, true));
  const ownerRequests = createOwnerRequestService(db, config);
  app.use('/api/v1/users/me/owner-requests', ownerRequestRoutes(ownerRequests, authService, config));
  app.use('/api/v1/users/me', profileRoutes(createProfileService(db), authService, config));
  app.use('/api/v1/admin/users', adminUserRoutes(createAdminUserService(db, config), authService, config));
  app.use('/api/v1/notifications', notificationRoutes(createNotificationService(db, config), authService, config));
  app.use('/api/v1/admin/owner-requests', ownerRequestRoutes(ownerRequests, authService, config, true));
  const facilities = createFacilityService(db, facilityDistricts, config);
  const presentation = createPresentationService(db, imageStorage, imageLogger, config);
  app.use('/api/v1/owner', presentationRoutes(presentation, authService, config));
  app.use('/api/v1/admin', presentationRoutes(presentation, authService, config, true));
  app.use('/api/v1/owner/facilities', bookingConfigurationRoutes(createBookingConfigurationService(db, config), authService, config));
  app.use('/api/v1/owner', courtRoutes(createCourtService(db, config), authService, config));
  app.use('/api/v1/owner/facilities', facilityRoutes(facilities, authService, config));
  app.use('/api/v1/admin/facilities', facilityRoutes(facilities, authService, config, true));
  app.use(apiError);
  return app;
}
const app = createApp();

export default app;
