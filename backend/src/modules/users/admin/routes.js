import { Router } from 'express';
import { AuthError } from '../../auth/errors.js';
import { authenticate, requireOrigin, requireCsrf } from '../../auth/middleware.js';
import { adminUserId, adminUserQuery } from './validation.js';

export function adminUserRoutes(service, auth, config = {}) {
  const router=Router(),send=(res,data,meta={})=>res.status(200).json({data,meta:{server_time:new Date().toISOString(),...meta}});
  router.use(authenticate(auth),(req,res,next)=>{res.set('Cache-Control','no-store');if(!req.auth.user.capabilities.includes('ADMIN'))throw new AuthError(403,'FORBIDDEN','Bạn không có quyền thực hiện thao tác này.');next();});
  router.get('/',async(req,res)=>{const query=adminUserQuery(req.query),result=await service.list(query);send(res,result.items,{page:query.page,page_size:query.page_size,total:result.total});});
  router.get('/:id',async(req,res)=>send(res,await service.detail(adminUserId(req.params.id))));
  if(config.exclusiveRoles){
    const write=[requireOrigin(config.frontendUrl),requireCsrf];
    router.post('/',...write,async(req,res)=>send(res,await service.create(req.auth,req.body)));
    router.patch('/:id',...write,async(req,res)=>send(res,await service.edit(req.auth,adminUserId(req.params.id),req.body)));
    for(const action of ['lock','unlock','revoke'])
      router.post(`/:id/${action}`,...write,async(req,res)=>send(res,await service.access(req.auth,adminUserId(req.params.id),action,req.body)));
    router.delete('/:id',...write,async(req,res)=>send(res,await service.remove(req.auth,adminUserId(req.params.id))));
  }
  return router;
}
