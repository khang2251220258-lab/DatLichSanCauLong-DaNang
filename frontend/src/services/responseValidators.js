const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const number = value => typeof value === 'number' && Number.isFinite(value);
const pagination = meta => object(meta) && number(meta.page) && number(meta.page_size) && number(meta.total);
const instant = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
const money = value => typeof value === 'string' && /^\d+(?:\.\d{1,2})?$/.test(value);
const url = value => { try { return typeof value === 'string' && new URL(value).protocol === 'https:'; } catch { return false; } };
const qrUrl = value => url(value) || (typeof value === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(value));
const bookingStatuses = new Set(['PENDING_PAYMENT','PENDING_CONFIRMATION','PAYMENT_ISSUE','CONFIRMED','COMPLETED','CANCELLED','REJECTED','EXPIRED']);
const refundStatuses = new Set(['PENDING','PROOF_SUBMITTED','REFUNDED']);
const refundSummaryFields = new Set(['id','booking_id','amount','status','reason','requested_at','proof_submitted_at','confirmed_at','refunded_at']);
const exactFields = (value, fields) => object(value)
  && Object.keys(value).length === fields.size
  && Object.keys(value).every(key => fields.has(key));
const nullableInstant = value => value === null || instant(value);
const refundSummary = value => exactFields(value, refundSummaryFields)
  && /^[1-9]\d*$/.test(String(value.id)) && /^[1-9]\d*$/.test(String(value.booking_id))
  && money(value.amount) && refundStatuses.has(value.status) && typeof value.reason === 'string' && value.reason.length > 0
  && instant(value.requested_at) && nullableInstant(value.proof_submitted_at) && nullableInstant(value.confirmed_at) && nullableInstant(value.refunded_at)
  && (value.status === 'PENDING' ? value.proof_submitted_at === null && value.confirmed_at === null && value.refunded_at === null
    : value.status === 'PROOF_SUBMITTED' ? value.proof_submitted_at !== null && value.confirmed_at === null && value.refunded_at === null
      : value.proof_submitted_at !== null && value.confirmed_at !== null && value.refunded_at !== null && value.confirmed_at === value.refunded_at);

export const listResponse = envelope => Array.isArray(envelope.data) && pagination(envelope.meta);
export const arrayResponse = envelope => Array.isArray(envelope.data);
export const detailResponse = envelope => object(envelope.data);
const ownerCourtFields = new Set(['id','facility_id','name','description','status','created_at','updated_at']);
export const ownerCourtResponse = envelope => exactFields(envelope,new Set(['data','meta']))
  && exactFields(envelope.meta,new Set(['server_time'])) && instant(envelope.meta.server_time)
  && exactFields(envelope.data,ownerCourtFields)
  && /^[1-9]\d*$/.test(String(envelope.data.id)) && /^[1-9]\d*$/.test(String(envelope.data.facility_id))
  && typeof envelope.data.name === 'string' && envelope.data.name.trim().length > 0
  && (envelope.data.description === null || typeof envelope.data.description === 'string')
  && ['ACTIVE','INACTIVE'].includes(envelope.data.status)
  && instant(envelope.data.created_at) && instant(envelope.data.updated_at);
const adminUserFields = new Set(['id','full_name','email','phone','status','capabilities','has_local_password','created_at','locked_at','locked_reason']);
const adminUser = value => exactFields(value,adminUserFields) && /^[1-9]\d*$/.test(String(value.id))
  && typeof value.full_name === 'string' && typeof value.email === 'string' && (value.phone === null || typeof value.phone === 'string')
  && ['ACTIVE','LOCKED'].includes(value.status) && Array.isArray(value.capabilities)
  && ['CUSTOMER','OWNER','CUSTOMER,OWNER'].includes(value.capabilities.join(','))
  && typeof value.has_local_password === 'boolean' && instant(value.created_at) && nullableInstant(value.locked_at)
  && (value.locked_reason === null || typeof value.locked_reason === 'string');
export const adminUserListResponse = envelope => exactFields(envelope,new Set(['data','meta'])) && pagination(envelope.meta)
  && instant(envelope.meta.server_time) && envelope.data.every(adminUser);
export const adminUserDetailResponse = expectedId => envelope => exactFields(envelope,new Set(['data','meta']))
  && exactFields(envelope.meta,new Set(['server_time'])) && instant(envelope.meta.server_time)
  && adminUser(envelope.data) && (expectedId === undefined || String(envelope.data.id) === String(expectedId));
const contactNumber = value => typeof value === 'string' && /^\+?[0-9]{8,15}$/.test(value);
const facilityContact = value => exactFields(value, new Set(['phone','zalo']))
  && contactNumber(value.phone) && contactNumber(value.zalo);
const facilityContactEnvelope = (envelope, allowMissingZalo) => exactFields(envelope, new Set(['data','meta']))
  && exactFields(envelope.meta, new Set(['server_time'])) && instant(envelope.meta.server_time)
  && exactFields(envelope.data, new Set(['phone','zalo_contact']))
  && contactNumber(envelope.data.phone)
  && (contactNumber(envelope.data.zalo_contact) || (allowMissingZalo && envelope.data.zalo_contact === null));
export const ownerFacilityContactReadResponse = envelope => facilityContactEnvelope(envelope, true);
export const ownerFacilityContactResponse = envelope => facilityContactEnvelope(envelope, false);
const publicAmenityFields = new Set(['id','name']);
const publicFacilityFields = new Set(['id','name','district','address','cover_image_url','amenities','external_key','data_classification','booking_eligibility','demo_disclosure']);
const publicFacilityIntervalFields = new Set([...publicFacilityFields,'matching_courts']);
const publicDemoMetadata = item => ['BOOKABLE','PREVIEW_ONLY'].includes(item.booking_eligibility)
  && (item.external_key === null || (typeof item.external_key === 'string' && item.external_key.trim().length > 0))
  && (item.data_classification === null || item.data_classification === 'SYNTHETIC_GRADUATION_DEMO')
  && (item.demo_disclosure === null || (typeof item.demo_disclosure === 'string' && item.demo_disclosure.trim().length > 0))
  && (item.data_classification !== 'SYNTHETIC_GRADUATION_DEMO'
    || (item.external_key !== null && item.demo_disclosure !== null
      && (item.booking_eligibility === 'PREVIEW_ONLY'
        || (item.external_key.length === 12 && /^DEMO-FAC-(00[1-9]|0[1-4][0-9]|050)$/.test(item.external_key)))));
const publicSummary = (item, interval) => exactFields(item, interval ? publicFacilityIntervalFields : publicFacilityFields)
  && positiveId(item.id)
  && ['name','district','address'].every(key => typeof item[key] === 'string' && item[key].trim().length > 0)
  && (item.cover_image_url === null || url(item.cover_image_url))
  && publicDemoMetadata(item)
  && Array.isArray(item.amenities)
  && item.amenities.every(value => exactFields(value, publicAmenityFields) && positiveId(value.id) && typeof value.name === 'string' && value.name.trim().length > 0)
  && (!interval || (Array.isArray(item.matching_courts) && item.matching_courts.length > 0
    && item.matching_courts.every(value => exactFields(value, publicAmenityFields) && positiveId(value.id) && typeof value.name === 'string' && value.name.trim().length > 0)));
export const facilityListResponse = (envelope, interval = false) => listResponse(envelope)
  && envelope.data.every(item => publicSummary(item, interval));
export const recurringSearchResponse = envelope => listResponse(envelope)
  && instant(envelope.meta.server_time)
  && Number.isInteger(envelope.meta.occurrence_count) && envelope.meta.occurrence_count > 0
  && envelope.data.every(item => publicSummary(item, true));
const directCustomerSummaryFields = new Set(['id','court_id','status','booking_flow_version','booking_flow_variant','start_at','end_at','expires_at',
  'confirmation_expires_at','created_at','total_amount','deposit_amount','remaining_amount','facility_name_snapshot','facility_address_snapshot',
  'court_name_snapshot','create_request_id','facility_contact']);
const termsCustomerSummaryFields = new Set([...directCustomerSummaryFields,'booking_contract','accepted_terms','rejected_at','rejection_reason']);
const directCustomerSummary = (value, terms = value.booking_contract === 'TERMS_V2') =>
  exactFields(value, terms ? termsCustomerSummaryFields : directCustomerSummaryFields) && positiveId(value.id) && positiveId(value.court_id)
  && value.booking_flow_version === 3 && value.booking_flow_variant === 'DIRECT_OWNER_CONTACT'
  && (['PENDING_CONFIRMATION','CONFIRMED','COMPLETED','CANCELLED'].includes(value.status) || (terms && value.status==='REJECTED'))
  && (!terms || (value.status==='REJECTED'
    ? instant(value.rejected_at) && typeof value.rejection_reason==='string' && value.rejection_reason.trim().length>0
    : value.rejected_at===null && value.rejection_reason===null))
  && instant(value.start_at) && instant(value.end_at) && value.expires_at === null && value.confirmation_expires_at === null
  && instant(value.created_at) && (terms ? termsAmounts(value) && termsSnapshot(value.accepted_terms)
    : ['total_amount','deposit_amount','remaining_amount'].every(key => money(value[key])))
  && ['facility_name_snapshot','facility_address_snapshot','court_name_snapshot'].every(key => typeof value[key] === 'string' && value[key].trim().length > 0)
  && (terms ? /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value.create_request_id) && termsContact(value.facility_contact)
    : typeof value.create_request_id === 'string' && facilityContact(value.facility_contact));
export const bookingListResponse = envelope => listResponse(envelope)
  && envelope.data.every(value => value?.booking_flow_variant === 'DIRECT_OWNER_CONTACT' ? directCustomerSummary(value) : object(value));
const directOwnerSummaryFields = new Set(['id','status','booking_flow_version','booking_flow_variant','create_request_id','facility_contact',
  'confirmation_expires_at','start_at','end_at','total_amount','deposit_amount','created_at','customer','facility','court']);
