import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import heTakeoff from '@/locales/he-IL/takeoff.json';
import heCommon from '@/locales/he-IL/common.json';
import { TakeoffApiProvider } from '@/modules/electrical-takeoff/ui/api-provider';
import {
  DEMO_PROJECT_ID,
  REAL7155_ANALYSIS_ID,
  createMockTakeoffApi,
  resetTakeoffMockStore,
} from '@/modules/electrical-takeoff/ui/mock-api';
import { TakeoffWorkspace } from '@/modules/electrical-takeoff/ui/takeoff-workspace';
import { TakeoffUploadWizard } from '@/modules/electrical-takeoff/ui/takeoff-upload-wizard';
import { TakeoffDetectionSheet } from '@/modules/electrical-takeoff/ui/takeoff-detection-sheet';
import { TakeoffAnalysesList } from '@/modules/electrical-takeoff/ui/takeoff-analyses-list';
import { TakeoffShell } from '@/modules/electrical-takeoff/ui/takeoff-shell';
import { getReal7155Fixture } from '@/modules/electrical-takeoff/ui/fixtures/real7155-fixture';
import { DesignFamilyChrome } from '@/shared/theme/design/templates/design-family-chrome';
import {
  classifyDesignHref,
  familyBodyLandmark,
  familyUsesStructuralTemplate,
} from '@/shared/theme/design/route-family';

const VIEWPORTS = [390, 1440] as const;
const DESIGNS = ['current', 'v9', 'v10'] as const;
const TAKEOFF_HREF = `/he-IL/projects/${DEMO_PROJECT_ID}/takeoff`;

function hasLayoutContainment(className: string) {
  return (
    className.includes('min-w-0') &&
    (className.includes('overflow-x-hidden') || className.includes('overflow-hidden'))
  );
}

function wrap(ui: ReactNode, width: number = 390, design: (typeof DESIGNS)[number] = 'current') {
  const designClass = design === 'v9' ? 'pf-design-v9' : design === 'v10' ? 'pf-design-v10' : undefined;
  return (
    <NextIntlClientProvider locale="he-IL" messages={{ takeoff: heTakeoff, common: heCommon }}>
      <div
        dir="rtl"
        style={{ width }}
        data-testid={`takeoff-overflow-host-${design}-${width}`}
        className="min-w-0 max-w-full overflow-x-hidden"
      >
        <div
          data-pf-design-scope="product"
          data-pf-design-variant={design}
          data-pf-design-family="engine"
          className={designClass}
        >
          {ui}
          {design === 'v9' || design === 'v10' ? <DesignFamilyChrome family="engine" design={design} /> : null}
        </div>
      </div>
    </NextIntlClientProvider>
  );
}

