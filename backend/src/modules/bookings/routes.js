import { Router } from 'express';
import { AuthError, invalid } from '../auth/errors.js';
import { authenticate, requireOrigin, requireCsrf } from '../auth/middleware.js';
import { input, requestId, pagination, cancellationInput, directCancellationInput, emptyMutationInput, createRequestId } from './rules.js';
import { BOOKING_FLOW_V3, BOOKING_V3_VARIANT_DIRECT } from './config.js';
import { createBookingHttpStatus } from './service.js';

export function bookingRoutes(service, auth, config) {
  const router = Router();
  router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  router.use(authenticate(auth), (req, _res, next) => {
    if (!req.auth.user.capabilities.includes('CUSTOMER')) throw new AuthError(403, 'FORBIDDEN', 'Bạn không có quyền thực hiện thao tác này.');
    next();
  });
  router.post('/', requireOrigin(config.frontendUrl), requireCsrf, async (req, res) => {
    if (Object.keys(req.query).length) throw invalid();
    const directContact = config.bookingFlowVersion === BOOKING_FLOW_V3 && config.bookingV3FlowVariant === BOOKING_V3_VARIANT_DIRECT;
    const result = await service.create(req.auth, input(req.body, { directContact, termsV2: config.bookingTermsV2Enabled === true }));
    res.status(createBookingHttpStatus(result)).json(result);
  });
  router.get('/', async (req, res) => res.json(await service.list(req.auth, pagination(req.query))));
  router.get('/by-create-request/:create_request_id', async (req, res) => {
    if (Object.keys(req.query).length) throw invalid();
    res.json(await service.byCreateRequest(req.auth, createRequestId(req.params.create_request_id)));
  });
  router.post('/:id/cancel', requireOrigin(config.frontendUrl), requireCsrf, async (req, res) => {
    if (Object.keys(req.query).length) throw invalid();
    const directShape = req.body && typeof req.body === 'object' && Object.hasOwn(req.body, 'deposit_transfer_status');
    res.json(await service.cancel(req.auth, requestId(req.params.id), directShape ? directCancellationInput(req.body) : cancellationInput(req.body)));
  });
  router.post('/:id/transfer-claim', requireOrigin(config.frontendUrl), requireCsrf, async (req, res) => {
    if (Object.keys(req.query).length) throw invalid(); emptyMutationInput(req.body);
    res.json(await service.claimTransfer(req.auth, requestId(req.params.id)));
  });
  router.post('/:id/payment-recheck', requireOrigin(config.frontendUrl), requireCsrf, async (req, res) => {
    if (Object.keys(req.query).length) throw invalid(); emptyMutationInput(req.body);
    res.json(await service.requestPaymentRecheck(req.auth, requestId(req.params.id)));
  });
  router.get('/:id', async (req, res) => {
    if (Object.keys(req.query).length) throw invalid();
    res.json(await service.detail(req.auth, requestId(req.params.id)));
  });
  return router;
}