const contractOwnerSummaryFields = new Set([...directOwnerSummaryFields, 'booking_contract']);
const directOwnerSummary = value => exactFields(value, 'booking_contract' in value
  ? contractOwnerSummaryFields : directOwnerSummaryFields) && positiveId(value.id)
  && value.booking_flow_version === 3 && value.booking_flow_variant === 'DIRECT_OWNER_CONTACT'
  && (['PENDING_CONFIRMATION','CONFIRMED','COMPLETED','CANCELLED'].includes(value.status)
    || (value.booking_contract === 'TERMS_V2' && value.status === 'REJECTED'))
  && value.confirmation_expires_at === null && instant(value.start_at) && instant(value.end_at) && instant(value.created_at)
  && money(value.total_amount) && typeof value.create_request_id === 'string'
  && (value.booking_contract === 'TERMS_V2'
    ? value.deposit_amount === null && termsContact(value.facility_contact)
    : money(value.deposit_amount) && facilityContact(value.facility_contact))
  && object(value.customer) && object(value.facility) && object(value.court);
export const ownerBookingListResponse = envelope => listResponse(envelope)
  && instant(envelope.meta.server_time)
  && envelope.data.every(item => object(item)
    && (!('booking_contract' in item) || ['LEGACY','TERMS_V2'].includes(item.booking_contract))
    && (item.booking_flow_variant === 'DIRECT_OWNER_CONTACT' ? directOwnerSummary(item)
    : item.booking_contract !== 'TERMS_V2' && object(item.customer) && object(item.facility) && object(item.court)
    && [1,2,3].includes(item.booking_flow_version)
    && (item.booking_flow_version === 1 ? item.transfer_reference === null : item.transfer_reference === `CLDN ${item.id}`)
    && (item.booking_flow_version === 2 ? instant(item.confirmation_expires_at) : item.confirmation_expires_at === null)));
const adminVariants = new Set(['DIRECT_OWNER_CONTACT','VIETQR_RECONCILIATION']);
const adminBookingFields = new Set(['id','status','booking_flow_version','booking_flow_variant','start_at','end_at','total_amount','deposit_amount',
  'remaining_amount','facility_name_snapshot','facility_address_snapshot','court_name_snapshot','customer','facility','court']);
const adminDirectBookingFields = new Set([...adminBookingFields,'create_request_id','facility_contact']);
const adminFields = value => value?.booking_flow_variant==='DIRECT_OWNER_CONTACT' ? adminDirectBookingFields : adminBookingFields;
const adminParty = (value, fields) => exactFields(value,fields) && positiveId(value.id);
const adminBooking = value => exactFields(value,adminFields(value))
  && positiveId(value.id) && bookingStatuses.has(value.status) && [1,2,3].includes(value.booking_flow_version)
  && (value.booking_flow_version < 3 ? value.booking_flow_variant === null : adminVariants.has(value.booking_flow_variant))
  && (value.booking_flow_variant !== 'DIRECT_OWNER_CONTACT' || (value.booking_flow_version === 3
    && typeof value.create_request_id === 'string' && facilityContact(value.facility_contact)))
  && instant(value.start_at) && instant(value.end_at) && Date.parse(value.end_at)>Date.parse(value.start_at)
  && ['total_amount','deposit_amount','remaining_amount'].every(key=>money(value[key]))
  && ['facility_name_snapshot','facility_address_snapshot','court_name_snapshot'].every(key=>typeof value[key]==='string'&&value[key].trim())
  && adminParty(value.customer,new Set(['id','full_name'])) && typeof value.customer.full_name==='string'&&value.customer.full_name.trim()
  && adminParty(value.facility,new Set(['id'])) && adminParty(value.court,new Set(['id']));
const adminListMeta = (meta,expected={}) => object(meta)
  && Object.keys(meta).every(key=>['server_time','page','page_size','total','status','booking_flow_variant','overdue'].includes(key))
  && exactFields(meta,new Set(['server_time','page','page_size','total',
    ...(expected.status?['status']:[]),...(expected.booking_flow_variant?['booking_flow_variant']:[]),
    ...(typeof expected.overdue==='boolean'?['overdue']:[])]))
  && instant(meta.server_time) && pagination(meta)
  && (expected.page===undefined||meta.page===expected.page) && (expected.page_size===undefined||meta.page_size===expected.page_size)
  && (!expected.status||meta.status===expected.status)
  && (!expected.booking_flow_variant||meta.booking_flow_variant===expected.booking_flow_variant)
  && (typeof expected.overdue!=='boolean'||meta.overdue===expected.overdue);
export const adminBookingListResponse = (expected={}) => envelope => exactFields(envelope,new Set(['data','meta']))
  && Array.isArray(envelope.data) && envelope.data.every(adminBooking) && adminListMeta(envelope.meta,expected);
const adminAuditActions = new Set(['CUSTOMER_TRANSFER_CLAIMED','OWNER_PAYMENT_CONFIRMED','OWNER_PAYMENT_NOT_RECEIVED','CUSTOMER_RECHECK_REQUESTED',
  'OWNER_PAYMENT_ISSUE_CLOSED','CUSTOMER_DIRECT_BOOKING_CREATED','CUSTOMER_DIRECT_BOOKING_CANCELLED',
  'CUSTOMER_DIRECT_BOOKING_CANCELLED_TRANSFER_CLAIMED','OWNER_DIRECT_DEPOSIT_CONFIRMED','OWNER_DIRECT_BOOKING_CANCELLED',
  'ADMIN_DIRECT_BOOKING_CANCELLED','ADMIN_DIRECT_RESOLUTION_RECORDED']);
const adminOutcomes = new Set(['NO_DEPOSIT_CONFIRMED','OFF_PLATFORM_REFUND_REQUIRED','OFF_PLATFORM_REFUND_RESOLVED','UNRESOLVED']);
const adminAudit = value => exactFields(value,new Set(['id','actor_user_id','action','actor','previous_status','next_status','reason','resolution_outcome','created_at']))
  && positiveId(value.id)&&positiveId(value.actor_user_id)&&adminAuditActions.has(value.action)
  && adminParty(value.actor,new Set(['id','full_name']))&&typeof value.actor.full_name==='string'&&value.actor.full_name.trim()
  && bookingStatuses.has(value.previous_status)&&bookingStatuses.has(value.next_status)
  && (value.reason===null||typeof value.reason==='string')&&instant(value.created_at)
  && (value.action==='ADMIN_DIRECT_RESOLUTION_RECORDED'?adminOutcomes.has(value.resolution_outcome):value.resolution_outcome===null);
export const adminBookingDetailResponse = expectedId => envelope => exactFields(envelope,new Set(['data','meta']))
  && exactFields(envelope.meta,new Set(['server_time']))&&instant(envelope.meta.server_time)
  && exactFields(envelope.data,new Set([...adminFields(envelope.data),'reconciliation_history']))
  && String(envelope.data.id)===String(expectedId)
  && adminBooking(Object.fromEntries(Object.entries(envelope.data).filter(([key])=>key!=='reconciliation_history')))
  && Array.isArray(envelope.data.reconciliation_history)&&envelope.data.reconciliation_history.every(adminAudit);
export const adminBookingCancelResponse = expectedId => envelope => exactFields(envelope,new Set(['data','meta']))
  && exactFields(envelope.meta,new Set(['server_time']))&&instant(envelope.meta.server_time)
  && exactFields(envelope.data,new Set(['booking']))
  && exactFields(envelope.data.booking,new Set(['id','status','cancelled_at','cancelled_by','cancellation_reason']))
  && String(envelope.data.booking.id)===String(expectedId)&&envelope.data.booking.status==='CANCELLED'
  && instant(envelope.data.booking.cancelled_at)&&envelope.data.booking.cancelled_by==='ADMIN'
  && typeof envelope.data.booking.cancellation_reason==='string'&&envelope.data.booking.cancellation_reason.trim().length>0;
export const adminBookingResolutionResponse = (expectedId,expectedOutcome) => envelope => exactFields(envelope,new Set(['data','meta']))
  && exactFields(envelope.meta,new Set(['server_time']))&&instant(envelope.meta.server_time)
  && exactFields(envelope.data,new Set(['booking','resolution']))
  && exactFields(envelope.data.booking,new Set(['id','status']))&&String(envelope.data.booking.id)===String(expectedId)
  && bookingStatuses.has(envelope.data.booking.status)
  && exactFields(envelope.data.resolution,new Set(['id','resolution_outcome','reason','created_at']))
  && positiveId(envelope.data.resolution.id)&&envelope.data.resolution.resolution_outcome===expectedOutcome
  && adminOutcomes.has(envelope.data.resolution.resolution_outcome)
  && typeof envelope.data.resolution.reason==='string'&&envelope.data.resolution.reason.trim().length>0
  && instant(envelope.data.resolution.created_at);
const facilityStatuses = new Set(['DRAFT','PENDING','ACTIVE','REJECTED','SUSPENDED']);
const facilityFields = new Set(['id','owner_id','name','address','district','latitude','longitude','phone','zalo_contact','description','opening_time','closing_time','status','submitted_at','reviewed_by','reviewed_at','rejection_reason','suspended_at','suspension_reason','created_at','updated_at']);
const adminFacilityOwnerFields = new Set(['id','full_name','email','phone','status']);
const envelopeFields = new Set(['data','meta']);
const listMetaFields = new Set(['server_time','page','page_size','total']);
const detailMetaFields = new Set(['server_time']);
const time = value => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
const nullableString = value => value === null || typeof value === 'string';
const positiveId = value => /^[1-9]\d*$/.test(String(value));
const facilityStateMetadata = item => {
  const reviewed = item.reviewed_by !== null && item.reviewed_at !== null;
  if (item.status === 'DRAFT') return item.submitted_at === null && !reviewed && item.rejection_reason === null && item.suspended_at === null && item.suspension_reason === null;
  if (item.status === 'PENDING') return item.submitted_at !== null && !reviewed && item.rejection_reason === null && item.suspended_at === null && item.suspension_reason === null;
  if (item.status === 'REJECTED') return item.submitted_at !== null && reviewed && typeof item.rejection_reason === 'string' && item.rejection_reason.trim().length > 0 && item.suspended_at === null && item.suspension_reason === null;
  if (item.status === 'SUSPENDED') return item.submitted_at !== null && reviewed && item.rejection_reason === null && item.suspended_at !== null && typeof item.suspension_reason === 'string' && item.suspension_reason.trim().length > 0;
  return item.submitted_at !== null && reviewed && item.rejection_reason === null && item.suspended_at === null && item.suspension_reason === null;
};
const adminFacilityCore = item => exactFields(item, facilityFields)
  && positiveId(item.id) && positiveId(item.owner_id)
  && ['name','address','district','phone'].every(key => typeof item[key] === 'string' && item[key].trim().length > 0)
  && nullableString(item.zalo_contact)
  && nullableString(item.description) && nullableString(item.latitude) && nullableString(item.longitude)
  && time(item.opening_time) && time(item.closing_time) && facilityStatuses.has(item.status)
  && nullableInstant(item.submitted_at) && (item.reviewed_by === null || positiveId(item.reviewed_by)) && nullableInstant(item.reviewed_at)
  && nullableString(item.rejection_reason) && nullableInstant(item.suspended_at) && nullableString(item.suspension_reason)
  && instant(item.created_at) && instant(item.updated_at) && facilityStateMetadata(item);
