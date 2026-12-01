
import { createHash, randomBytes } from 'node:crypto';
export const fixturePrefix = runId => 'phase11b-' + runId + '-';
export function fixtureUuid(runId,label) {
  const hex = createHash('sha256').update(runId + ':' + label).digest('hex');
  return hex.slice(0,8)+'-'+hex.slice(8,12)+'-4'+hex.slice(13,16)+'-8'+hex.slice(17,20)+'-'+hex.slice(20,32);
}
const time = value => new Date('1970-01-01T'+value+':00Z');
export const fixtureRoles = Object.freeze({admin:'ADMIN',owner:'OWNER',outsider:'OWNER',first:'CUSTOMER',second:'CUSTOMER',budget:'CUSTOMER',series:'CUSTOMER',history:'CUSTOMER'});
const emailOf = (prefix,label) => prefix+label+'@example.invalid';
export const provisionedOwnerEmail = runId => emailOf(fixturePrefix(runId),'admin-provisioned-owner');

export async function prepareFixtures(db,runId) {
  const prefix = fixturePrefix(runId);
  return db.$transaction(async tx=>{
    if (await tx.user.count({where:{email_normalized:{startsWith:prefix}}})
      || await tx.facility.count({where:{name:{startsWith:prefix}}})) throw new Error('PHASE11B_FIXTURES_ALREADY_EXIST');
    const [{now}] = await tx.$queryRawUnsafe('SELECT clock_timestamp() AS now');
    const actors = {};
    for (const [label,role] of Object.entries(fixtureRoles)) {
      const email=emailOf(prefix,label);
      const user=await tx.user.create({data:{email,email_normalized:email,full_name:label,role,status:'ACTIVE',created_at:now}});
      const session=await tx.authSession.create({data:{user_id:user.id,token_hash:randomBytes(32),
        csrf_token:randomBytes(32).toString('hex'),created_at:now,expires_at:new Date(+now+86400000)}});
      actors[label]={id:session.id,user:{id:String(user.id),role,capabilities:[role]}};
    }
    for (const label of ['owner','outsider']) await tx.ownerProfile.create({data:{
      user_id:BigInt(actors[label].user.id),provisioning_source:'ADMIN_PROVISIONED',
      provisioned_by_admin_id:BigInt(actors.admin.user.id),created_at:now,
    }});
    const revision=fixtureUuid(runId,'terms');
    const facilities={};
    for (const label of ['owner','outsider']) {
      const facility=await tx.facility.create({data:{owner_id:BigInt(actors[label].user.id),name:prefix+label,
        address:'Synthetic fixture only',district:'Ph\u01B0\u1EDDng H\u1EA3i Ch\u00E2u',phone:'0000000000',opening_time:time('06:00'),
        closing_time:time('22:00'),status:'ACTIVE',created_at:now,booking_terms_text:'Synthetic terms revision 1',
        booking_terms_revision:revision,booking_terms_updated_at:now}});
      const court=await tx.court.create({data:{facility_id:facility.id,name:'Synthetic court',status:'ACTIVE',created_at:now}});
      await tx.priceRule.create({data:{facility_id:facility.id,start_time:time('06:00'),end_time:time('22:00'),
        hourly_rate:'60000',created_at:now}});
      facilities[label]={facility,court};
    }
    const {facility,court}=facilities.owner;
    const customer_id=BigInt(actors.history.user.id), ownerId=BigInt(actors.owner.user.id);
    const start_at=new Date('2026-02-01T11:00:00Z'), end_at=new Date(+start_at+1800000);
    const created_at=new Date(+start_at-7200000), confirmed_at=new Date(+start_at-3600000);
    const money={total_amount:'60000',deposit_amount:'18000',remaining_amount:'42000'};
    const bank={bank_name_snapshot:'Synthetic bank',account_number_snapshot:'0',account_holder_snapshot:'SYNTHETIC'};
    const labels={facility_name_snapshot:facility.name,facility_address_snapshot:facility.address,court_name_snapshot:court.name};
    const legacySeries=await tx.bookingSeries.create({data:{customer_id,facility_id:facility.id,court_id:court.id,weekday:7,
      start_time:time('18:00'),end_time:time('18:30'),starts_on:new Date('2026-02-01'),ends_on:new Date('2026-02-01'),
      occurrence_count:1,status:'CONFIRMED',confirmation_expires_at:new Date(+created_at+1800000),
      ...money,...bank,...labels,confirmed_at,confirmed_by_user_id:ownerId,created_at}});
    const child=await tx.booking.create({data:{customer_id,court_id:court.id,booking_series_id:legacySeries.id,booking_flow_version:2,status:'CANCELLED',
      start_at,end_at,expires_at:legacySeries.confirmation_expires_at,confirmation_expires_at:legacySeries.confirmation_expires_at,...money,...bank,...labels,
      confirmed_at,confirmed_by_user_id:ownerId,cancelled_at:new Date(+start_at-1000),cancelled_by:'CUSTOMER',
      cancellation_reason:'Synthetic cancellation',created_at}});
    await tx.bookingSlot.create({data:{booking_id:child.id,start_at,end_at,hourly_rate_snapshot:'120000',slot_amount:'60000',created_at}});
    const proofBooking=await tx.booking.create({data:{customer_id,court_id:court.id,status:'CANCELLED',start_at:new Date(+start_at+3600000),
      end_at:new Date(+end_at+3600000),expires_at:new Date(+created_at+300000),...money,...bank,...labels,confirmed_at,
      confirmed_by_user_id:ownerId,cancelled_at:new Date(+start_at-1000),cancelled_by:'OWNER',cancellation_reason:'Synthetic cancellation',created_at}});
    await tx.bookingSlot.create({data:{booking_id:proofBooking.id,start_at:proofBooking.start_at,end_at:proofBooking.end_at,
      hourly_rate_snapshot:'120000',slot_amount:'60000',created_at}});
    await tx.paymentProof.create({data:{booking_id:proofBooking.id,image_path:prefix+'proof',mime_type:'image/png',size_bytes:10n,
      status:'APPROVED',submitted_at:created_at,reviewed_by:ownerId,reviewed_at:confirmed_at,created_at}});
    await tx.refund.create({data:{booking_id:proofBooking.id,amount:'18000',status:'PENDING',reason:'Synthetic refund',
      requested_at:proofBooking.cancelled_at,created_at}});
    return {actors,facilities,revision,now,prefix,legacySeries,proofBooking};
  });
}

