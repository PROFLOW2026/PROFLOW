import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TakeoffClientApi, TakeoffJobDto } from '@/modules/electrical-takeoff/domain/contracts';
import { TakeoffApiProvider } from '@/modules/electrical-takeoff/ui/api-provider';
import { TakeoffJobProgress } from '@/modules/electrical-takeoff/ui/takeoff-job-progress';
import { JOB_STALL_AT_100_MS } from '@/modules/electrical-takeoff/ui/takeoff-job-progress-logic';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: Record<string, string | number>) => {
    if (values) return `${key}:${JSON.stringify(values)}`;
    return key;
  },
}));

function makeApi(
  sequence: () => TakeoffJobDto | Promise<TakeoffJobDto>,
  cancelJob = vi.fn(),
): TakeoffClientApi {
  return {
    listAnalyses: vi.fn(),
    createAnalysis: vi.fn(),
    openUnifiedTakeoff: vi.fn(),
    assignAnalysisConsultant: vi.fn(),
    getLibraryRecovery: vi.fn(),
    saveLibraryCandidates: vi.fn(),
    listDesignOffices: vi.fn(),
    createDesignOffice: vi.fn(),
    renameDesignOffice: vi.fn(),
    setDefaultDesignOffice: vi.fn(),
    getAnalysisView: vi.fn(),
    beginFileUpload: vi.fn(),
    startAnalysis: vi.fn(),
    getJobProgress: vi.fn(async () => sequence()),
    cancelJob,
    applyEdits: vi.fn(),
    approveAnalysis: vi.fn(),
    reopenAnalysis: vi.fn(),
    listLibrary: vi.fn(),
    deleteLibraryEntry: vi.fn(),
    importOfficeLibrary: vi.fn(),
    assignLibraryTypes: vi.fn(),
    bulkVerifyLibrary: vi.fn(),
    listLibraryHistory: vi.fn(),
    listBoqTemplates: vi.fn(),
    saveBoqTemplate: vi.fn(),
    listRuleSets: vi.fn(),
    saveRuleSet: vi.fn(),
    setAnalysisRuleSet: vi.fn(),
    listCatalog: vi.fn(),
    saveCatalogType: vi.fn(),
    createCatalogType: vi.fn(),
    updateCatalogType: vi.fn(),
    archiveCatalogType: vi.fn(),
    requestExport: vi.fn(),
    exportExternalComparison: vi.fn(),
    exportRevisionReport: vi.fn(),
    getTakeoffInputCapabilities: vi.fn(),
    linkCloudFile: vi.fn(),
    purgeEphemeralTakeoff: vi.fn(),
    renameAnalysis: vi.fn(),
    archiveAnalysis: vi.fn(),
    restoreAnalysis: vi.fn(),
    deleteAnalysis: vi.fn(),
    listAnalysisApprovals: vi.fn(),
    compareApprovalBoq: vi.fn(),
  };
}

