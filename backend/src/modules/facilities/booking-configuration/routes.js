import { Router } from 'express';
import { AuthError } from '../../auth/errors.js';
import { authenticate, requireOrigin, requireCsrf } from '../../auth/middleware.js';
import { requestId, noQuery } from './validation.js';

export function bookingConfigurationRoutes(service, auth, config) {
  const router = Router();
  const guard = [authenticate(auth), (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!req.auth.user.capabilities.includes('OWNER')) throw new AuthError(403, 'FORBIDDEN', 'Bạn không có quyền thực hiện thao tác này.');
    noQuery(req.query); next();
  }];
  const send = (res, data) => res.status(200).json({ data, meta: { server_time: new Date().toISOString() } });
  if (config.bookingTermsV2SchemaVerified === true && config.exclusiveRoles === true) {
    router.get('/:facility_id/terms', ...guard,
      async (req, res) => send(res, await service.getTerms(req.auth, requestId(req.params.facility_id))));
    router.put('/:facility_id/terms', ...guard, requireOrigin(config.frontendUrl), requireCsrf,
      async (req, res) => send(res, await service.putTerms(req.auth, requestId(req.params.facility_id), req.body)));
  }
  router.get('/:facility_id/contact', ...guard, async (req, res) => send(res, await service.getContact(req.auth, requestId(req.params.facility_id))));
  router.put('/:facility_id/contact', ...guard, requireOrigin(config.frontendUrl), requireCsrf,
    async (req, res) => send(res, await service.putContact(req.auth, requestId(req.params.facility_id), req.body)));
  for (const kind of ['price-rules', 'cancellation-policy']) {
    router.get(`/:facility_id/${kind}`, ...guard, async (req, res) => send(res, await service.get(req.auth, requestId(req.params.facility_id), kind)));
    router.put(`/:facility_id/${kind}`, ...guard, requireOrigin(config.frontendUrl), requireCsrf, async (req, res) => send(res, await service.put(req.auth, requestId(req.params.facility_id), kind, req.body)));
  }
  return router;
}
