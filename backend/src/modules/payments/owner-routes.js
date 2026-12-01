import { Router } from 'express';
import { AuthError, invalid } from '../auth/errors.js';
import { authenticate, requireOrigin, requireCsrf } from '../auth/middleware.js';
import { cancellationReasonInput, directOwnerCancellationInput, emptyBody, ownerListQuery, rejectInput, requestId } from './owner-validation.js';

export function ownerPaymentRoutes(service, auth, config) {
  const router = Router();
  const guard = [authenticate(auth), (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!req.auth.user.capabilities.includes('OWNER')) throw new AuthError(403, 'FORBIDDEN', 'Bạn không có quyền thực hiện thao tác này.');
    next();
  }];
  const noQuery = (req, _res, next) => { if (Object.keys(req.query).length) throw invalid(); next(); };
  const mutation = [...guard, noQuery, requireOrigin(config.frontendUrl), requireCsrf];

  router.get('/bookings', ...guard, async (req, res) => res.json(await service.list(req.auth, ownerListQuery(req.query))));
  router.get('/bookings/:booking_id', ...guard, noQuery, async (req, res) => res.json(await service.bookingDetail(req.auth, requestId(req.params.booking_id))));
  router.post('/bookings/:booking_id/cancel', ...mutation, async (req, res) => {
    const directShape = req.body && typeof req.body === 'object' && Object.hasOwn(req.body, 'deposit_received');
    res.json(await service.cancelBooking(req.auth, requestId(req.params.booking_id),
      directShape ? directOwnerCancellationInput(req.body) : cancellationReasonInput(req.body)));
  });
  router.post('/bookings/:booking_id/complete', ...mutation, async (req, res) => {
    emptyBody(req.body); res.json(await service.completeBooking(req.auth, requestId(req.params.booking_id)));
  });
  router.post('/bookings/:booking_id/confirm', ...mutation, async (req, res) => {
    emptyBody(req.body); res.json(await service.confirmBooking(req.auth, requestId(req.params.booking_id)));
  });
  router.post('/bookings/:booking_id/reject', ...mutation, async (req, res) => {
    res.json(await service.rejectV2Booking(req.auth, requestId(req.params.booking_id), rejectInput(req.body)));
  });
  router.post('/bookings/:booking_id/payment-confirm', ...mutation, async (req, res) => {
    emptyBody(req.body); res.json(await service.confirmV3Booking(req.auth, requestId(req.params.booking_id)));
  });
  router.post('/bookings/:booking_id/payment-not-received', ...mutation, async (req, res) => {
    res.json(await service.reportV3PaymentIssue(req.auth, requestId(req.params.booking_id), rejectInput(req.body)));
  });
  router.post('/bookings/:booking_id/payment-issue-close', ...mutation, async (req, res) => {
    res.json(await service.closeV3PaymentIssue(req.auth, requestId(req.params.booking_id), rejectInput(req.body)));
  });
  router.get('/payments/:proof_id', ...guard, noQuery, async (req, res) => res.json(await service.proofDetail(req.auth, requestId(req.params.proof_id))));
  router.post('/payments/:proof_id/confirm', ...mutation, async (req, res) => {
    emptyBody(req.body); res.json(await service.confirm(req.auth, requestId(req.params.proof_id)));
  });
  router.post('/payments/:proof_id/reject', ...mutation, async (req, res) => {
    res.json(await service.reject(req.auth, requestId(req.params.proof_id), rejectInput(req.body)));
  });
  return router;
}
