/**
 * Testing aid: LOCAL_BOOKING_LIMIT replaces the unpaid booking limits, only on a site opened at localhost.
 * On any other address the setting is ignored, so a copied .env cannot loosen a real hotel's limits.
 */
export function localBookingLimit(setting: string | undefined, hostname: string): number | null {
	if (!['localhost', '127.0.0.1', '[::1]'].includes(hostname)) return null;
	const limit = /^\d{1,4}$/.test(setting?.trim() ?? '') ? Number(setting) : 0;
	return limit >= 1 ? limit : null;
}
