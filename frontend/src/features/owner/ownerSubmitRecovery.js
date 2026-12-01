import { isUnknownMutationResult } from '../admin/useReliableAdminRead.jsx';

export const ownerSubmitNeedsRecovery = failure => failure?.status === 409
  || failure?.status >= 500
  || isUnknownMutationResult(failure);
