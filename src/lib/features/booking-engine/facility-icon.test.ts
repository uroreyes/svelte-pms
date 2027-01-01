import { describe, expect, it } from 'vitest';
import { facilityIcon } from './facility-icon';

describe('facilityIcon', () => {
	it.each([
		['Sample: outdoor pool', 'pool'],
		['Free Wi-Fi', 'wifi'],
		['Breakfast', 'dining'],
		['Airport transfer', 'transport'],
		['Air-conditioned rooms', 'climate'],
		['Spa & massage', 'spa'],
		['Rooftop bar', 'bar']
	])('%s → %s', (text, icon) => expect(facilityIcon(text)).toBe(icon));

	it('matches whole words only, else falls back to service', () => {
		expect(facilityIcon('Barber')).toBe('service');
		expect(facilityIcon('Spacious lobby')).toBe('service');
		expect(facilityIcon('24-hour front desk')).toBe('service');
	});
});