describe('takeoff mobile overflow containment (~390px)', () => {
  beforeEach(() => {
    resetTakeoffMockStore('real7155');
  });

  it('workspace root and BOQ panel constrain horizontal overflow', { timeout: 15_000 }, async () => {
    const api = createMockTakeoffApi('real7155');
    render(
      wrap(
        <TakeoffApiProvider api={api}>
          <TakeoffWorkspace analysisId={REAL7155_ANALYSIS_ID} projectId={DEMO_PROJECT_ID} />
        </TakeoffApiProvider>,
        390,
      ),
    );
    await screen.findAllByTestId('takeoff-detection-row', undefined, { timeout: 15_000 });

    const workspaceRoot = screen.getByTestId('takeoff-workspace-root');
    expect(hasLayoutContainment(workspaceRoot.className)).toBe(true);
    const tokens = workspaceRoot.className.split(/\s+/);
    expect(tokens).not.toContain('overflow-y-hidden');
    expect(tokens).not.toContain('h-[calc(100dvh-8rem)]');
    expect(tokens).toContain('lg:h-[calc(100dvh-8rem)]');
    expect(tokens).toContain('lg:overflow-y-hidden');
    const actionBar = screen.getByTestId('takeoff-action-bar');
    expect(actionBar.querySelector('.flex-wrap')).toBeTruthy();
    expect(screen.getByRole('application', { name: heTakeoff.viewer.aria })).toBeVisible();
    expect(screen.getByTestId('takeoff-boq-counting')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: heTakeoff.workspace.sideReview }));
    expect(screen.getByTestId('takeoff-review-guide')).toBeVisible();
    fireEvent.click(screen.getByTestId('takeoff-help-workspace'));
    const helpPanel = screen.getByTestId('takeoff-help-panel-workspace');
    expect(helpPanel.className).toContain('overflow-x-hidden');
    expect(helpPanel.className).toContain('min-w-0');
    fireEvent.click(screen.getByRole('button', { name: heCommon.actions.close }));
    expect(screen.queryByTestId('takeoff-help-panel-workspace')).toBeNull();
    expect(screen.getByTestId('takeoff-review-guide')).toBeVisible();
    expect(screen.getByTestId('takeoff-guide-type')).toBeVisible();
    expect(screen.getByTestId('takeoff-guide-confirm')).toBeVisible();

    const boq = screen.getByTestId('takeoff-boq-counting').closest('div.flex');
    expect(boq?.className.includes('min-w-0')).toBe(true);
    expect(boq?.className.includes('max-w-full')).toBe(true);
  });

  it('upload wizard dialog shell uses overflow-x-hidden and min-w-0', () => {
    const api = createMockTakeoffApi('default');
    render(
      wrap(
        <TakeoffApiProvider api={api}>
          <TakeoffUploadWizard projectId={DEMO_PROJECT_ID} uploadApiBase="/api/takeoff" onClose={() => {}} onStarted={() => {}} />
        </TakeoffApiProvider>,
      ),
    );
    const shell = screen.getByRole('dialog').firstElementChild as HTMLElement | null;
    expect(shell).toBeTruthy();
    expect(hasLayoutContainment(shell!.className)).toBe(true);
  });

  it('detection sheet dialog constrains width on narrow viewports', () => {
    const { view } = getReal7155Fixture();
    const detection = view.detections[0];
    expect(detection).toBeTruthy();
    render(
      wrap(
        <TakeoffDetectionSheet
          detection={detection!}
          catalog={view.catalog}
          readOnly={false}
          reasonLabel={(r) => r}
          groupSize={1}
          onClose={() => {}}
          onCommit={() => {}}
          onSetNote={() => {}}
          onDelete={() => {}}
          onRestore={() => {}}
        />,
      ),
    );
    const dialog = screen.getByRole('dialog');
    expect(dialog.className).toContain('overflow-x-hidden');
    expect(dialog.className).toMatch(/max-w-\[100vw\]/);
  });
});

describe('takeoff list + wizard overflow at 390 and 1440 (he-IL RTL)', () => {
  beforeEach(() => {
    resetTakeoffMockStore('default');
  });

  it.each(VIEWPORTS)('list stacks Hebrew actions and keeps min-w-0 overflow-x-hidden at %ipx', async (width) => {
    const api = createMockTakeoffApi('default');
    render(
      wrap(
        <TakeoffApiProvider api={api}>
          <TakeoffAnalysesList projectId={DEMO_PROJECT_ID} basePath="/projects/x/takeoff" uploadApiBase="/api/takeoff/upload" />
        </TakeoffApiProvider>,
        width,
      ),
    );

    const list = await screen.findByTestId('takeoff-analyses-list');
    expect(hasLayoutContainment(list.className)).toBe(true);
    expect(list.closest('[dir="rtl"]')).toBeTruthy();
    expect(screen.getByRole('heading', { name: heTakeoff.list.title })).toBeVisible();
    expect(screen.getByTestId('takeoff-new-analysis')).toHaveTextContent(heTakeoff.list.newAnalysis);
    expect(screen.getByTestId('takeoff-open-library-list')).toBeVisible();
    const actionRow = screen.getByTestId('takeoff-new-analysis').parentElement;
    expect(actionRow?.className).toContain('flex-col');
    expect(actionRow?.className).toContain('min-w-0');
  });

  it.each(VIEWPORTS)('wizard shell stays within 100vw with wrapping Hebrew footer at %ipx', (width) => {
    const api = createMockTakeoffApi('default');
    render(
      wrap(
        <TakeoffApiProvider api={api}>
          <TakeoffUploadWizard projectId={DEMO_PROJECT_ID} uploadApiBase="/api/takeoff" onClose={() => {}} onStarted={() => {}} />
        </TakeoffApiProvider>,
        width,
      ),
    );
    const dialog = screen.getByTestId('takeoff-upload-wizard');
    const shell = dialog.firstElementChild as HTMLElement;
    expect(hasLayoutContainment(shell.className)).toBe(true);
    expect(shell.className).toMatch(/max-w-\[min\(32rem,100vw\)\]/);
    expect(screen.getByRole('heading', { name: heTakeoff.upload.title })).toBeVisible();
    expect(screen.getByTestId('takeoff-start-analysis')).toHaveTextContent(heTakeoff.upload.analyze);
    const footer = screen.getByTestId('takeoff-start-analysis').closest('footer');
    expect(footer?.className).toContain('flex-wrap');
    expect(footer?.className).toContain('min-w-0');
  });

  it('TakeoffShell list path is RTL and overflow-x-hidden', async () => {
    render(wrap(<TakeoffShell projectId={DEMO_PROJECT_ID} surface="main" useMockApi mockFixture="default" />, 390));
    const list = await screen.findByTestId('takeoff-analyses-list');
    const shell = list.closest('[dir="rtl"]') as HTMLElement | null;
    expect(shell).toBeTruthy();
    expect(shell!.className).toContain('overflow-x-hidden');
    expect(hasLayoutContainment(shell!.className)).toBe(true);
  });
});

