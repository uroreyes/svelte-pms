/** Picks a line icon for a facility the hotel typed as free text. */
export type FacilityIcon = 'pool' | 'wifi' | 'dining' | 'transport' | 'spa' | 'gym' | 'climate' | 'beach' | 'bar' | 'service';

const RULES: readonly [FacilityIcon, RegExp][] = [
	['wifi', /\bwi-?fi\b|internet/i],
	['pool', /\bpools?\b|swimming/i],
	['spa', /\bspa\b|massage|sauna|wellness|yoga/i],
	['gym', /\bgym\b|fitness/i],
	['beach', /beach|ocean|sea\s?front|garden|terrace/i],
	['bar', /\bbar\b|wine|cocktail|lounge/i],
	['dining', /breakfast|restaurant|dining|kitchen|caf[eé]|coffee|food/i],
	['transport', /parking|transfer|shuttle|\bcar\b|taxi/i],
	['climate', /air[\s-]?con|cooling|heating/i]
];

export function facilityIcon(facility: string): FacilityIcon {
	return RULES.find(([, words]) => words.test(facility))?.[0] ?? 'service';
}