describe('TakeoffJobProgress', () => {
  beforeEach(() => {
    vi.useRealTimers();
  });

  function renderProgress(api: TakeoffClientApi) {
    const onDone = vi.fn();
    const onRetry = vi.fn();
    const onClose = vi.fn();
    render(
      <TakeoffApiProvider api={api}>
        <TakeoffJobProgress jobId="job-1" onDone={onDone} onRetry={onRetry} onClose={onClose} />
      </TakeoffApiProvider>,
    );
    return { onDone, onRetry, onClose };
  }

  it('stays on running at 100% until succeeded', async () => {
    const dto = (): TakeoffJobDto => ({
      id: 'job-1',
      status: 'running',
      stage: 'upload',
      percent: 100,
      message: null,
      startedAtIso: null,
      finishedAtIso: null,
      error: null,
    });
    const { onDone } = renderProgress(makeApi(dto));
    await waitFor(() => expect(screen.getByText('jobStage.upload')).toBeInTheDocument());
    expect(screen.getByText('progress.cancel')).toBeInTheDocument();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('calls onDone when status succeeded', async () => {
    const { onDone } = renderProgress(
      makeApi(() => ({
        id: 'job-1',
        status: 'succeeded',
        stage: 'done',
        percent: 100,
        message: null,
        startedAtIso: null,
        finishedAtIso: new Date().toISOString(),
        error: null,
      })),
    );
    await waitFor(() => expect(onDone).toHaveBeenCalled());
  });

  it('shows failed panel with retry and close', async () => {
    const onRetry = vi.fn();
    const onClose = vi.fn();
    render(
      <TakeoffApiProvider
        api={makeApi(() => ({
          id: 'job-1',
          status: 'failed',
          stage: 'done',
          percent: 100,
          message: null,
          startedAtIso: null,
          finishedAtIso: new Date().toISOString(),
          error: 'takeoff.ingest_failed',
        }))}
      >
        <TakeoffJobProgress jobId="job-1" onDone={vi.fn()} onRetry={onRetry} onClose={onClose} />
      </TakeoffApiProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('takeoff-job-failed')).toBeInTheDocument());
    screen.getByTestId('takeoff-job-retry').click();
    screen.getByTestId('takeoff-job-close').click();
    expect(onRetry).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('shows stall message after 120s at 100%', async () => {
    vi.useFakeTimers();
    const start = Date.now();
    vi.setSystemTime(start);
    let calls = 0;
    renderProgress(
      makeApi(() => {
        calls += 1;
        return {
          id: 'job-1',
          status: 'running',
          stage: 'done',
          percent: 100,
          message: null,
          startedAtIso: null,
          finishedAtIso: null,
          error: null,
        };
      }),
    );
    await vi.waitFor(() => expect(calls).toBeGreaterThan(0));
    vi.advanceTimersByTime(JOB_STALL_AT_100_MS + 6_000);
    await vi.waitFor(() => expect(screen.getByText('progress.stalledTitle')).toBeInTheDocument());
    vi.useRealTimers();
  });

  it('shows live percent, elapsed time and cancel during a long run', async () => {
    const started = new Date(Date.now() - 12_000).toISOString();
    const updated = new Date(Date.now() - 2_000).toISOString();
    renderProgress(
      makeApi(() => ({
        id: 'job-1',
        status: 'running',
        stage: 'extract',
        percent: 42,
        message: 'Sheet A',
        startedAtIso: started,
        finishedAtIso: null,
        updatedAtIso: updated,
        error: null,
      })),
    );
    await waitFor(() => expect(screen.getByTestId('takeoff-job-progress-bar')).toHaveAttribute('data-percent', '42'));
    expect(screen.getByTestId('takeoff-job-progress-bar')).toHaveAttribute('data-pulse', 'true');
    expect(screen.getByTestId('takeoff-job-elapsed')).toBeInTheDocument();
    expect(screen.getByTestId('takeoff-job-last-progress')).toBeInTheDocument();
    expect(screen.getByText('progress.cancel')).toBeInTheDocument();
  });

  it('uses an animated bar when the stage has no exact percent', async () => {
    renderProgress(
      makeApi(() => ({
        id: 'job-1',
        status: 'running',
        stage: 'extract',
        percent: 0,
        message: null,
        startedAtIso: new Date().toISOString(),
        finishedAtIso: null,
        updatedAtIso: new Date().toISOString(),
        error: null,
      })),
    );
    await waitFor(() =>
      expect(screen.getByTestId('takeoff-job-progress-bar')).toHaveAttribute('data-indeterminate', 'true'),
    );
    expect(screen.getByText('progress.indeterminate')).toBeInTheDocument();
  });

  it('reconnects after a dropped poll then keeps tracking', async () => {
    let n = 0;
    renderProgress(
      makeApi(() => {
        n += 1;
        if (n === 1) return Promise.reject(new Error('network'));
        return {
          id: 'job-1',
          status: 'running',
          stage: 'extract',
          percent: 11,
          message: 'Loading DXF',
          startedAtIso: new Date().toISOString(),
          finishedAtIso: null,
          updatedAtIso: new Date().toISOString(),
          error: null,
        };
      }),
    );
    await waitFor(() => expect(screen.getByTestId('takeoff-job-reconnecting')).toBeInTheDocument());
    await waitFor(() => expect(screen.getByTestId('takeoff-job-progress-bar')).toHaveAttribute('data-percent', '11'));
    expect(screen.queryByTestId('takeoff-job-reconnecting')).not.toBeInTheDocument();
  });
});