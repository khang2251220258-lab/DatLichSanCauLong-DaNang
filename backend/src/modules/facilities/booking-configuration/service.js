import { randomUUID } from 'node:crypto';
import { AuthError, invalid } from '../../auth/errors.js';
import { contactInput, policyInput } from './validation.js';
import { listRules, replaceRules } from '../../pricing/rules.js';

const options = { maxWait: 20000, timeout: 20000 };
const base = { id: true, facility_id: true, created_at: true, updated_at: true };
const policyFields = { ...base, cutoff_hours: true };
const contactFields = { phone: true, zalo_contact: true };
const termsFields = { booking_terms_text: true, booking_terms_revision: true, booking_terms_updated_at: true };
const termsDto = row => row.booking_terms_revision === null ? null : {
  text: row.booking_terms_text, revision: row.booking_terms_revision, updated_at: row.booking_terms_updated_at,
};
// Booking configuration only needs this core Facility state. An explicit
// select avoids requiring additive Migration 8 metadata on the demo baseline.
const facilityGuardFields = { id: true, owner_id: true, status: true, opening_time: true, closing_time: true };
const present = row => row ? { ...row, id: String(row.id), facility_id: String(row.facility_id) } : null;
const now = async tx => (await tx.$queryRaw`SELECT clock_timestamp() AS now`)[0].now;
const missing = () => new AuthError(404, 'RESOURCE_NOT_FOUND', 'Không tìm thấy cơ sở.');
async function owned(db, actor, id) {
  const facility = await db.facility.findFirst({ where: { id, owner_id: BigInt(actor.user.id) }, select: facilityGuardFields });
  if (!facility) throw missing();
  return facility;
}
async function checkActor(tx, actor, exclusiveRoles) {
  const session = await tx.authSession.findUnique({ where: { id: actor.id }, include: { user: { include: { ownerProfile: { select: { user_id: true } } } } } });
  if (!session || session.user_id !== BigInt(actor.user.id) || session.revoked_at || session.expires_at <= await now(tx) || session.user.status !== 'ACTIVE')
    throw new AuthError(401, 'SESSION_EXPIRED', 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.');
  if (exclusiveRoles ? session.user.role !== 'OWNER' : session.user.role !== 'CUSTOMER' || !session.user.ownerProfile) throw new AuthError(403, 'FORBIDDEN', 'Bạn không có quyền thực hiện thao tác này.');
}
export function createBookingConfigurationService(db, {exclusiveRoles=false} = {}) {
  async function read(tx, id, kind) {
    if (kind === 'price-rules') return listRules(tx, id);
    return present(await tx.cancellationPolicy.findUnique({ where: { facility_id: id }, select: policyFields }));
  }
  return {
    async getTerms(actor, id) {
      return db.$transaction(async tx => {
        await checkActor(tx, actor, exclusiveRoles);
        const row = await tx.facility.findFirst({
          where: { id, owner_id: BigInt(actor.user.id) }, select: termsFields,
        });
        if (!row) throw missing();
        return termsDto(row);
      }, { ...options, isolationLevel: 'RepeatableRead' });
    },
    async putTerms(actor, id, body) {
      if (!body || Object.keys(body).length !== 1 || typeof body.text !== 'string') throw invalid();
      const value = body.text.trim();
      if (!value || value.includes('\0') || [...value].length > 5000) throw invalid();
      await owned(db, actor, id);
      return db.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM users WHERE id = ${BigInt(actor.user.id)} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM facilities WHERE id = ${id} FOR UPDATE`;
        await checkActor(tx, actor, exclusiveRoles);
        const facility = await owned(tx, actor, id);
        if (['PENDING', 'SUSPENDED'].includes(facility.status)) {
          throw new AuthError(409, 'FACILITY_STATE_NOT_EDITABLE', 'Không được thay đổi điều khoản ở trạng thái này.');
        }
        const current = await tx.facility.findUniqueOrThrow({ where: { id }, select: termsFields });
        if (current.booking_terms_text === value && current.booking_terms_revision) return termsDto(current);
        const row = await tx.facility.update({
          where: { id }, select: termsFields, data: {
            booking_terms_text: value, booking_terms_revision: randomUUID(),
            booking_terms_updated_at: await now(tx),
          },
        });
        return termsDto(row);
      }, options);
    },
    async get(actor, id, kind) {
      const result = await db.$transaction(async tx => {
        if (exclusiveRoles) await checkActor(tx, actor, true);
        await owned(tx, actor, id); const time = await now(tx); return { row: await read(tx, id, kind), time };
      }, { ...options, isolationLevel: 'RepeatableRead' });
      return result.row;
    },
    async getContact(actor, id) {
      const result = await db.$transaction(async tx => {
        await checkActor(tx, actor, exclusiveRoles);
        const facility = await tx.facility.findFirst({ where: { id, owner_id: BigInt(actor.user.id) }, select: contactFields });
        if (!facility) throw missing();
        return facility;
      }, { ...options, isolationLevel: 'RepeatableRead' });
      return result;
    },
    async putContact(actor, id, body) {
      const input = contactInput(body);
      await owned(db, actor, id);
      return db.$transaction(async tx => {
        const ownerId = BigInt(actor.user.id);
        await tx.$queryRaw`SELECT id FROM users WHERE id = ${ownerId} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM facilities WHERE id = ${id} FOR UPDATE`;
        await checkActor(tx, actor, exclusiveRoles);
        await owned(tx, actor, id);
        return tx.facility.update({ where: { id }, data: input, select: contactFields });
      }, options);
    },
    async put(actor, id, kind, body) {
      await owned(db, actor, id);
      return db.$transaction(async tx => {
        const ownerId = BigInt(actor.user.id);
        await tx.$queryRaw`SELECT id FROM users WHERE id = ${ownerId} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM facilities WHERE id = ${id} FOR UPDATE`;
        await checkActor(tx, actor, exclusiveRoles);
        const facility = await owned(tx, actor, id);
        if (facility.status === 'PENDING') throw new AuthError(409, 'FACILITY_STATE_NOT_EDITABLE', 'Không được thay đổi cấu hình khi cơ sở đang chờ duyệt.');
        const createdAt = await now(tx);
        if (kind === 'price-rules') return replaceRules(tx, facility, body, createdAt);
        if (kind === 'cancellation-policy') {
          const input = policyInput(body);
          return present(await tx.cancellationPolicy.upsert({ where: { facility_id: id }, create: { ...input, facility_id: id, created_at: createdAt }, update: input, select: policyFields }));
        }
        throw new AuthError(404, 'RESOURCE_NOT_FOUND', 'Không tìm thấy cấu hình.');
      }, options);
    },
  };
}