const ownerFacilityFields = new Set([...facilityFields,'court_count']);
const ownerFacilityCore = item => exactFields(item, ownerFacilityFields)
  && adminFacilityCore(Object.fromEntries(Object.entries(item).filter(([key]) => key !== 'court_count')))
  && Number.isSafeInteger(item.court_count) && item.court_count >= 0;
const adminFacilityOwner = owner => exactFields(owner, adminFacilityOwnerFields)
  && positiveId(owner.id) && typeof owner.full_name === 'string' && owner.full_name.trim().length > 0
  && typeof owner.email === 'string' && owner.email.trim().length > 0
  && (owner.phone === null || typeof owner.phone === 'string') && ['ACTIVE','LOCKED'].includes(owner.status);
export const adminFacilityListResponse = envelope => exactFields(envelope, envelopeFields) && Array.isArray(envelope.data)
  && envelope.data.every(adminFacilityCore) && exactFields(envelope.meta, listMetaFields)
  && pagination(envelope.meta) && instant(envelope.meta.server_time);
export const ownerFacilityListResponse = envelope => exactFields(envelope, envelopeFields) && Array.isArray(envelope.data)
  && envelope.data.every(ownerFacilityCore) && exactFields(envelope.meta, listMetaFields)
  && pagination(envelope.meta) && instant(envelope.meta.server_time);
export const adminFacilityDetailResponse = expectedId => envelope => exactFields(envelope, envelopeFields) && object(envelope.data)
  && exactFields(envelope.data, new Set([...facilityFields,'owner']))
  && adminFacilityCore(Object.fromEntries(Object.entries(envelope.data).filter(([key]) => key !== 'owner')))
  && adminFacilityOwner(envelope.data.owner) && envelope.data.owner.id === envelope.data.owner_id
  && (!expectedId || envelope.data.id === String(expectedId))
  && exactFields(envelope.meta, detailMetaFields) && instant(envelope.meta.server_time);
export const adminFacilityMutationResponse = expectedStatus => envelope => exactFields(envelope, envelopeFields)
  && adminFacilityCore(envelope.data) && envelope.data.status === expectedStatus
  && exactFields(envelope.meta, detailMetaFields) && instant(envelope.meta.server_time);
export const facilityDetailResponse = envelope => detailResponse(envelope)
  && object(envelope.meta) && typeof envelope.meta.server_time === 'string'
  && publicDemoMetadata(envelope.data)
  && (!('terms_available' in envelope.data) && !('booking_terms' in envelope.data) || quoteTerms(envelope.data))
  && ['gallery', 'amenities', 'courts', 'price_rules'].every(key => Array.isArray(envelope.data[key]))
  && envelope.data.gallery.every(image => exactFields(image,new Set(['sort_order','role','is_illustrative','disclosure','asset_external_key','source_url','author_credit','permission_status','attribution_text','watermark_text','url']))
    && url(image.url) && Number.isInteger(image.sort_order) && image.sort_order >= 0
    && (image.role === null || ['COVER','GALLERY'].includes(image.role)) && typeof image.is_illustrative === 'boolean'
    && ['disclosure','asset_external_key','source_url','author_credit','permission_status','attribution_text','watermark_text'].every(key => image[key] === null || typeof image[key] === 'string'));
export const availabilityResponse = envelope => detailResponse(envelope)
  && object(envelope.meta) && typeof envelope.meta.server_time === 'string'
  && Array.isArray(envelope.data.slots);
const historicalBookingDetail = envelope => detailResponse(envelope)
  && object(envelope.meta) && instant(envelope.meta.server_time)
  && /^\d+$/.test(String(envelope.data.id ?? '')) && bookingStatuses.has(envelope.data.status)
  && [1,2,3].includes(envelope.data.booking_flow_version)
  && instant(envelope.data.expires_at)
  && (envelope.data.booking_flow_version === 2 ? instant(envelope.data.confirmation_expires_at) : envelope.data.confirmation_expires_at === null)
  && (envelope.data.booking_flow_version === 1
    ? (!Object.hasOwn(envelope.data, 'transfer_reference') || envelope.data.transfer_reference === null)
    : envelope.data.transfer_reference === `CLDN ${envelope.data.id}`)
  && (envelope.data.confirmed_by_user_id === null || positiveId(envelope.data.confirmed_by_user_id))
  && (!Object.hasOwn(envelope.data, 'completed_at') || nullableInstant(envelope.data.completed_at))
  && ['total_amount','deposit_amount','remaining_amount'].every(key => money(envelope.data[key]))
  && ['bank_name_snapshot','account_number_snapshot','account_holder_snapshot'].every(key => typeof envelope.data[key] === 'string' && envelope.data[key].length > 0)
  && (envelope.data.qr_image_url === null || qrUrl(envelope.data.qr_image_url))
  && (envelope.data.qr_image_expires_at === null || instant(envelope.data.qr_image_expires_at))
  && (envelope.data.cancellation_cutoff_hours_snapshot === null || (Number.isInteger(envelope.data.cancellation_cutoff_hours_snapshot) && envelope.data.cancellation_cutoff_hours_snapshot >= 0 && envelope.data.cancellation_cutoff_hours_snapshot <= 168))
  && Array.isArray(envelope.data.slots)
  && Object.hasOwn(envelope.data,'refund') && (envelope.data.refund === null || (refundSummary(envelope.data.refund) && envelope.data.refund.booking_id === String(envelope.data.id)));
const directAuditActions = new Set(['CUSTOMER_DIRECT_BOOKING_CREATED','CUSTOMER_DIRECT_BOOKING_CANCELLED',
  'CUSTOMER_DIRECT_BOOKING_CANCELLED_TRANSFER_CLAIMED','OWNER_DIRECT_DEPOSIT_CONFIRMED','OWNER_DIRECT_BOOKING_CANCELLED',
  'ADMIN_DIRECT_BOOKING_CANCELLED','ADMIN_DIRECT_RESOLUTION_RECORDED']);
const directAudit = value => exactFields(value, new Set(['id','action','previous_status','next_status','reason','created_at','actor']))
  && positiveId(value.id) && directAuditActions.has(value.action)
  && bookingStatuses.has(value.previous_status) && bookingStatuses.has(value.next_status)
  && (value.reason === null || typeof value.reason === 'string') && instant(value.created_at)
  && exactFields(value.actor, new Set(['id','full_name'])) && positiveId(value.actor.id)
  && typeof value.actor.full_name === 'string' && value.actor.full_name.trim().length > 0;
const directBookingDetailFields = new Set(['id','court_id','status','booking_flow_version','booking_flow_variant','start_at','end_at','expires_at',
  'confirmation_expires_at','created_at','total_amount','deposit_amount','remaining_amount','facility_name_snapshot','facility_address_snapshot',
  'court_name_snapshot','create_request_id','facility_contact','cancellation_cutoff_hours_snapshot','confirmed_at','confirmed_by_user_id','completed_at',
  'cancelled_at','cancelled_by','cancellation_reason','refund','slots','reconciliation_history']);
const validTermsContent = value => typeof value.text === 'string' && value.text.trim().length > 0
  && typeof value.revision === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.revision);
const termsSnapshot = value => exactFields(value, new Set(['text','revision','accepted_at']))
  && validTermsContent(value) && instant(value.accepted_at);
const termsAmounts = value => money(value.total_amount) && value.deposit_amount === null && value.remaining_amount === null;
export const termsBookingActionResponse = (id,action,owner) => envelope => {
  const row=envelope?.data;
  if(!exactFields(envelope,new Set(['data','meta'])) || !exactFields(envelope.meta,new Set(['server_time']))
    || !instant(envelope.meta.server_time) || !exactFields(row,new Set(['id','status','booking_contract','confirmed_at','rejected_at','rejection_reason','cancelled_at','cancelled_by','cancellation_reason']))
    || !positiveId(row.id) || String(row.id)!==String(id) || row.booking_contract!=='TERMS_V2')return false;
  const reason=value=>typeof value==='string'&&value.trim().length>0&&[...value].length<=500;
  return (action==='confirm'?row.status==='CONFIRMED'&&instant(row.confirmed_at):row.confirmed_at===null)
    && (action==='reject'?row.status==='REJECTED'&&instant(row.rejected_at)&&reason(row.rejection_reason):row.rejected_at===null&&row.rejection_reason===null)
    && (action==='cancel'?row.status==='CANCELLED'&&instant(row.cancelled_at)&&row.cancelled_by===(owner?'OWNER':'CUSTOMER')&&reason(row.cancellation_reason)
      :row.cancelled_at===null&&row.cancelled_by===null&&row.cancellation_reason===null);
};
const termsContact = value => exactFields(value, new Set(['phone','zalo']))
  && typeof value.phone === 'string' && /^\+?[0-9]{8,15}$/.test(value.phone)
  && (value.zalo === null || (typeof value.zalo === 'string' && /^\+?[0-9]{8,15}$/.test(value.zalo)));
