/**
 * Calculate the partner payout and admin commission for a given fare.
 *
 * Rules:
 *  - Partner receives 90% of the actual paid fare (post-discount).
 *  - Admin retains 10% of the actual paid fare.
 *
 * @param paidFare  The fare the rider actually paid (after any promo discount).
 * @returns { partnerAmount, adminCommission } — both rounded to 2 decimal places.
 */
export function applyCommissionSplit(paidFare: number): {
  partnerAmount: number;
  adminCommission: number;
} {
  const paise = Math.round(Math.max(0, paidFare) * 100);
  const driverPaise = Math.round(paise * 9 / 10);
  const partnerAmount = driverPaise / 100;
  const adminCommission = (paise - driverPaise) / 100;
  return { partnerAmount, adminCommission };
}
