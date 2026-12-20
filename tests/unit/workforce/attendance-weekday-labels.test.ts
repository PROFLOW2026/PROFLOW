import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

describe('monthly attendance weekday labels', () => {
  it('reads the Hebrew weekday letters from workforce.time.weekdays', () => {
    const catalog = JSON.parse(
      readFileSync(path.join(process.cwd(), 'src/locales/he-IL/workforce.json'), 'utf8'),
    ) as { time: { weekdays: Record<string, string> } };
    expect(catalog.time.weekdays).toEqual({
      sun: 'א׳',
      mon: 'ב׳',
      tue: 'ג׳',
      wed: 'ד׳',
      thu: 'ה׳',
      fri: 'ו׳',
      sat: 'ש׳',
    });
    const grid = readFileSync(
      path.join(process.cwd(), 'src/modules/workforce/ui/attendance-monthly-grid.tsx'),
      'utf8',
    );
    expect(grid).toContain("getTranslations('workforce.time.weekdays')");
    expect(grid).not.toContain("getTranslations('workforce.weekdays')");
  });
});
