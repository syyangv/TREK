import {
  isObsidianPublicHolidaySourceAvailable,
  loadObsidianPublicHolidaysForYear,
} from '../../../src/nest/common/obsidianYearlyGlanceService';

import { describe, expect, it, vi } from 'vitest';

// The Obsidian paths come from app-config now, read per call: the environment
// the suite pins is the configuration the service sees.
vi.stubEnv('OBSIDIAN_VAULT_PATH', '');
vi.stubEnv('OBSIDIAN_DAILY_NOTES_FOLDER', '');
vi.stubEnv('OBSIDIAN_DAILY_NOTES_FORMAT', '');

describe('unconfigured Obsidian source', () => {
  it('stays unavailable and contributes no holidays', () => {
    expect(isObsidianPublicHolidaySourceAvailable()).toBe(false);
    expect(loadObsidianPublicHolidaysForYear(2025)).toEqual([]);
  });
});
