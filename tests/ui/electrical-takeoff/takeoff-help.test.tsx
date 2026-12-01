import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import arTakeoff from '@/locales/ar/takeoff.json';
import enTakeoff from '@/locales/en/takeoff.json';
import heTakeoff from '@/locales/he-IL/takeoff.json';
import ruTakeoff from '@/locales/ru/takeoff.json';
import arCommon from '@/locales/ar/common.json';
import enCommon from '@/locales/en/common.json';
import heCommon from '@/locales/he-IL/common.json';
import ruCommon from '@/locales/ru/common.json';
import { TakeoffHelpButton } from '@/modules/electrical-takeoff/ui/takeoff-help';
import {
  TAKEOFF_HELP_SECTION_FIELDS,
  TAKEOFF_HELP_TOPICS,
  type TakeoffHelpTopic,
} from '@/modules/electrical-takeoff/ui/takeoff-help-topics';

const LOCALES = [
  { code: 'he-IL', dir: 'rtl', takeoff: heTakeoff, common: heCommon },
  { code: 'en', dir: 'ltr', takeoff: enTakeoff, common: enCommon },
  { code: 'ar', dir: 'rtl', takeoff: arTakeoff, common: arCommon },
  { code: 'ru', dir: 'ltr', takeoff: ruTakeoff, common: ruCommon },
] as const;

function wrap(ui: ReactNode, locale: (typeof LOCALES)[number] = LOCALES[0], width = 390) {
  return (
    <NextIntlClientProvider locale={locale.code} messages={{ takeoff: locale.takeoff, common: locale.common }}>
      <div dir={locale.dir} style={{ width }} className="min-w-0 max-w-full overflow-x-hidden">
        {ui}
      </div>
    </NextIntlClientProvider>
  );
}

function helpTree(catalog: typeof heTakeoff, topic: string, section: string, field: string): string {
  const help = catalog.help as Record<string, unknown>;
  const topicNode = help[topic] as Record<string, unknown>;
  const sections = topicNode.sections as Record<string, Record<string, string>>;
  return sections[section]?.[field] ?? '';
}

describe('takeoff help catalogs', () => {
  it('covers every topic section field in he / en / ar / ru', () => {
    const catalogs = [heTakeoff, enTakeoff, arTakeoff, ruTakeoff];
    for (const [topic, sections] of Object.entries(TAKEOFF_HELP_TOPICS)) {
      for (const catalog of catalogs) {
        const topicTitle = (catalog.help as Record<string, { title?: string }>)[topic]?.title ?? '';
        expect(topicTitle.trim(), `${topic}.title`).not.toBe('');
      }
      for (const section of sections) {
        for (const catalog of catalogs) {
          const title = helpTree(catalog, topic, section, 'title');
          expect(title.trim(), `${topic}.${section}.title`).not.toBe('');
        }
        for (const field of TAKEOFF_HELP_SECTION_FIELDS) {
          for (const catalog of catalogs) {
            const value = helpTree(catalog, topic, section, field);
            expect(value.trim(), `${topic}.${section}.${field}`).not.toBe('');
          }
        }
      }
    }
  });

  it('wires a help button on every mapped takeoff surface', () => {
    const files: Record<TakeoffHelpTopic, string> = {
      start: 'src/modules/electrical-takeoff/ui/takeoff-analyses-list.tsx',
      files: 'src/modules/electrical-takeoff/ui/takeoff-upload-wizard.tsx',
      tools: 'src/modules/external-tools/ui/external-tools-home.tsx',
      workspace: 'src/modules/electrical-takeoff/ui/takeoff-workspace.tsx',
      exceptions: 'src/modules/electrical-takeoff/ui/takeoff-exception-queue.tsx',
      sheets: 'src/modules/electrical-takeoff/ui/takeoff-sheets-panel.tsx',
      library: 'src/modules/electrical-takeoff/ui/takeoff-workspace-panels.tsx',
      catalog: 'src/modules/electrical-takeoff/ui/takeoff-type-picker.tsx',
      template: 'src/modules/electrical-takeoff/ui/takeoff-boq-template-dialog.tsx',
      revisions: 'src/modules/electrical-takeoff/ui/takeoff-revision-diff-panel.tsx',
    };
    for (const [topic, relative] of Object.entries(files)) {
      const source = readFileSync(join(process.cwd(), relative), 'utf8');
      expect(source, relative).toContain(`topic="${topic}"`);
    }
  });

  it('does not expose internal engine terms in user help', () => {
    const banned = /geometryHash|sourceHandle|typeKey|DTO|\bSQL\b|\bWorker\b|\bAPI\b|Fast Path|0222/i;
    for (const catalog of [heTakeoff, enTakeoff, arTakeoff, ruTakeoff]) {
      const blob = JSON.stringify(catalog.help ?? {});
      expect(blob).not.toMatch(banned);
    }
  });
});