const directBookingDetail = (envelope, terms = envelope?.data?.booking_contract === 'TERMS_V2') => exactFields(envelope, new Set(['data','meta']))
  && exactFields(envelope.meta, new Set(['server_time'])) && instant(envelope.meta.server_time)
  && exactFields(envelope.data, terms ? new Set([...directBookingDetailFields,'booking_contract','accepted_terms','rejected_at','rejection_reason']) : directBookingDetailFields)
  && positiveId(envelope.data.id) && positiveId(envelope.data.court_id)
  && envelope.data.booking_flow_version === 3 && envelope.data.booking_flow_variant === 'DIRECT_OWNER_CONTACT'
  && (['PENDING_CONFIRMATION','CONFIRMED','COMPLETED','CANCELLED'].includes(envelope.data.status) || (terms&&envelope.data.status==='REJECTED'))
  && (!terms || (envelope.data.status==='REJECTED'
    ? instant(envelope.data.rejected_at)&&typeof envelope.data.rejection_reason==='string'&&envelope.data.rejection_reason.trim().length>0
    : envelope.data.rejected_at===null&&envelope.data.rejection_reason===null))
  && instant(envelope.data.start_at) && instant(envelope.data.end_at) && instant(envelope.data.created_at)
  && envelope.data.expires_at === null && envelope.data.confirmation_expires_at === null
  && (terms ? termsAmounts(envelope.data) && termsSnapshot(envelope.data.accepted_terms) && envelope.data.refund === null
    : ['total_amount','deposit_amount','remaining_amount'].every(key => money(envelope.data[key])))
  && typeof envelope.data.facility_name_snapshot === 'string' && typeof envelope.data.facility_address_snapshot === 'string'
  && typeof envelope.data.court_name_snapshot === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(envelope.data.create_request_id)
  && (terms ? termsContact(envelope.data.facility_contact) : facilityContact(envelope.data.facility_contact))
  && (envelope.data.cancellation_cutoff_hours_snapshot === null || (Number.isInteger(envelope.data.cancellation_cutoff_hours_snapshot) && envelope.data.cancellation_cutoff_hours_snapshot >= 0 && envelope.data.cancellation_cutoff_hours_snapshot <= 168))
  && ['confirmed_at','completed_at','cancelled_at'].every(key => nullableInstant(envelope.data[key]))
  && (envelope.data.confirmed_by_user_id === null || positiveId(envelope.data.confirmed_by_user_id))
  && (envelope.data.cancelled_by === null || ['CUSTOMER','OWNER','ADMIN'].includes(envelope.data.cancelled_by))
  && (envelope.data.cancellation_reason === null || typeof envelope.data.cancellation_reason === 'string')
  && Array.isArray(envelope.data.slots) && Object.hasOwn(envelope.data,'refund')
  && (envelope.data.refund === null || (refundSummary(envelope.data.refund) && envelope.data.refund.booking_id === String(envelope.data.id)))
  && Array.isArray(envelope.data.reconciliation_history) && envelope.data.reconciliation_history.every(directAudit);
export const bookingDetailResponse = envelope => envelope?.data?.booking_flow_variant === 'DIRECT_OWNER_CONTACT'
  ? directBookingDetail(envelope) : historicalBookingDetail(envelope);
const bookingV3MutationFields = new Set([
  'id','court_id','status','booking_flow_version','start_at','end_at','expires_at','confirmation_expires_at','created_at',
  'total_amount','deposit_amount','remaining_amount','facility_name_snapshot','facility_address_snapshot','court_name_snapshot',
  'transfer_claimed_at','payment_issue_reported_at','payment_issue_reason','payment_recheck_requested_at','payment_issue_closed_at','payment_issue_close_reason',
  'cancellation_cutoff_hours_snapshot','confirmed_at','confirmed_by_user_id','completed_at','cancelled_at','cancelled_by','cancellation_reason',
  'bank_name_snapshot','bank_bin_snapshot','account_number_snapshot','account_holder_snapshot','facility_phone_snapshot','transfer_reference',
  'qr_image_url','qr_image_expires_at','refund','slots',
]);
const customerV3Reconciliation = value => /^\d{6}$/.test(value.bank_bin_snapshot)
  && (value.facility_phone_snapshot === null || typeof value.facility_phone_snapshot === 'string')
  && ['transfer_claimed_at','payment_issue_reported_at','payment_recheck_requested_at','payment_issue_closed_at'].every(key => nullableInstant(value[key]))
  && ['payment_issue_reason','payment_issue_close_reason'].every(key => value[key] === null || typeof value[key] === 'string');
export const bookingV3MutationResponse = (expectedId, expectedStatus) => envelope => bookingDetailResponse(envelope)
  && exactFields(envelope.data, bookingV3MutationFields)
  && String(envelope.data.id) === String(expectedId)
  && envelope.data.booking_flow_version === 3
  && envelope.data.status === expectedStatus
  && customerV3Reconciliation(envelope.data)
  && (expectedStatus !== 'PENDING_CONFIRMATION' || instant(envelope.data.transfer_claimed_at))
  && (expectedStatus !== 'PAYMENT_ISSUE' || (instant(envelope.data.transfer_claimed_at)
    && instant(envelope.data.payment_issue_reported_at)
    && typeof envelope.data.payment_issue_reason === 'string' && envelope.data.payment_issue_reason.trim().length > 0
    && instant(envelope.data.payment_recheck_requested_at)));
const cancellationBookingFields = new Set(['id','status','cancelled_by','cancellation_reason','cancelled_at']);
const directCustomerCancellationBookingFields = new Set([...cancellationBookingFields,'deposit_transfer_status']);
const cancellationRefundFields = new Set(['id','booking_id','amount','status','requested_at']);
export const bookingCancellationResponse = (expectedId,expectedAmount) => envelope => object(envelope) && object(envelope.meta) && instant(envelope.meta.server_time)
  && exactFields(envelope.data, new Set(['booking','refund'])) && exactFields(envelope.data.booking, cancellationBookingFields)
  && /^\d+$/.test(envelope.data.booking.id) && envelope.data.booking.id === String(expectedId) && envelope.data.booking.status === 'CANCELLED'
  && envelope.data.booking.cancelled_by === 'CUSTOMER' && (envelope.data.booking.cancellation_reason === null || typeof envelope.data.booking.cancellation_reason === 'string')
  && instant(envelope.data.booking.cancelled_at)
  && (envelope.data.refund === null || (exactFields(envelope.data.refund, cancellationRefundFields)
    && /^\d+$/.test(envelope.data.refund.id) && envelope.data.refund.booking_id === envelope.data.booking.id
    && money(envelope.data.refund.amount) && envelope.data.refund.amount === String(expectedAmount)
    && envelope.data.refund.status === 'PENDING' && instant(envelope.data.refund.requested_at)));
export const customerDirectPendingCancellationResponse = (expectedId,expectedTransferStatus) => envelope => object(envelope) && object(envelope.meta) && instant(envelope.meta.server_time)
  && exactFields(envelope.data, new Set(['booking','refund'])) && envelope.data.refund === null
  && exactFields(envelope.data.booking, directCustomerCancellationBookingFields)
  && /^\d+$/.test(envelope.data.booking.id) && envelope.data.booking.id === String(expectedId)
  && envelope.data.booking.status === 'CANCELLED' && envelope.data.booking.cancelled_by === 'CUSTOMER'
  && typeof envelope.data.booking.cancellation_reason === 'string'
  && envelope.data.booking.cancellation_reason.trim().length > 0
  && [...envelope.data.booking.cancellation_reason].length <= 500
  && instant(envelope.data.booking.cancelled_at)
  && ['NOT_TRANSFERRED','TRANSFERRED_UNCONFIRMED'].includes(envelope.data.booking.deposit_transfer_status)
  && envelope.data.booking.deposit_transfer_status === expectedTransferStatus;
export const ownerBookingCancellationResponse = (expectedId,expectedAmount) => envelope => object(envelope) && object(envelope.meta) && instant(envelope.meta.server_time)
  && exactFields(envelope.data, new Set(['booking','refund'])) && exactFields(envelope.data.booking, cancellationBookingFields)
  && /^\d+$/.test(envelope.data.booking.id) && envelope.data.booking.id === String(expectedId) && envelope.data.booking.status === 'CANCELLED'
  && envelope.data.booking.cancelled_by === 'OWNER'
  && typeof envelope.data.booking.cancellation_reason === 'string'
  && envelope.data.booking.cancellation_reason.trim().length > 0
  && [...envelope.data.booking.cancellation_reason].length <= 500
  && instant(envelope.data.booking.cancelled_at)
  && exactFields(envelope.data.refund, cancellationRefundFields)
  && /^\d+$/.test(envelope.data.refund.id) && envelope.data.refund.booking_id === envelope.data.booking.id
  && money(envelope.data.refund.amount) && envelope.data.refund.amount === expectedAmount
  && envelope.data.refund.status === 'PENDING' && instant(envelope.data.refund.requested_at);
export const ownerDirectPendingCancellationResponse = expectedId => envelope => object(envelope) && object(envelope.meta) && instant(envelope.meta.server_time)
  && exactFields(envelope.data, new Set(['booking','refund'])) && envelope.data.refund === null
  && exactFields(envelope.data.booking, cancellationBookingFields)
  && /^\d+$/.test(envelope.data.booking.id) && envelope.data.booking.id === String(expectedId)
  && envelope.data.booking.status === 'CANCELLED' && envelope.data.booking.cancelled_by === 'OWNER'
  && typeof envelope.data.booking.cancellation_reason === 'string'
  && envelope.data.booking.cancellation_reason.trim().length > 0
  && [...envelope.data.booking.cancellation_reason].length <= 500
  && instant(envelope.data.booking.cancelled_at);
const notificationFields=new Set(['id','event_type','title','message','read_at','created_at','link']);
export const notificationListResponse=envelope=>listResponse(envelope)&&instant(envelope.meta.server_time)&&envelope.data.every(value=>exactFields(value,notificationFields)
  && positiveId(value.id)&&typeof value.event_type==='string'&&typeof value.title==='string'&&typeof value.message==='string'
  && nullableInstant(value.read_at)&&instant(value.created_at)&&(value.link===null||typeof value.link==='string' && /^\/(?:(?:owner\/)?(?:bookings|booking-series)|owner\/facilities)\/[1-9]\d*$/.test(value.link)));