describe('takeoff current / V9 / V10 overflow chrome (engine family)', () => {
  beforeEach(() => {
    resetTakeoffMockStore('default');
  });

  it('takeoff routes stay engine: no V9/V10 structural template or landmark', () => {
    expect(classifyDesignHref(TAKEOFF_HREF)).toBe('engine');
    expect(classifyDesignHref(`/he-IL/employee/projects/${DEMO_PROJECT_ID}/takeoff`)).toBe('engine');
    expect(classifyDesignHref(`/he-IL/contractor/projects/${DEMO_PROJECT_ID}/takeoff`)).toBe('engine');
    expect(familyUsesStructuralTemplate('engine')).toBe(false);
    expect(familyBodyLandmark('engine', 'v9')).toBeUndefined();
    expect(familyBodyLandmark('engine', 'v10')).toBeUndefined();
  });

  it.each(DESIGNS)('%s wrap does not inject family chrome and keeps list overflow containment', async (design) => {
    const api = createMockTakeoffApi('default');
    const { container } = render(
      wrap(
        <TakeoffApiProvider api={api}>
          <TakeoffAnalysesList projectId={DEMO_PROJECT_ID} basePath="/projects/x/takeoff" uploadApiBase="/api/takeoff/upload" />
        </TakeoffApiProvider>,
        390,
        design,
      ),
    );

    await waitFor(() => expect(screen.getByTestId('takeoff-analyses-list')).toBeTruthy());
    expect(container.querySelector('[data-pf-design-variant]')).toHaveAttribute('data-pf-design-variant', design);
    expect(container.querySelector('[data-pf-design-family="engine"]')).toBeTruthy();
    expect(container.querySelector('[data-pf-design-landmark="v9-family"]')).toBeNull();
    expect(container.querySelector('[data-pf-design-landmark="v10-family"]')).toBeNull();
    expect(hasLayoutContainment(screen.getByTestId('takeoff-analyses-list').className)).toBe(true);
    expect(screen.getByRole('heading', { name: heTakeoff.list.title })).toBeVisible();
  });

  it('workspace 1440 tokens stay overflow-x-hidden (lg height, not page-wide x-scroll)', { timeout: 15_000 }, async () => {
    resetTakeoffMockStore('real7155');
    const api = createMockTakeoffApi('real7155');
    const { container } = render(
      wrap(
        <TakeoffApiProvider api={api}>
          <TakeoffWorkspace analysisId={REAL7155_ANALYSIS_ID} projectId={DEMO_PROJECT_ID} />
        </TakeoffApiProvider>,
        1440,
        'v9',
      ),
    );
    await screen.findAllByTestId('takeoff-detection-row', undefined, { timeout: 15_000 });
    const workspaceRoot = screen.getByTestId('takeoff-workspace-root');
    expect(workspaceRoot.className).toContain('lg:h-[calc(100dvh-8rem)]');
    expect(screen.getByTestId('takeoff-plan-pane').className).toContain('max-lg:h-[70dvh]');
    expect(screen.getByTestId('takeoff-plan-pane').className).not.toContain('32rem');
    expect(workspaceRoot.className).toContain('overflow-x-hidden');
    expect(container.querySelector('[data-pf-design-landmark="v9-family"]')).toBeNull();
  });

  it('professional-tools fillParent uses remaining parent height, not the project chrome calc', { timeout: 15_000 }, async () => {
    resetTakeoffMockStore('real7155');
    const api = createMockTakeoffApi('real7155');
    render(
      wrap(
        <TakeoffApiProvider api={api}>
          <TakeoffWorkspace analysisId={REAL7155_ANALYSIS_ID} projectId="external" fillParent />
        </TakeoffApiProvider>,
        1440,
      ),
    );
    await screen.findAllByTestId('takeoff-detection-row', undefined, { timeout: 15_000 });
    const root = screen.getByTestId('takeoff-workspace-root');
    expect(root.className).toContain('lg:h-full');
    expect(root.className).not.toContain('lg:h-[calc(100dvh-8rem)]');
  });
});
