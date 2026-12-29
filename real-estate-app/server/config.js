'use strict';
/**
 * Tunable business rules. Override any of these with environment variables
 * without touching code.
 */
module.exports = {
  // How many tenant-contact unlocks one payment buys.
  LEAD_UNLOCK_PACK_SIZE: Number(process.env.LEAD_UNLOCK_PACK_SIZE) || 5,
  // Fixed price per pack (fixed, not landlord-entered, so a payment always
  // buys exactly one pack's worth of credits — no mismatch to reconcile).
  LEAD_UNLOCK_PACK_PRICE: Number(process.env.LEAD_UNLOCK_PACK_PRICE) || 10,
  LEAD_UNLOCK_PACK_CURRENCY: process.env.LEAD_UNLOCK_PACK_CURRENCY || 'USD',
};