export const notificationResponse=envelope=>detailResponse(envelope)&&notificationListResponse({data:[envelope.data],meta:{...envelope.meta,page:1,page_size:1,total:1}});
const ownerRequestStatuses = new Set(['PENDING','APPROVED','REJECTED']);
const ownerRequestFields = new Set(['id','user_id','status','applicant_name_snapshot','applicant_email_snapshot','applicant_phone_snapshot','reviewed_by','reviewed_at','rejection_reason','created_at','updated_at']);
const ownerRequest = value => exactFields(value, ownerRequestFields)
  && /^[1-9]\d*$/.test(String(value.id)) && /^[1-9]\d*$/.test(String(value.user_id))
  && ownerRequestStatuses.has(value.status)
  && typeof value.applicant_name_snapshot === 'string' && value.applicant_name_snapshot.trim().length > 0
  && typeof value.applicant_email_snapshot === 'string' && value.applicant_email_snapshot.trim().length > 0
  && (value.applicant_phone_snapshot === null || typeof value.applicant_phone_snapshot === 'string')
  && (value.reviewed_by === null || /^[1-9]\d*$/.test(String(value.reviewed_by)))
  && (value.reviewed_at === null || instant(value.reviewed_at))
  && (value.rejection_reason === null || typeof value.rejection_reason === 'string')
  && instant(value.created_at) && instant(value.updated_at)
  && (value.status === 'PENDING'
    ? value.reviewed_by === null && value.reviewed_at === null && value.rejection_reason === null
    : value.reviewed_by !== null && value.reviewed_at !== null)
  && (value.status === 'REJECTED' ? value.rejection_reason?.trim().length > 0 : value.rejection_reason === null);
export const ownerRequestDetailResponse = envelope => object(envelope) && ownerRequest(envelope.data);
export const ownerRequestListResponse = envelope => object(envelope) && Array.isArray(envelope.data)
  && envelope.data.every(ownerRequest) && pagination(envelope.meta) && instant(envelope.meta.server_time);
export const ownerRequestApproveResponse = envelope => object(envelope) && exactFields(envelope.data, new Set(['request','user']))
  && ownerRequest(envelope.data.request) && object(envelope.data.user)
  && /^[1-9]\d*$/.test(String(envelope.data.user.id)) && envelope.data.user.role === 'CUSTOMER'
  && Array.isArray(envelope.data.user.capabilities)
  && envelope.data.user.capabilities.length === 2
  && envelope.data.user.capabilities.includes('CUSTOMER') && envelope.data.user.capabilities.includes('OWNER');
export const ownerRequestRejectResponse = envelope => object(envelope) && exactFields(envelope.data, new Set(['request']))
  && ownerRequest(envelope.data.request) && envelope.data.request.status === 'REJECTED';
const cancellationPolicyFields = new Set(['id','facility_id','cutoff_hours','created_at','updated_at']);
export const ownerCancellationPolicyResponse = envelope => object(envelope)
  && object(envelope.meta) && instant(envelope.meta.server_time)
  && Object.hasOwn(envelope, 'data')
  && (envelope.data === null || (exactFields(envelope.data, cancellationPolicyFields)
    && /^[1-9]\d*$/.test(envelope.data.id) && /^[1-9]\d*$/.test(envelope.data.facility_id)
    && Number.isInteger(envelope.data.cutoff_hours)
    && envelope.data.cutoff_hours >= 0 && envelope.data.cutoff_hours <= 168
    && instant(envelope.data.created_at) && instant(envelope.data.updated_at)));
const facilityImageFields = new Set(['id','facility_id','url','sort_order','created_at','updated_at']);
const facilityImage = item => exactFields(item, facilityImageFields)
  && /^\d+$/.test(String(item.id)) && /^\d+$/.test(String(item.facility_id))
  && url(item.url) && Number.isInteger(item.sort_order) && item.sort_order >= 0
  && instant(item.created_at) && instant(item.updated_at);
export const ownerFacilityImageResponse = envelope => object(envelope) && facilityImage(envelope.data);
export const ownerFacilityImagesResponse = envelope => object(envelope) && Array.isArray(envelope.data)
  && envelope.data.every(facilityImage)
  && envelope.data.every((item, index) => item.sort_order === index);
const amenityFields = new Set(['id','name','is_active','created_at','updated_at']);
const amenity = item => exactFields(item, amenityFields)
  && /^\d+$/.test(String(item.id)) && typeof item.name === 'string' && item.name.trim().length > 0
  && typeof item.is_active === 'boolean' && instant(item.created_at) && instant(item.updated_at);
export const ownerAmenityArrayResponse = envelope => object(envelope) && Array.isArray(envelope.data)
  && envelope.data.every(amenity);
export const adminAmenityListResponse = envelope => object(envelope) && Array.isArray(envelope.data)
  && envelope.data.every(amenity) && pagination(envelope.meta) && instant(envelope.meta.server_time);
export const adminAmenityResponse = envelope => object(envelope) && amenity(envelope.data)
  && object(envelope.meta) && instant(envelope.meta.server_time);
export const bookingCreateResponse = envelope => bookingDetailResponse(envelope)
  && (envelope.data.booking_flow_variant === 'DIRECT_OWNER_CONTACT'
    ? envelope.data.status === 'PENDING_CONFIRMATION'
    : envelope.data.booking_flow_version !== 3
    || bookingV3MutationResponse(envelope.data.id, 'PENDING_PAYMENT')(envelope));
const ownerBookingDetailFields = new Set(['id','status','booking_flow_version','transfer_reference','start_at','end_at','total_amount','deposit_amount','created_at','customer','facility','court','payment_proof','refund','remaining_amount','confirmation_expires_at','confirmed_at','confirmed_by_user_id','completed_at','rejected_at','rejection_reason','cancelled_at','cancelled_by','cancellation_reason','slots']);
const ownerBookingV3DetailFields = new Set([...ownerBookingDetailFields,'transfer_claimed_at','payment_issue_reported_at','payment_issue_reason','payment_recheck_requested_at','payment_issue_closed_at','payment_issue_close_reason','reconciliation_history']);
const ownerDirectDetailFields = new Set([...ownerBookingDetailFields].filter(key => !['transfer_reference','payment_proof'].includes(key))
  .concat(['booking_flow_variant','create_request_id','facility_contact','reconciliation_history']));
const ownerBookingParty = (value, withPhone = false) => exactFields(value, new Set(withPhone ? ['id','full_name','phone'] : ['id','name']))
  && /^[1-9]\d*$/.test(String(value.id))
  && typeof (withPhone ? value.full_name : value.name) === 'string'
  && (withPhone ? value.full_name : value.name).trim().length > 0
  && (!withPhone || value.phone === null || typeof value.phone === 'string');
const ownerPaymentProofSummary = value => value === null || (exactFields(value, new Set(['id','status','submitted_at','reviewed_at','rejection_reason']))
  && /^[1-9]\d*$/.test(String(value.id)) && ['SUBMITTED','APPROVED','REJECTED'].includes(value.status)
  && instant(value.submitted_at) && nullableInstant(value.reviewed_at)
  && (value.rejection_reason === null || typeof value.rejection_reason === 'string')
  && (value.status === 'SUBMITTED' ? value.reviewed_at === null && value.rejection_reason === null
    : value.status === 'APPROVED' ? value.reviewed_at !== null && value.rejection_reason === null
      : value.reviewed_at !== null && typeof value.rejection_reason === 'string' && value.rejection_reason.trim().length > 0));
const ownerSlot = value => exactFields(value, new Set(['start_at','end_at','hourly_rate_snapshot','slot_amount']))
  && instant(value.start_at) && instant(value.end_at) && Date.parse(value.end_at) > Date.parse(value.start_at)
  && money(value.hourly_rate_snapshot) && money(value.slot_amount);
const reconciliationEvent = value => exactFields(value, new Set(['id','action','previous_status','next_status','reason','created_at']))
  && positiveId(value.id) && typeof value.action === 'string' && value.action.length > 0
  && bookingStatuses.has(value.previous_status) && bookingStatuses.has(value.next_status)
  && (value.reason === null || typeof value.reason === 'string') && instant(value.created_at);
const directReconciliationEvent = value => directAudit(value);
const v3Reconciliation = value => ['transfer_claimed_at','payment_issue_reported_at','payment_recheck_requested_at','payment_issue_closed_at'].every(key => nullableInstant(value[key]))
  && ['payment_issue_reason','payment_issue_close_reason'].every(key => value[key] === null || typeof value[key] === 'string')
  && Array.isArray(value.reconciliation_history) && value.reconciliation_history.every(reconciliationEvent);
export const ownerBookingDetailResponse = envelope => object(envelope) && object(envelope.meta) && instant(envelope.meta.server_time)
  && object(envelope.data)
  && exactFields(envelope.data, envelope.data.booking_flow_variant === 'DIRECT_OWNER_CONTACT'
    ? (envelope.data.booking_contract==='TERMS_V2'?new Set([...ownerDirectDetailFields,'booking_contract','accepted_terms']):ownerDirectDetailFields)
    : envelope.data.booking_flow_version === 3 ? ownerBookingV3DetailFields : ownerBookingDetailFields)
  && /^[1-9]\d*$/.test(String(envelope.data.id)) && bookingStatuses.has(envelope.data.status)
  && [1,2,3].includes(envelope.data.booking_flow_version)
  && (envelope.data.booking_flow_version === 2 ? instant(envelope.data.confirmation_expires_at) : envelope.data.confirmation_expires_at === null)
  && (envelope.data.booking_flow_variant === 'DIRECT_OWNER_CONTACT'
    ? (envelope.data.booking_contract==='TERMS_V2'?termsContact(envelope.data.facility_contact):facilityContact(envelope.data.facility_contact)) && typeof envelope.data.create_request_id === 'string'
    : envelope.data.booking_flow_version === 1
    ? envelope.data.transfer_reference === null
    : envelope.data.transfer_reference === `CLDN ${envelope.data.id}`)
  && (envelope.data.confirmed_by_user_id === null || positiveId(envelope.data.confirmed_by_user_id))
  && instant(envelope.data.start_at) && instant(envelope.data.end_at) && instant(envelope.data.created_at)
  && (envelope.data.booking_contract==='TERMS_V2'
    ? termsAmounts(envelope.data)&&termsSnapshot(envelope.data.accepted_terms)&&envelope.data.refund===null
    : ['total_amount','deposit_amount','remaining_amount'].every(key => money(envelope.data[key])))
  && ownerBookingParty(envelope.data.customer, true) && ownerBookingParty(envelope.data.facility) && ownerBookingParty(envelope.data.court)
  && (envelope.data.booking_flow_variant === 'DIRECT_OWNER_CONTACT' || ownerPaymentProofSummary(envelope.data.payment_proof))
  && ['confirmed_at','completed_at','rejected_at','cancelled_at'].every(key => nullableInstant(envelope.data[key]))
  && ['rejection_reason','cancellation_reason'].every(key => envelope.data[key] === null || typeof envelope.data[key] === 'string')
  && (envelope.data.cancelled_by === null || (envelope.data.booking_flow_variant === 'DIRECT_OWNER_CONTACT'
    ? ['CUSTOMER','OWNER','ADMIN'] : ['CUSTOMER','OWNER']).includes(envelope.data.cancelled_by))
  && Array.isArray(envelope.data.slots) && envelope.data.slots.every(ownerSlot)
  && (envelope.data.booking_flow_variant === 'DIRECT_OWNER_CONTACT'
    ? Array.isArray(envelope.data.reconciliation_history) && envelope.data.reconciliation_history.every(directReconciliationEvent)
    : envelope.data.booking_flow_version !== 3 || v3Reconciliation(envelope.data))
  && (envelope.data.refund === null || (refundSummary(envelope.data.refund) && envelope.data.refund.booking_id === String(envelope.data.id)));
