import argon2 from 'argon2';
import { AuthError, invalid } from '../../auth/errors.js';
import { validate } from '../../auth/validation.js';
import { passwordOptions } from '../../auth/password.js';

const missing = () => new AuthError(404, 'RESOURCE_NOT_FOUND', 'Không tìm thấy User trong phạm vi quản lý.');
// Admin cannot be a deletion target. Provisioner provenance is restricted to Admin by the candidate trigger/FK.
const protectedRelations = [
  'authSessions','passwordResetTokens','ownerRequests','reviewedOwnerRequests',
  'reviewedFacilities','bookings','confirmedBookings','bookingReconciliationEvents','bookingSeries',
  'confirmedBookingSeries','reviewedPaymentProofs','courtBlocks','favorites','moderatedReviews',
  'notifications','editedContentPages',
];
const dependencies = () => new AuthError(409,'ACCOUNT_HAS_DEPENDENCIES','This account has related records.');
const capabilities = (row, exclusive) => exclusive && row.role === 'OWNER' ? ['OWNER'] : !exclusive && row.ownerProfile ? ['CUSTOMER','OWNER'] : ['CUSTOMER'];
const presentAccount = (row, exclusive) => ({ id:String(row.id),full_name:row.full_name,email:row.email,phone:row.phone,status:row.status,
  capabilities:capabilities(row, exclusive),has_local_password:row.password_hash !== null,created_at:row.created_at.toISOString(),
  locked_at:row.locked_at?.toISOString() ?? null,locked_reason:row.locked_reason ?? null });

export function createAdminUserService(db, {exclusiveRoles=false} = {}) {
  const present = row => presentAccount(row, exclusiveRoles);
  const select = { id:true,full_name:true,email:true,phone:true,status:true,password_hash:true,created_at:true,locked_at:true,locked_reason:true,ownerProfile:{select:{user_id:true}},...(exclusiveRoles?{role:true}:{}) };
  const scope=exclusiveRoles?{role:{in:['CUSTOMER','OWNER']}}:{role:'CUSTOMER'};
  const now=async tx=>(await tx.$queryRaw`SELECT clock_timestamp() AS now`)[0].now;
  async function mutate(actor,id,work){
    if(!exclusiveRoles)throw new AuthError(503,'ADMIN_ACCOUNTS_UNAVAILABLE','Chức năng quản lý tài khoản chưa khả dụng.');
    const adminId=BigInt(actor.user.id);
    try{return await db.$transaction(async tx=>{
      const ids=[...new Set([adminId,...(id==null?[]:[id])])].sort((a,b)=>a<b?-1:a>b?1:0);
      for(const userId of ids)await tx.$queryRaw`SELECT id FROM users WHERE id=${userId} FOR UPDATE`;
      const time=await now(tx);
      const session=await tx.authSession.findUnique({where:{id:actor.id},include:{user:true}});
      if(!session||session.user_id!==adminId||session.revoked_at||session.expires_at<=time||session.user.status!=='ACTIVE')
        throw new AuthError(401,'SESSION_EXPIRED','Phiên đăng nhập không hợp lệ.');
      if(session.user.role!=='ADMIN')throw new AuthError(403,'FORBIDDEN','Không có quyền quản lý tài khoản.');
      if(id!=null&&!await tx.user.findFirst({where:{id,...scope},select:{id:true}}))throw missing();
      return work(tx,time);
    });}catch(e){
      if(e?.code==='P2002')throw new AuthError(409,'EMAIL_ALREADY_EXISTS','Email đã được sử dụng.');
      if(e?.code==='P2003')throw new AuthError(409,'ACCOUNT_HAS_DEPENDENCIES','Tài khoản còn dữ liệu liên quan. Có thể khóa tài khoản.');
      throw e;
    }
  }
  return {
    async list(query) {
      const where = { ...scope, ...(query.status ? {status:query.status} : {}),
        ...(exclusiveRoles&&query.capability ? {role:query.capability} : !exclusiveRoles&&query.capability === 'OWNER' ? {ownerProfile:{isNot:null}} : {}),
        ...(query.q ? {OR:[{full_name:{contains:query.q,mode:'insensitive'}},{email:{contains:query.q,mode:'insensitive'}}]} : {}) };
      const [rows,total] = await db.$transaction(async tx => {
        const pageRows = await tx.user.findMany({where,select,orderBy:[{created_at:'desc'},{id:'desc'}],skip:(query.page-1)*query.page_size,take:query.page_size});
        const count = await tx.user.count({where});
        return [pageRows,count];
      },{isolationLevel:'RepeatableRead',maxWait:20000,timeout:20000});
      return {items:rows.map(present),total};
    },
    async detail(id) {
      const row = await db.user.findFirst({where:{id,...scope},select});
      if (!row) throw missing();
      return present(row);
    },
    async create(actor,body){
      const {role,...fields}=body??{};
      if(!['CUSTOMER','OWNER'].includes(role))throw invalid();
      const input=validate(fields,true);
      return mutate(actor,null,async(tx,time)=>{
        const password_hash=await argon2.hash(input.password,passwordOptions);
        return present(await tx.user.create({data:{email:input.email,email_normalized:input.email,
          full_name:input.full_name,password_hash,role,status:'ACTIVE',created_at:time,
          ...(role === 'OWNER' ? { ownerProfile: { create: {
            provisioning_source:'ADMIN_PROVISIONED', provisioned_by_admin_id:BigInt(actor.user.id), created_at:time,
          } } } : {})},select}).catch(error => {
          if (role === 'OWNER' && (error.code === 'P2022' || error.code === 'P2004' || error.name === 'PrismaClientValidationError'))
            throw new AuthError(409,'OWNER_PROVISIONING_UNAVAILABLE','Owner provisioning schema is unavailable.');
          throw error;
        }));
      });
    },
    async edit(actor,id,body){
      if(!body||Object.keys(body).length!==1||typeof body.full_name!=='string')throw invalid();
      const full_name=body.full_name.trim();
      if(!full_name||[...full_name].length>150)throw invalid();
      return mutate(actor,id,async tx=>present(await tx.user.update({where:{id},data:{full_name},select})));
    },
    async access(actor,id,action,body){
      if(!['lock','unlock','revoke'].includes(action))throw invalid();
      const reason=action==='lock'&&typeof body?.reason==='string'?body.reason.trim():null;
      if(action==='lock'?(!reason||[...reason].length>500||Object.keys(body).length!==1):Object.keys(body??{}).length)throw invalid();
      return mutate(actor,id,async(tx,time)=>{
        if(action!=='unlock')await tx.authSession.updateMany({where:{user_id:id,revoked_at:null},data:{revoked_at:time}});
        if(action==='revoke')return {id:String(id),revoked:true};
        return present(await tx.user.update({where:{id},data:action==='lock'
          ?{status:'LOCKED',locked_at:time,locked_reason:reason}:{status:'ACTIVE',locked_at:null,locked_reason:null},select}));
      });
    },
    async remove(actor,id){
      return mutate(actor,id,async tx=>{
        const protectedAccount = await tx.user.findFirst({
          where:{id,OR:[{ownerProfile:{isNot:null}},...protectedRelations.map(relation => ({[relation]:{some:{}}}))]},
          select:{id:true},
        });
        if (protectedAccount) throw dependencies();
        await tx.user.delete({where:{id},select:{id:true}});
        return {id:String(id),deleted:true};
      });
    },
  };
}
