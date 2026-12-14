// The three Obsidian leave categories carry fixed colours of their own: the note
// name is the identity, and the same hue has to survive every scheme. They are
// brand data rather than a surface the user's appearance can restyle, so the
// lines below carry the disable marker.
export const OBSIDIAN_HOLIDAY_STYLES = {
  'Obsidian PTO': { color: '#f1c40f', labelKey: 'vacay.pto' }, // theme-lint-disable: category colour
  'Obsidian 病假': { color: '#e74c3c', labelKey: 'vacay.sickLeave' }, // theme-lint-disable: category colour
  'Obsidian 公共假期': { color: '#e67e22', labelKey: 'vacay.publicHoliday' }, // theme-lint-disable: category colour
} as const;

export const MANUAL_COMPANY_HOLIDAY_COLOR = '#F5D9A6';

export type ObsidianHolidayNote = keyof typeof OBSIDIAN_HOLIDAY_STYLES;

export function isObsidianHolidayNote(note?: string): note is ObsidianHolidayNote {
  return !!note && Object.prototype.hasOwnProperty.call(OBSIDIAN_HOLIDAY_STYLES, note);
}

export function companyHolidayColor(note?: string): string {
  return isObsidianHolidayNote(note) ? OBSIDIAN_HOLIDAY_STYLES[note].color : MANUAL_COMPANY_HOLIDAY_COLOR;
}

export function countsTowardCompanyHolidayTotal(note?: string): boolean {
  return note !== 'Obsidian 病假';
}

// Half days (#552) make the allowance fractional; one decimal is enough and never drifts.
const fmtDays = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** Days already planned over the annual allowance ("32/33"). The allowance already includes public holidays; sick leave is in neither. */
export function vacationPlanLabel(companyHolidays: { note?: string }[], totalAvailable?: number): string {
  const planned = companyHolidays.filter((h) => countsTowardCompanyHolidayTotal(h.note)).length;
  return totalAvailable === undefined ? String(planned) : `${planned}/${fmtDays(totalAvailable)}`;
}

export interface LeaveSummary {
  publicHolidays: number;
  pto: number;
  sickLeave: number;
}

/**
 * Days per leave kind for the year: the Obsidian categories by note, with the PTO
 * days logged by hand added to the Obsidian PTO. A hand-entered company day has no
 * Obsidian note and belongs to none of the three.
 */
export function leaveSummary(companyHolidays: { note?: string }[], loggedPtoDays: number): LeaveSummary {
  const count = (note: string) => companyHolidays.filter((h) => h.note === note).length;
  return {
    publicHolidays: count('Obsidian 公共假期'),
    pto: count('Obsidian PTO') + loggedPtoDays,
    sickLeave: count('Obsidian 病假'),
  };
}

/** True when the server refused a day because the planned days already fill the annual allowance. */
export function isPlanFullError(err: unknown): boolean {
  const data = (err as { response?: { data?: { code?: unknown } } } | null)?.response?.data;
  return data?.code === 'plan_full';
}