export async function cleanupFixtures(db,runId) {
  const prefix=fixturePrefix(runId);
  return db.$transaction(async tx=>{
    const fixtureEmails=[...Object.keys(fixtureRoles).map(label=>emailOf(prefix,label)),provisionedOwnerEmail(runId)];
    const users=await tx.user.findMany({where:{email_normalized:{in:fixtureEmails}},select:{id:true}});
    const ids=users.map(user=>user.id);
    if (!ids.length) return;
    const facilities=await tx.facility.findMany({where:{owner_id:{in:ids}},select:{id:true,name:true}});
    if (facilities.some(row=>!row.name.startsWith(prefix))) throw new Error('PHASE11B_FOREIGN_FACILITY');
    const facilityIds=facilities.map(row=>row.id);
    const courts=await tx.court.findMany({where:{facility_id:{in:facilityIds}},select:{id:true}});
    const courtIds=courts.map(row=>row.id);
    const where={OR:[{court_id:{in:courtIds}},{customer_id:{in:ids}}]};
    const select={id:true,court_id:true,customer_id:true};
    const bookings=await tx.booking.findMany({where,select});
    const series=await tx.bookingSeries.findMany({where,select});
    if ([...bookings,...series].some(row=>!courtIds.includes(row.court_id)||!ids.includes(row.customer_id)))
      throw new Error('PHASE11B_FOREIGN_BOOKING_REFERENCE');
    const bookingIds=bookings.map(row=>row.id);
    const seriesIds=series.map(row=>row.id);
    await tx.notification.deleteMany({where:{recipient_id:{in:ids},OR:[{booking_id:{in:bookingIds}},
      {booking_series_id:{in:seriesIds}},{facility_id:{in:facilityIds}}]}});
    await tx.bookingReconciliationEvent.deleteMany({where:{booking_id:{in:bookingIds},actor_user_id:{in:ids}}});
    await tx.refund.deleteMany({where:{booking_id:{in:bookingIds}}});
    await tx.paymentProof.deleteMany({where:{booking_id:{in:bookingIds}}});
    await tx.courtSlotLock.deleteMany({where:{court_id:{in:courtIds},bookingSlot:{booking_id:{in:bookingIds}}}});
    await tx.bookingSlot.deleteMany({where:{booking_id:{in:bookingIds}}});
    await tx.booking.deleteMany({where:{id:{in:bookingIds}}});
    await tx.bookingSeries.deleteMany({where:{id:{in:seriesIds}}});
    await tx.courtBlock.deleteMany({where:{court_id:{in:courtIds},created_by:{in:ids}}});
    await tx.priceRule.deleteMany({where:{facility_id:{in:facilityIds}}});
    await tx.court.deleteMany({where:{id:{in:courtIds}}});
    await tx.facility.deleteMany({where:{id:{in:facilityIds}}});
    await tx.ownerProfile.deleteMany({where:{user_id:{in:ids}}});
    await tx.authSession.deleteMany({where:{user_id:{in:ids}}});
    await tx.user.deleteMany({where:{id:{in:ids}}});
  });
}
