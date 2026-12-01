import { Router } from 'express';
import { authenticate, requireCsrf, requireOrigin } from '../auth/middleware.js';
import { invalid } from '../auth/errors.js';
import { pagination, requestId } from '../users/owner-requests/validation.js';

export function notificationRoutes(service,auth,config){
  const router=Router();router.use(authenticate(auth));router.use((_req,res,next)=>{res.set('Cache-Control','no-store');next();});
  router.get('/',async(req,res)=>res.json(await service.list(req.auth,pagination(req.query))));
  router.patch('/read-all',requireOrigin(config.frontendUrl),requireCsrf,async(req,res)=>{
    if(Object.keys(req.query).length || !req.body || typeof req.body!=='object' || Array.isArray(req.body) || Object.keys(req.body).length)throw invalid();
    res.json(await service.markAllRead(req.auth));
  });
  router.patch('/:id/read',requireOrigin(config.frontendUrl),requireCsrf,async(req,res)=>{
    if(Object.keys(req.query).length||!req.body||typeof req.body!=='object'||Array.isArray(req.body)||Object.keys(req.body).length)throw invalid();
    res.json(await service.markRead(req.auth,requestId(req.params.id)));
  });
  return router;
}