describe('TakeoffHelpButton', () => {
  it('opens and closes without changing sibling state', () => {
    function Probe() {
      return (
        <div>
          <input data-testid="takeoff-help-state-probe" defaultValue="draft-note" />
          <TakeoffHelpButton topic="start" />
        </div>
      );
    }
    render(wrap(<Probe />));
    const probe = screen.getByTestId('takeoff-help-state-probe') as HTMLInputElement;
    fireEvent.change(probe, { target: { value: 'kept-edit' } });
    fireEvent.click(screen.getByTestId('takeoff-help-start'));
    expect(screen.getByTestId('takeoff-help-panel-start')).toBeVisible();
    expect(screen.getByText(heTakeoff.help.start.sections.what.title)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: heCommon.actions.close }));
    expect(screen.queryByTestId('takeoff-help-panel-start')).toBeNull();
    expect((screen.getByTestId('takeoff-help-state-probe') as HTMLInputElement).value).toBe('kept-edit');
  });

  it.each(LOCALES)('renders $code help with dir $dir and no horizontal overflow class gap', (locale) => {
    render(wrap(<TakeoffHelpButton topic="workspace" />, locale, 390));
    fireEvent.click(screen.getByTestId('takeoff-help-workspace'));
    const panel = screen.getByTestId('takeoff-help-panel-workspace');
    expect(panel).toBeVisible();
    expect(panel.className).toContain('overflow-x-hidden');
    expect(panel.className).toContain('min-w-0');
    expect(screen.getByText(locale.takeoff.help.workspace.title)).toBeVisible();
    const dialog = panel.closest('[role="dialog"]');
    expect(dialog).toBeTruthy();
    const firstTitle = locale.takeoff.help.workspace.sections.hostXref.title;
    fireEvent.click(within(dialog as HTMLElement).getByRole('button', { name: firstTitle }));
    expect(within(dialog as HTMLElement).getByText(locale.takeoff.help.labels.purpose)).toBeVisible();
  });

  const topics = Object.keys(TAKEOFF_HELP_TOPICS) as TakeoffHelpTopic[];
  it.each(topics)('opens topic %s with every section collapsed', (topic) => {
    render(wrap(<TakeoffHelpButton topic={topic} />));
    fireEvent.click(screen.getByTestId(`takeoff-help-${topic}`));
    const panel = screen.getByTestId(`takeoff-help-panel-${topic}`);
    const first = TAKEOFF_HELP_TOPICS[topic][0];
    expect(within(panel).getByText(helpTree(heTakeoff, topic, first, 'title'))).toBeVisible();
    expect(within(panel).queryByText(helpTree(heTakeoff, topic, first, 'purpose'))).toBeNull();
    const buttons = within(panel).getAllByRole('button');
    expect(buttons.every((button) => button.getAttribute('aria-expanded') === 'false')).toBe(true);
  });

  it('opens one section at a time and resets when the dialog reopens', () => {
    render(wrap(<TakeoffHelpButton topic="workspace" />));
    fireEvent.click(screen.getByTestId('takeoff-help-workspace'));
    const firstTitle = heTakeoff.help.workspace.sections.hostXref.title;
    const secondTitle = heTakeoff.help.workspace.sections.identify.title;
    const firstPurpose = heTakeoff.help.workspace.sections.hostXref.purpose;
    const secondPurpose = heTakeoff.help.workspace.sections.identify.purpose;

    fireEvent.click(screen.getByRole('button', { name: firstTitle }));
    expect(screen.getByText(firstPurpose)).toBeVisible();
    expect(screen.queryByText(secondPurpose)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: secondTitle }));
    expect(screen.getByText(secondPurpose)).toBeVisible();
    expect(screen.queryByText(firstPurpose)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: secondTitle }));
    expect(screen.queryByText(secondPurpose)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: heCommon.actions.close }));
    fireEvent.click(screen.getByTestId('takeoff-help-workspace'));
    expect(screen.queryByText(firstPurpose)).toBeNull();
    expect(screen.queryByText(secondPurpose)).toBeNull();
  });
});
