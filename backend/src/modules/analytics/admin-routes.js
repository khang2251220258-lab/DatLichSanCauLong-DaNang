import { Router } from 'express';
import { AuthError, invalid } from '../auth/errors.js';
import { authenticate } from '../auth/middleware.js';
import { overviewQuery } from './owner-validation.js';

export function adminAnalyticsRoutes(insights,auth) {
  const router=Router();
  router.get('/overview',authenticate(auth),async (req,res)=>{
    res.set('Cache-Control','no-store');
    if (req.auth.user.role!=='ADMIN' || !req.auth.user.capabilities.includes('ADMIN'))
      throw new AuthError(403,'FORBIDDEN','Admin role required.');
    if (Object.keys(req.query).some(key=>!['from','to'].includes(key))) throw invalid();
    res.json(await insights(req.auth,overviewQuery(req.query),true));
  });
  return router;
}