const ownerV2ActionBookingFields = new Set(['id','status','confirmed_at','confirmed_by_user_id','rejected_at','rejection_reason']);
const ownerCompletionBookingFields = new Set(['id','status','completed_at']);
export const ownerBookingCompletionResponse = expectedId => envelope => object(envelope) && object(envelope.meta) && instant(envelope.meta.server_time)
  && exactFields(envelope.data, new Set(['booking'])) && exactFields(envelope.data.booking, ownerCompletionBookingFields)
  && String(envelope.data.booking.id) === String(expectedId) && envelope.data.booking.status === 'COMPLETED'
  && instant(envelope.data.booking.completed_at);
const ownerBookingActionResponse = (expectedId, expectedStatuses) => envelope => object(envelope) && object(envelope.meta) && instant(envelope.meta.server_time)
  && exactFields(envelope.data, new Set(['booking'])) && exactFields(envelope.data.booking, ownerV2ActionBookingFields)
  && String(envelope.data.booking.id) === String(expectedId)
  && expectedStatuses.includes(envelope.data.booking.status)
  && nullableInstant(envelope.data.booking.confirmed_at) && nullableInstant(envelope.data.booking.rejected_at)
  && (envelope.data.booking.confirmed_by_user_id === null || positiveId(envelope.data.booking.confirmed_by_user_id))
  && (envelope.data.booking.rejection_reason === null || typeof envelope.data.booking.rejection_reason === 'string')
  && (envelope.data.booking.status === 'CONFIRMED'
    ? envelope.data.booking.confirmed_at !== null && envelope.data.booking.confirmed_by_user_id !== null && envelope.data.booking.rejected_at === null && envelope.data.booking.rejection_reason === null
    : envelope.data.booking.status === 'REJECTED'
      ? envelope.data.booking.confirmed_at === null && envelope.data.booking.confirmed_by_user_id === null && envelope.data.booking.rejected_at !== null && typeof envelope.data.booking.rejection_reason === 'string' && envelope.data.booking.rejection_reason.trim().length > 0
      : envelope.data.booking.confirmed_at === null && envelope.data.booking.confirmed_by_user_id === null && envelope.data.booking.rejected_at === null && envelope.data.booking.rejection_reason === null);
export const ownerV2BookingActionResponse = expectedId => ownerBookingActionResponse(expectedId, ['CONFIRMED','REJECTED']);
export const ownerBookingV3ActionResponse = (expectedId, expectedStatus) => ['CONFIRMED','PAYMENT_ISSUE','REJECTED'].includes(expectedStatus)
  ? ownerBookingActionResponse(expectedId, [expectedStatus])
  : () => false;
const ownerDirectConfirmBookingFields = new Set(['id','status','confirmed_at','confirmed_by_user_id','cancelled_at','cancelled_by','cancellation_reason']);
export const ownerDirectBookingConfirmResponse = expectedId => envelope => object(envelope) && object(envelope.meta) && instant(envelope.meta.server_time)
  && exactFields(envelope.data, new Set(['booking','refund'])) && envelope.data.refund === null
  && exactFields(envelope.data.booking, ownerDirectConfirmBookingFields)
  && String(envelope.data.booking.id) === String(expectedId) && envelope.data.booking.status === 'CONFIRMED'
  && instant(envelope.data.booking.confirmed_at) && positiveId(envelope.data.booking.confirmed_by_user_id)
  && envelope.data.booking.cancelled_at === null && envelope.data.booking.cancelled_by === null
  && envelope.data.booking.cancellation_reason === null;
const ownerProofDetailFields = new Set(['id','status','submitted_at','reviewed_at','rejection_reason','proof_image_url','proof_image_expires_at','booking','customer','facility','court']);
const ownerProofBookingFields = new Set(['id','status','start_at','end_at','total_amount','deposit_amount','remaining_amount']);
export const ownerPaymentProofDetailResponse = (expectedProofId, expectedBookingId) => envelope => object(envelope) && object(envelope.meta) && instant(envelope.meta.server_time)
  && exactFields(envelope.data, ownerProofDetailFields)
  && ownerPaymentProofSummary(Object.fromEntries(['id','status','submitted_at','reviewed_at','rejection_reason'].map(key => [key,envelope.data[key]])))
  && String(envelope.data.id) === String(expectedProofId)
  && url(envelope.data.proof_image_url) && instant(envelope.data.proof_image_expires_at)
  && Date.parse(envelope.data.proof_image_expires_at) > Date.parse(envelope.meta.server_time)
  && exactFields(envelope.data.booking, ownerProofBookingFields)
  && /^[1-9]\d*$/.test(String(envelope.data.booking.id)) && String(envelope.data.booking.id) === String(expectedBookingId)
  && bookingStatuses.has(envelope.data.booking.status)
  && instant(envelope.data.booking.start_at) && instant(envelope.data.booking.end_at)
  && ['total_amount','deposit_amount','remaining_amount'].every(key => money(envelope.data.booking[key]))
  && ownerBookingParty(envelope.data.customer, true) && ownerBookingParty(envelope.data.facility) && ownerBookingParty(envelope.data.court);
export const refundMutationResponse = envelope => object(envelope) && object(envelope.meta) && instant(envelope.meta.server_time) && refundSummary(envelope.data);
const refundDetailFields = new Set([...refundSummaryFields,'proof_image_url','proof_image_expires_at']);
export const refundDetailResponse = envelope => object(envelope) && object(envelope.meta) && instant(envelope.meta.server_time)
  && exactFields(envelope.data,refundDetailFields) && refundSummary(Object.fromEntries([...refundSummaryFields].map(key=>[key,envelope.data[key]])))
  && (envelope.data.status === 'PENDING'
    ? envelope.data.proof_image_url === null && envelope.data.proof_image_expires_at === null
    : url(envelope.data.proof_image_url) && instant(envelope.data.proof_image_expires_at)
      && Date.parse(envelope.data.proof_image_expires_at) > Date.parse(envelope.meta.server_time));
const customerProofFields = new Set(['id','booking_id','status','submitted_at','proof_image_url','proof_image_expires_at']);
export const customerProofResponse = envelope => detailResponse(envelope)
  && object(envelope.meta) && instant(envelope.meta.server_time)
  && Object.keys(envelope.data).length === customerProofFields.size
  && Object.keys(envelope.data).every(key => customerProofFields.has(key))
  && /^\d+$/.test(String(envelope.data.id ?? '')) && /^\d+$/.test(String(envelope.data.booking_id ?? ''))
  && ['SUBMITTED','APPROVED','REJECTED'].includes(envelope.data.status)
  && instant(envelope.data.submitted_at) && instant(envelope.data.proof_image_expires_at)
  && Date.parse(envelope.data.proof_image_expires_at) > Date.parse(envelope.meta.server_time)
  && url(envelope.data.proof_image_url);
export const authResponse = envelope => detailResponse(envelope)
  && object(envelope.data.user) && Array.isArray(envelope.data.user.capabilities)
  && typeof envelope.data.csrf_token === 'string';

const profileFields = new Set(['id','full_name','email','phone','capabilities','has_local_password']);
const profileCapabilities = new Set(['CUSTOMER','OWNER','ADMIN']);
export const profileResponse = envelope => exactFields(envelope, envelopeFields)
  && exactFields(envelope.meta, detailMetaFields) && instant(envelope.meta.server_time)
  && exactFields(envelope.data, profileFields)
  && /^[1-9]\d*$/.test(String(envelope.data.id))
  && typeof envelope.data.full_name === 'string' && envelope.data.full_name.trim().length > 0
  && [...envelope.data.full_name].length <= 150
  && typeof envelope.data.email === 'string' && envelope.data.email.length > 0
  && (envelope.data.phone === null || (typeof envelope.data.phone === 'string' && [...envelope.data.phone].length <= 30))
  && Array.isArray(envelope.data.capabilities) && envelope.data.capabilities.length > 0
  && new Set(envelope.data.capabilities).size === envelope.data.capabilities.length
  && envelope.data.capabilities.every(value => profileCapabilities.has(value))
  && typeof envelope.data.has_local_password === 'boolean';
export const changePasswordResponse = envelope => exactFields(envelope, envelopeFields)
  && exactFields(envelope.data, new Set(['message']))
  && envelope.data.message === 'Đã đổi mật khẩu. Vui lòng đăng nhập lại.'
  && object(envelope.meta) && instant(envelope.meta.server_time);

