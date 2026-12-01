import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import arTakeoff from '@/locales/ar/takeoff.json';
import enTakeoff from '@/locales/en/takeoff.json';
import heTakeoff from '@/locales/he-IL/takeoff.json';
import ruTakeoff from '@/locales/ru/takeoff.json';
import { ExternalFolderFilesPanel } from '@/modules/external-tools/ui/external-folder-files-panel';
import { folderListOpenForPlan } from '@/modules/external-tools/ui/folder-list-visibility';
import {
  TAKEOFF_PLAN_PANE_LG_MIN_HEIGHT_CLASS,
  TAKEOFF_WORKSPACE_LG_HEIGHT_CLASS,
  TAKEOFF_WORKSPACE_LG_MIN_HEIGHT_CLASS,
} from '@/modules/electrical-takeoff/ui/takeoff-workspace-layout';
import type { IndexedLocalFile } from '@/modules/external-tools/domain/local-files';

const LOCALES = [
  { code: 'he-IL', dir: 'rtl' as const, takeoff: heTakeoff },
  { code: 'en', dir: 'ltr' as const, takeoff: enTakeoff },
  { code: 'ar', dir: 'rtl' as const, takeoff: arTakeoff },
  { code: 'ru', dir: 'ltr' as const, takeoff: ruTakeoff },
];

function file(name: string, i: number): IndexedLocalFile {
  return {
    logicalId: `id-${i}`,
    relativePath: name,
    name,
    size: 12,
    ambiguous: false,
  };
}

const DEFAULT_LOCALE = LOCALES[0]!;

function wrap(ui: ReactNode, locale: (typeof LOCALES)[number] = DEFAULT_LOCALE) {
  return (
    <NextIntlClientProvider locale={locale.code} messages={{ takeoff: locale.takeoff }}>
      <div dir={locale.dir} className="min-w-0 max-w-full overflow-x-hidden">
        {ui}
      </div>
    </NextIntlClientProvider>
  );
}

describe('folder list visibility (display-only)', () => {
  it('stays open before a plan is chosen and collapses after', () => {
    expect(folderListOpenForPlan(false)).toBe(true);
    expect(folderListOpenForPlan(true)).toBe(false);
  });

  it('keeps the list in the DOM after collapse so the local index is unchanged', () => {
    const files = [file('3643-EL.dwg', 0), file('vtk-103.dwg', 1), file('electric.ctb', 2)];
    render(
      wrap(
        <ExternalFolderFilesPanel
          files={files}
          hostId="id-0"
          selectedPlanName="3643-EL.dwg"
          planSelected
          open={false}
          onToggle={() => undefined}
          canView
          canTakeoff
          busy={false}
          onOpenHost={() => undefined}
          onPickHost={() => undefined}
        />,
      ),
    );
    expect(screen.getByTestId('external-tools-selected-plan')).toHaveTextContent('3643-EL.dwg');
    expect(screen.getByTestId('external-tools-folder-files-list')).not.toBeVisible();
    expect(screen.getAllByTestId('external-tools-selected-file')).toHaveLength(3);
    expect(screen.getByText('vtk-103.dwg')).toBeTruthy();
    expect(screen.getByTestId('external-tools-folder-files-toggle')).toHaveAttribute('aria-expanded', 'false');
  });

  it('shows every file and host actions before a plan is chosen', () => {
    const onPickHost = vi.fn();
    render(
      wrap(
        <ExternalFolderFilesPanel
          files={[file('3643-EL.dwg', 0), file('vtk-103.dwg', 1)]}
          hostId={null}
          selectedPlanName={null}
          planSelected={false}
          open
          onToggle={() => undefined}
          canView
          canTakeoff
          busy={false}
          onOpenHost={() => undefined}
          onPickHost={onPickHost}
        />,
      ),
    );
    expect(screen.queryByTestId('external-tools-folder-files-toggle')).toBeNull();
    expect(screen.getByTestId('external-tools-folder-files-list')).toBeVisible();
    fireEvent.click(screen.getAllByTestId('external-tools-pick-host')[0]!);
    expect(onPickHost).toHaveBeenCalledWith('id-0');
  });

  it('reopens on toggle without dropping files', () => {
    const onToggle = vi.fn();
    const files = Array.from({ length: 40 }, (_, i) => file(`sheet-${i}.dwg`, i));
    const { rerender } = render(
      wrap(
        <ExternalFolderFilesPanel
          files={files}
          hostId="id-0"
          selectedPlanName="sheet-0.dwg"
          planSelected
          open={false}
          onToggle={onToggle}
          canView
          canTakeoff
          busy={false}
          onOpenHost={() => undefined}
          onPickHost={() => undefined}
        />,
      ),
    );
    fireEvent.click(screen.getByTestId('external-tools-folder-files-toggle'));
    expect(onToggle).toHaveBeenCalledTimes(1);
    rerender(
      wrap(
        <ExternalFolderFilesPanel
          files={files}
          hostId="id-0"
          selectedPlanName="sheet-0.dwg"
          planSelected
          open
          onToggle={onToggle}
          canView
          canTakeoff
          busy={false}
          onOpenHost={() => undefined}
          onPickHost={() => undefined}
        />,
      ),
    );
    const list = screen.getByTestId('external-tools-folder-files-list');
    expect(list).toBeVisible();
    expect(list.className).toContain('max-h-[min(40dvh,20rem)]');
    expect(list.className).toContain('overflow-y-auto');
    expect(list.className).toContain('overflow-x-hidden');
    expect(list.className).toContain('absolute');
    expect(screen.getAllByTestId('external-tools-selected-file')).toHaveLength(40);
  });

  it('labels the toggle in he / en / ar / ru', () => {
    for (const locale of LOCALES) {
      const { unmount } = render(
        wrap(
          <ExternalFolderFilesPanel
            files={[file('plan.dwg', 0)]}
            hostId="id-0"
            selectedPlanName="plan.dwg"
            planSelected
            open={false}
            onToggle={() => undefined}
            canView
            canTakeoff
            busy={false}
            onOpenHost={() => undefined}
            onPickHost={() => undefined}
          />,
          locale,
        ),
      );
      expect(screen.getByTestId('external-tools-folder-files-toggle').textContent).toBe(
        locale.takeoff.workspace.folderFilesToggle.replace('{count}', '1'),
      );
      unmount();
    }
  });

  it('does not lock the tools page to one viewport or percentage parent height', () => {
    const home = readFileSync(join(process.cwd(), 'src/modules/external-tools/ui/external-tools-home.tsx'), 'utf8');
    expect(home).not.toContain('100dvh-7rem');
    expect(home).not.toContain('lg:max-h-[calc(100dvh');
    expect(TAKEOFF_WORKSPACE_LG_HEIGHT_CLASS).toBe('lg:h-[calc(100dvh-6rem)]');
    expect(TAKEOFF_WORKSPACE_LG_MIN_HEIGHT_CLASS).toBe('lg:min-h-[56rem]');
    expect(TAKEOFF_PLAN_PANE_LG_MIN_HEIGHT_CLASS).toBe('lg:min-h-[42rem]');
  });
});
