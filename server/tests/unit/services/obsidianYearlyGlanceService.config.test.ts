import { loadObsidianPublicHolidaysForYear } from '../../../src/nest/common/obsidianYearlyGlanceService';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const { vaultPath } = vi.hoisted(() => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  return { vaultPath: fs.mkdtempSync(path.join(os.tmpdir(), 'trek-obsidian-config-')) };
});

// The Obsidian paths come from app-config now, read per call: the environment
// the suite pins is the configuration the service sees.
vi.stubEnv('OBSIDIAN_VAULT_PATH', vaultPath);
vi.stubEnv('OBSIDIAN_DAILY_NOTES_FOLDER', 'Configured Daily');
vi.stubEnv('OBSIDIAN_DAILY_NOTES_FORMAT', 'YYYY/MM/DD');

const fs = require('node:fs') as typeof import('node:fs');
const path = require('node:path') as typeof import('node:path');

beforeAll(() => {
  const notePath = path.join(vaultPath, 'Configured Daily/2025/02/03.md');
  fs.mkdirSync(path.dirname(notePath), { recursive: true });
  fs.writeFileSync(notePath, '---\n假期: PTO\n---\n');
});

afterAll(() => fs.rmSync(vaultPath, { recursive: true, force: true }));

describe('configured Obsidian daily notes', () => {
  it('prefers explicit folder and format settings from config', () => {
    expect(loadObsidianPublicHolidaysForYear(2025)).toContainEqual({
      date: '2025-02-03',
      note: 'Obsidian PTO',
    });
  });
});
