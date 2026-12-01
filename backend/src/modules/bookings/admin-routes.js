import { Router } from 'express';
import { AuthError, invalid } from '../auth/errors.js';
import { authenticate, requireCsrf, requireOrigin } from '../auth/middleware.js';
import { requestId } from './rules.js';
import { adminBookingListQuery, directResolutionInput } from './admin-validation.js';

export function adminBookingRoutes(service, auth, config) {
  const router = Router();
  router.use(authenticate(auth), (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!req.auth.user.capabilities.includes('ADMIN')) throw new AuthError(403, 'FORBIDDEN', 'B\u1ea1n kh\u00f4ng c\u00f3 quy\u1ec1n th\u1ef1c hi\u1ec7n thao t\u00e1c n\u00e0y.');
    next();
  });
  router.get('/', async (req, res) => res.json(await service.list(req.auth, adminBookingListQuery(req.query))));
  router.get('/:id', async (req, res) => {
    if (Object.keys(req.query).length) throw invalid();
    res.json(await service.detail(req.auth, requestId(req.params.id)));
  });
  router.post('/:id/direct-resolution', requireOrigin(config.frontendUrl), requireCsrf, async (req, res) => {
    if (Object.keys(req.query).length) throw invalid();
    res.json(await service.resolve(req.auth, requestId(req.params.id), directResolutionInput(req.body)));
  });
  return router;
}