const seriesStatuses = new Set(['PENDING_CONFIRMATION','CONFIRMED','REJECTED','EXPIRED','CANCELLED']);
const seriesFields = new Set(['id','status','booking_flow_version','booking_flow_variant','create_request_id','weekday','start_date','end_date','start_time','end_time','occurrence_count','total_amount','deposit_amount','remaining_amount','confirmation_expires_at','transfer_reference','created_at','facility','court','contact','bank','confirmed_at','confirmed_by_user_id','rejected_at','rejection_reason','cancelled_at','cancelled_by','cancellation_reason','deposit_transfer_status','occurrences']);
const seriesCustomerFields = new Set(['full_name','phone']);
const seriesPlaceFields = new Set(['id','name','address']);
const seriesCourtFields = new Set(['id','name']);
const seriesBankFields = new Set(['bank_name','account_number','account_holder','has_qr_image','qr_image_url','qr_image_expires_at']);
const seriesContactFields = new Set(['phone','zalo']);
const seriesOccurrenceFields = new Set(['booking_id','start_at','end_at','total_amount','deposit_amount','remaining_amount','status','can_cancel','cancellation_deadline','cancellation_block_reason','cancelled_at','cancelled_by','cancellation_reason','refund']);
const seriesRefundFields = new Set(['id','booking_id','amount','status','reason','requested_at','proof_submitted_at','confirmed_at','refunded_at']);
const seriesRefund = value => value === null || (exactFields(value,seriesRefundFields) && positiveId(value.id) && positiveId(value.booking_id)
  && money(value.amount) && ['PENDING','PROOF_SUBMITTED','REFUNDED'].includes(value.status) && typeof value.reason === 'string'
  && instant(value.requested_at) && ['proof_submitted_at','confirmed_at','refunded_at'].every(key=>value[key]===null||instant(value[key]))
  && (value.status==='PENDING' ? value.proof_submitted_at===null&&value.confirmed_at===null&&value.refunded_at===null
    : value.status==='PROOF_SUBMITTED' ? value.proof_submitted_at!==null&&value.confirmed_at===null&&value.refunded_at===null
      : value.proof_submitted_at!==null&&value.confirmed_at!==null&&value.refunded_at!==null&&value.confirmed_at===value.refunded_at));
const seriesOccurrence = (value, terms = false) => exactFields(value, seriesOccurrenceFields)
  && positiveId(value.booking_id) && instant(value.start_at) && instant(value.end_at)
  && Date.parse(value.start_at) < Date.parse(value.end_at)
  && (terms ? termsAmounts(value) && value.refund === null : ['total_amount','deposit_amount','remaining_amount'].every(key => money(value[key])))
  && bookingStatuses.has(value.status) && typeof value.can_cancel === 'boolean'
  && (value.cancellation_deadline===null||instant(value.cancellation_deadline))
  && (value.cancellation_block_reason===null||['INVALID_BOOKING_STATE','CANCELLATION_POLICY_NOT_CONFIGURED','CANCELLATION_DEADLINE_PASSED'].includes(value.cancellation_block_reason))
  && (value.cancelled_at===null||instant(value.cancelled_at)) && (value.cancelled_by===null||['CUSTOMER','OWNER'].includes(value.cancelled_by))
  && (value.cancellation_reason===null||typeof value.cancellation_reason==='string') && seriesRefund(value.refund)
  && (!value.can_cancel || (value.status==='CONFIRMED' && value.cancellation_deadline!==null && value.cancellation_block_reason===null && value.refund===null))
  && (value.status==='CANCELLED'
    ? value.can_cancel===false && value.cancelled_at!==null && ['CUSTOMER','OWNER'].includes(value.cancelled_by)
      && (value.refund===null || (String(value.refund.booking_id)===String(value.booking_id) && value.refund.amount===value.deposit_amount))
    : value.cancelled_at===null && value.cancelled_by===null && value.cancellation_reason===null && value.refund===null);
const seriesCore = (value, { customer = false } = {}) => {
  const terms = value?.booking_contract === 'TERMS_V2';
  const expected = new Set([...seriesFields, ...(customer ? ['customer'] : []), ...(terms ? ['booking_contract','accepted_terms'] : [])]);
  if (!exactFields(value, expected) || !positiveId(value.id) || !seriesStatuses.has(value.status)
      || !Number.isInteger(value.weekday) || value.weekday < 1 || value.weekday > 7
      || !/^\d{4}-\d{2}-\d{2}$/.test(value.start_date) || !/^\d{4}-\d{2}-\d{2}$/.test(value.end_date)
      || !/^([01]\d|2[0-3]):(?:00|30)$/.test(value.start_time) || !/^([01]\d|2[0-3]):(?:00|30)$/.test(value.end_time)
      || !Number.isInteger(value.occurrence_count) || value.occurrence_count < 1 || value.occurrence_count > 14
      || !(terms ? termsAmounts(value) && termsSnapshot(value.accepted_terms) : ['total_amount','deposit_amount','remaining_amount'].every(key => money(value[key])))
      || ![2,3].includes(value.booking_flow_version) || !instant(value.created_at)
      || !exactFields(value.facility, seriesPlaceFields) || !positiveId(value.facility.id)
      || typeof value.facility.name !== 'string' || !value.facility.name.trim() || typeof value.facility.address !== 'string' || !value.facility.address.trim()
      || !exactFields(value.court, seriesCourtFields) || !positiveId(value.court.id) || typeof value.court.name !== 'string' || !value.court.name.trim()
      || (value.confirmed_at !== null && !instant(value.confirmed_at))
      || (value.confirmed_by_user_id !== null && !positiveId(value.confirmed_by_user_id))
      || (value.rejected_at !== null && !instant(value.rejected_at))
      || (value.rejection_reason !== null && typeof value.rejection_reason !== 'string')
      || (value.cancelled_at !== null && !instant(value.cancelled_at))
      || (value.cancelled_by !== null && !['CUSTOMER','OWNER'].includes(value.cancelled_by))
      || (value.cancellation_reason !== null && typeof value.cancellation_reason !== 'string')
      || (value.deposit_transfer_status !== null && !['NOT_TRANSFERRED','TRANSFERRED_UNCONFIRMED'].includes(value.deposit_transfer_status))
      || !Array.isArray(value.occurrences) || !value.occurrences.every(item => seriesOccurrence(item, terms))) return false;
  const direct = value.booking_flow_version===3 && value.booking_flow_variant==='DIRECT_OWNER_CONTACT';
  const legacy = value.booking_flow_version===2 && value.booking_flow_variant===null;
  if (terms && !direct) return false;
  if (!(direct || legacy)) return false;
  if (direct) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value.create_request_id||'')
      || value.confirmation_expires_at!==null || value.transfer_reference!==null || value.bank!==null
      || !exactFields(value.contact,seriesContactFields) || !/^\+?[0-9]{8,15}$/.test(value.contact.phone)
      || (value.contact.zalo!==null&&!/^\+?[0-9]{8,15}$/.test(value.contact.zalo))) return false;
  } else if (value.create_request_id!==null || value.contact!==null || !instant(value.confirmation_expires_at)
    || value.transfer_reference!==`CLDNS ${value.id}` || !exactFields(value.bank,seriesBankFields)
    || !['bank_name','account_number','account_holder'].every(key=>typeof value.bank[key]==='string'&&value.bank[key].length>0)
    || typeof value.bank.has_qr_image!=='boolean' || (value.bank.qr_image_url!==null&&!url(value.bank.qr_image_url))
    || (value.bank.qr_image_expires_at!==null&&!instant(value.bank.qr_image_expires_at))) return false;
  const pending = value.status === 'PENDING_CONFIRMATION'
    && value.confirmed_at === null && value.confirmed_by_user_id === null
    && value.rejected_at === null && value.rejection_reason === null;
  const confirmed = value.status === 'CONFIRMED'
    && instant(value.confirmed_at) && positiveId(value.confirmed_by_user_id)
    && value.rejected_at === null && value.rejection_reason === null;
  const rejected = value.status === 'REJECTED'
    && value.confirmed_at === null && value.confirmed_by_user_id === null
    && instant(value.rejected_at) && typeof value.rejection_reason === 'string'
    && value.rejection_reason.trim().length > 0 && [...value.rejection_reason].length <= 500;
  const expired = value.status === 'EXPIRED'
    && value.confirmed_at === null && value.confirmed_by_user_id === null
    && value.rejected_at === null && value.rejection_reason === null;
  const cancelled = value.status==='CANCELLED' && ((value.confirmed_at===null && value.confirmed_by_user_id===null)
    || (terms && value.cancelled_by==='OWNER' && instant(value.confirmed_at) && positiveId(value.confirmed_by_user_id)))
    && value.rejected_at===null && value.rejection_reason===null && instant(value.cancelled_at)
    && ['CUSTOMER','OWNER'].includes(value.cancelled_by) && typeof value.cancellation_reason==='string'
    && (terms ? value.deposit_transfer_status===null : ['NOT_TRANSFERRED','TRANSFERRED_UNCONFIRMED'].includes(value.deposit_transfer_status));
  if (!(pending || confirmed || rejected || expired || cancelled)) return false;
  if (value.status!=='CANCELLED'&&(value.cancelled_at!==null||value.cancelled_by!==null||value.cancellation_reason!==null||value.deposit_transfer_status!==null)) return false;
  const allowedChildren=value.status==='CONFIRMED'?new Set(['CONFIRMED','CANCELLED','COMPLETED']):new Set([value.status]);
  if (value.occurrences.length > 0 && !value.occurrences.every(item => allowedChildren.has(item.status))) return false;
  return !customer || (exactFields(value.customer, seriesCustomerFields)
    && typeof value.customer.full_name === 'string' && value.customer.full_name.trim().length > 0
    && (value.customer.phone === null || typeof value.customer.phone === 'string'));
};
const seriesMetaFields=new Set([...detailMetaFields,'idempotent_replay']);
const seriesEnvelope = (envelope, options) => exactFields(envelope, envelopeFields)
  && (exactFields(envelope.meta,detailMetaFields)||exactFields(envelope.meta,seriesMetaFields))
  && instant(envelope.meta.server_time) && (envelope.meta.idempotent_replay===undefined||typeof envelope.meta.idempotent_replay==='boolean')
  && seriesCore(envelope.data, options);
export const recurringCreateResponse = envelope => seriesEnvelope(envelope)
  && envelope.data.status === 'PENDING_CONFIRMATION'
  && envelope.data.occurrences.length === envelope.data.occurrence_count;
const recurringQuoteFields=new Set(['court_id','weekday','start_date','end_date','start_time','end_time','occurrence_count','occurrences','total_amount','deposit_amount','remaining_amount']);
const recurringQuoteOccurrenceFields=new Set(['start_at','end_at','total_amount','deposit_amount','remaining_amount']);
const termsQuoteFields = new Set([...recurringQuoteFields,'booking_contract','booking_terms','terms_available']);
const quoteTerms = value => value.terms_available === true
  ? exactFields(value.booking_terms, new Set(['text','revision']))
    && validTermsContent(value.booking_terms)
  : value.terms_available === false && value.booking_terms === null;
const quoteAmounts = (value, terms) => terms ? termsAmounts(value)
  : ['total_amount','deposit_amount','remaining_amount'].every(key=>money(value[key]));
