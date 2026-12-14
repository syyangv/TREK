import { loadObsidianPublicHolidaysForYear } from '../../../src/nest/common/obsidianYearlyGlanceService';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const { vaultPath } = vi.hoisted(() => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  return { vaultPath: fs.mkdtempSync(path.join(os.tmpdir(), 'trek-obsidian-config-format-')) };
});

// The Obsidian paths come from app-config now, read per call: the environment
// the suite pins is the configuration the service sees.
vi.stubEnv('OBSIDIAN_VAULT_PATH', vaultPath);
vi.stubEnv('OBSIDIAN_DAILY_NOTES_FOLDER', 'Configured Daily');
vi.stubEnv('OBSIDIAN_DAILY_NOTES_FORMAT', '');

const fs = require('node:fs') as typeof import('node:fs');
const path = require('node:path') as typeof import('node:path');

beforeAll(() => {
  const notePath = path.join(vaultPath, 'Configured Daily/2025-02-05.md');
  fs.mkdirSync(path.dirname(notePath), { recursive: true });
  fs.writeFileSync(notePath, '---\n假期: PTO\n---\n');
});

afterAll(() => fs.rmSync(vaultPath, { recursive: true, force: true }));

describe('Obsidian format fallback', () => {
  it('uses the default format when only the folder is configured', () => {
    expect(loadObsidianPublicHolidaysForYear(2025)).toContainEqual({
      date: '2025-02-05',
      note: 'Obsidian PTO',
    });
  });
});