export const recurringQuoteResponse=expected=>envelope=>exactFields(envelope,envelopeFields)
  && exactFields(envelope.meta,detailMetaFields) && instant(envelope.meta.server_time)
  && (envelope.data?.booking_contract === 'TERMS_V2'
    ? exactFields(envelope.data,termsQuoteFields) && quoteTerms(envelope.data)
    : exactFields(envelope.data,recurringQuoteFields))
  && String(envelope.data.court_id)===String(expected.court_id) && envelope.data.weekday===expected.weekday
  && envelope.data.start_date===expected.start_date && envelope.data.end_date===expected.end_date
  && envelope.data.start_time===expected.start_time && envelope.data.end_time===expected.end_time
  && Number.isInteger(envelope.data.occurrence_count) && envelope.data.occurrence_count>0 && envelope.data.occurrence_count<=14
  && Array.isArray(envelope.data.occurrences) && envelope.data.occurrences.length===envelope.data.occurrence_count
  && envelope.data.occurrences.every(item=>exactFields(item,recurringQuoteOccurrenceFields) && instant(item.start_at) && instant(item.end_at)
    && Date.parse(item.start_at)<Date.parse(item.end_at) && quoteAmounts(item,envelope.data.booking_contract === 'TERMS_V2'))
  && quoteAmounts(envelope.data,envelope.data.booking_contract === 'TERMS_V2');
export const customerSeriesDetailResponse = envelope => seriesEnvelope(envelope)
  && envelope.data.occurrences.length === envelope.data.occurrence_count;
export const ownerSeriesDetailResponse = envelope => seriesEnvelope(envelope, { customer:true }) && envelope.data.occurrences.length === envelope.data.occurrence_count;
export const ownerTermsSeriesCancellationResponse = expectedId => envelope => exactFields(envelope,envelopeFields)
  && exactFields(envelope.meta,detailMetaFields) && instant(envelope.meta.server_time)
  && exactFields(envelope.data,new Set(['id','status','cancelled_booking_ids','cancelled_count','preserved_count']))
  && String(envelope.data.id)===String(expectedId) && ['CONFIRMED','CANCELLED'].includes(envelope.data.status)
  && Array.isArray(envelope.data.cancelled_booking_ids) && envelope.data.cancelled_booking_ids.every(positiveId)
  && new Set(envelope.data.cancelled_booking_ids).size===envelope.data.cancelled_booking_ids.length
  && envelope.data.cancelled_count===envelope.data.cancelled_booking_ids.length && envelope.data.cancelled_count>0
  && Number.isInteger(envelope.data.preserved_count) && envelope.data.preserved_count>=0;
export const ownerSeriesActionResponse = expectedStatus => envelope => seriesEnvelope(envelope)
  && envelope.data.status === expectedStatus
  && envelope.data.occurrences.length === envelope.data.occurrence_count;
const recurringCancelOccurrenceFields = new Set(['series','occurrence']);
const recurringCancelSeriesFields = new Set(['id','status']);
export const recurringOccurrenceCancellationResponse = (seriesId,bookingId,depositAmount) => envelope => exactFields(envelope,envelopeFields)
  && exactFields(envelope.meta,detailMetaFields) && instant(envelope.meta.server_time)
  && exactFields(envelope.data,recurringCancelOccurrenceFields)
  && exactFields(envelope.data.series,recurringCancelSeriesFields)
  && String(envelope.data.series.id)===String(seriesId) && envelope.data.series.status==='CONFIRMED'
  && seriesOccurrence(envelope.data.occurrence)
  && String(envelope.data.occurrence.booking_id)===String(bookingId)
  && envelope.data.occurrence.status==='CANCELLED'
  && envelope.data.occurrence.cancelled_by==='CUSTOMER'
  && envelope.data.occurrence.refund?.status==='PENDING'
  && envelope.data.occurrence.refund?.amount===String(depositAmount);
export const customerSeriesListResponse = envelope => exactFields(envelope, envelopeFields)
  && exactFields(envelope.meta, listMetaFields) && pagination(envelope.meta) && instant(envelope.meta.server_time)
  && Array.isArray(envelope.data) && envelope.data.every(value => seriesCore(value) && value.occurrences.length === 0);
export const ownerSeriesListResponse = envelope => exactFields(envelope, envelopeFields)
  && exactFields(envelope.meta, listMetaFields) && pagination(envelope.meta) && instant(envelope.meta.server_time)
  && Array.isArray(envelope.data) && envelope.data.every(value => seriesCore(value,{customer:true}) && value.occurrences.length === 0);

const analyticsRangeFields = new Set(['from','to','timezone','facility_id']);
const legacyAnalyticsSummaryFields = new Set(['confirmed_booking_count','completed_booking_count','cancelled_booking_count','confirmed_hours','confirmed_booking_value','confirmed_deposit_amount','refunded_deposit_amount','net_known_deposit_amount','operational_capacity_slots','confirmed_occupied_slots','utilization_rate']);
const analyticsMonthFields = new Set(['month','confirmed_count','cancelled_count','confirmed_booking_value']);
const analyticsWeekdayFields = new Set(['weekday','confirmed_count','occupied_slots','capacity_slots','utilization_rate']);
const analyticsHeatFields = new Set(['weekday','start_time','occupied_slots','capacity_slots','blocked_slots','available_slots','utilization_rate']);
const analyticsDayFields = new Set(['date','capacity_slots','occupied_slots','blocked_slots','available_slots']);
const analyticsOverviewFields = new Set(['range','summary','monthly_trend','weekday_usage','hourly_heatmap','daily_capacity']);
const analyticsCourtFields = new Set(['court_id','court_name','facility_id','facility_name','confirmed_booking_count','confirmed_hours','confirmed_booking_value','capacity_slots','occupied_slots','blocked_slots','available_slots','utilization_rate']);
const nonNegativeInteger = value => Number.isInteger(value) && value >= 0;
const decimal = value => typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value);
const signedDecimal = value => typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value);
const utilization = value => value === null || (decimal(value) && Number(value) >= 0 && Number(value) <= 100);
const analyticsCapacity = value => ['capacity_slots','occupied_slots','blocked_slots','available_slots'].every(key => nonNegativeInteger(value[key]));
const termsAnalyticsSummaryFields = new Set([...legacyAnalyticsSummaryFields]
  .filter(key => !['confirmed_deposit_amount','refunded_deposit_amount','net_known_deposit_amount'].includes(key))
  .concat('total_booking_value','completed_booking_value'));
const analyticsSummaryResponse = value =>
  (exactFields(value, termsAnalyticsSummaryFields) && decimal(value.total_booking_value) && decimal(value.completed_booking_value))
  || (exactFields(value, legacyAnalyticsSummaryFields) && decimal(value.confirmed_deposit_amount)
    && decimal(value.refunded_deposit_amount) && signedDecimal(value.net_known_deposit_amount));
const analyticsMeta = (meta, keys) => Object.hasOwn(meta ?? {}, 'graduation_demo_analytics')
  ? exactFields(meta, new Set([...keys,'graduation_demo_analytics'])) && typeof meta.graduation_demo_analytics === 'boolean'
  : exactFields(meta,keys);

export const ownerAnalyticsOverviewResponse = envelope => exactFields(envelope,envelopeFields)
  && analyticsMeta(envelope.meta,detailMetaFields) && instant(envelope.meta.server_time)
  && exactFields(envelope.data,analyticsOverviewFields)
  && exactFields(envelope.data.range,analyticsRangeFields)
  && /^\d{4}-\d{2}-\d{2}$/.test(envelope.data.range.from) && /^\d{4}-\d{2}-\d{2}$/.test(envelope.data.range.to)
  && envelope.data.range.timezone === 'Asia/Ho_Chi_Minh' && (envelope.data.range.facility_id === null || positiveId(envelope.data.range.facility_id))
  && analyticsSummaryResponse(envelope.data.summary)
  && ['confirmed_booking_count','completed_booking_count','cancelled_booking_count','operational_capacity_slots','confirmed_occupied_slots'].every(key => nonNegativeInteger(envelope.data.summary[key]))
  && ['confirmed_hours','confirmed_booking_value'].every(key => decimal(envelope.data.summary[key]))
  && utilization(envelope.data.summary.utilization_rate)
  && Array.isArray(envelope.data.monthly_trend) && envelope.data.monthly_trend.every(value => exactFields(value,analyticsMonthFields) && /^\d{4}-(?:0[1-9]|1[0-2])$/.test(value.month) && nonNegativeInteger(value.confirmed_count) && nonNegativeInteger(value.cancelled_count) && decimal(value.confirmed_booking_value))
  && Array.isArray(envelope.data.weekday_usage) && envelope.data.weekday_usage.every(value => exactFields(value,analyticsWeekdayFields) && Number.isInteger(value.weekday) && value.weekday>=1 && value.weekday<=7 && nonNegativeInteger(value.confirmed_count) && nonNegativeInteger(value.occupied_slots) && nonNegativeInteger(value.capacity_slots) && utilization(value.utilization_rate))
  && Array.isArray(envelope.data.hourly_heatmap) && envelope.data.hourly_heatmap.every(value => exactFields(value,analyticsHeatFields) && Number.isInteger(value.weekday) && value.weekday>=1 && value.weekday<=7 && /^([01]\d|2[0-3]):(?:00|30)$/.test(value.start_time) && analyticsCapacity(value) && utilization(value.utilization_rate))
  && Array.isArray(envelope.data.daily_capacity) && envelope.data.daily_capacity.every(value => exactFields(value,analyticsDayFields) && /^\d{4}-\d{2}-\d{2}$/.test(value.date) && analyticsCapacity(value));
export const ownerAnalyticsCourtsResponse = envelope => exactFields(envelope,envelopeFields)
  && analyticsMeta(envelope.meta,listMetaFields) && pagination(envelope.meta) && instant(envelope.meta.server_time)
  && Array.isArray(envelope.data) && envelope.data.every(value => exactFields(value,analyticsCourtFields)
    && positiveId(value.court_id) && positiveId(value.facility_id)
    && typeof value.court_name === 'string' && value.court_name.trim().length > 0
    && typeof value.facility_name === 'string' && value.facility_name.trim().length > 0
    && nonNegativeInteger(value.confirmed_booking_count) && decimal(value.confirmed_hours) && decimal(value.confirmed_booking_value)
    && analyticsCapacity(value) && utilization(value.utilization_rate));
