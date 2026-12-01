import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import heTakeoff from '@/locales/he-IL/takeoff.json';
import heCommon from '@/locales/he-IL/common.json';
import { TakeoffApiProvider } from '@/modules/electrical-takeoff/ui/api-provider';
import {
  DEMO_PROJECT_ID,
  createMockTakeoffApi,
  resetTakeoffMockStore,
} from '@/modules/electrical-takeoff/ui/mock-api';
import { TakeoffLibraryDialog } from '@/modules/electrical-takeoff/ui/takeoff-workspace-panels';
import { TakeoffAnalysesList } from '@/modules/electrical-takeoff/ui/takeoff-analyses-list';

function wrap(ui: ReactNode) {
  return (
    <NextIntlClientProvider locale="he-IL" messages={{ takeoff: heTakeoff, common: heCommon }}>
      <div dir="rtl" className="flex max-w-[390px] min-w-0 flex-col overflow-x-hidden">
        {ui}
      </div>
    </NextIntlClientProvider>
  );
}

describe('takeoff office library shell', () => {
  beforeEach(() => {
    resetTakeoffMockStore('default');
  });

  it('shows proposed catalog rows from listLibrary', async () => {
    const api = createMockTakeoffApi('default');
    const proposed = {
      id: 'lib-proposed-1',
      plannerKey: 'planner-demo',
      signatureKind: 'dwg-block' as const,
      signature: 'block:demo',
      geometryHash: 'block:*geom:cccccccccccccccc',
      typeKey: 'unknown.unclassified',
      label: 'בלוק לדוגמה',
      verificationStatus: 'proposed' as const,
    };
    vi.spyOn(api, 'listLibrary').mockResolvedValue([proposed]);
    render(
      wrap(
        <TakeoffApiProvider api={api}>
          <TakeoffLibraryDialog plannerKey="planner-demo" open onClose={() => {}} canManageLibrary />
        </TakeoffApiProvider>,
      ),
    );
    await waitFor(() => expect(screen.getAllByText('בלוק לדוגמה').length).toBeGreaterThan(0));
    expect(screen.getByText(heTakeoff.library.statusProposed)).toBeInTheDocument();
    expect(screen.queryByText(heTakeoff.library.officeEmptyBody)).toBeNull();
  });

  it('renders shell, search fields, and Hebrew empty state', () => {
    const api = createMockTakeoffApi('default');
    render(
      wrap(
        <TakeoffApiProvider api={api}>
          <TakeoffLibraryDialog plannerKey="planner-demo" open onClose={() => {}} canManageLibrary />
        </TakeoffApiProvider>,
      ),
    );

    expect(screen.getByTestId('takeoff-office-library-shell')).toBeInTheDocument();
    expect(screen.getByTestId('takeoff-library-search')).toBeInTheDocument();
    expect(screen.getByTestId('takeoff-office-library-search')).toBeInTheDocument();
    expect(screen.getByText(heTakeoff.library.officeEmptyTitle)).toBeInTheDocument();
    expect(screen.getByText(heTakeoff.library.officeEmptyBody)).toBeInTheDocument();
    expect(screen.getByTestId('takeoff-office-library-import')).toBeInTheDocument();
    expect(screen.getByTestId('takeoff-office-library-type')).toBeInTheDocument();
    expect(screen.getByTestId('takeoff-office-library-assign')).toBeInTheDocument();
    expect(screen.getByTestId('takeoff-office-library-file')).toBeInTheDocument();
  });

  it('blocks verify until selected proposed rows have a catalog type', async () => {
    const api = createMockTakeoffApi('default');
    const proposed = {
      id: 'lib-proposed-1',
      plannerKey: 'planner-demo',
      signatureKind: 'dwg-block' as const,
      signature: 'block:demo',
      geometryHash: 'block:*geom:cccccccccccccccc',
      typeKey: 'unknown.unclassified',
      label: 'בלוק לדוגמה',
      verificationStatus: 'proposed' as const,
    };
    vi.spyOn(api, 'listLibrary').mockResolvedValue([proposed]);
    render(
      wrap(
        <TakeoffApiProvider api={api}>
          <TakeoffLibraryDialog plannerKey="planner-demo" open onClose={() => {}} canManageLibrary />
        </TakeoffApiProvider>,
      ),
    );
    await waitFor(() => expect(screen.getAllByText('בלוק לדוגמה').length).toBeGreaterThan(0));
    fireEvent.click(screen.getByLabelText('בלוק לדוגמה'));
    expect(screen.getByTestId('takeoff-office-library-verify')).toBeDisabled();
    expect(screen.getByTestId('takeoff-office-library-verify-blocked')).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('takeoff-office-library-type'), { target: { value: 'power.socket.single' } });
    expect(screen.getByTestId('takeoff-office-library-assign')).not.toBeDisabled();
  });

  it('calls bulkVerifyLibrary with the selected classified id', async () => {
    const api = createMockTakeoffApi('default');
    const classified = {
      id: 'lib-classified-1',
      plannerKey: 'planner-demo',
      signatureKind: 'dwg-block' as const,
      signature: 'block:demo',
      geometryHash: 'block:*geom:cccccccccccccccc',
      typeKey: 'light.decorative',
      label: 'מנורה דקורטיבית',
      verificationStatus: 'proposed' as const,
    };
    vi.spyOn(api, 'listLibrary').mockResolvedValue([classified]);
    const verify = vi.spyOn(api, 'bulkVerifyLibrary').mockResolvedValue({ verifiedCount: 1 });
    render(
      wrap(
        <TakeoffApiProvider api={api}>
          <TakeoffLibraryDialog plannerKey="planner-demo" open onClose={() => {}} canManageLibrary />
        </TakeoffApiProvider>,
      ),
    );
    await waitFor(() => expect(screen.getAllByText('מנורה דקורטיבית').length).toBeGreaterThan(0));
    fireEvent.click(screen.getByTestId('takeoff-office-library-select-lib-classified-1'));
    const verifyBtn = screen.getByTestId('takeoff-office-library-verify');
    expect(verifyBtn).not.toBeDisabled();
    fireEvent.click(verifyBtn);
    await waitFor(() => expect(verify).toHaveBeenCalledWith(['lib-classified-1']));
  });

  it('keeps selection and verifies after catalog assign reload', async () => {
    const api = createMockTakeoffApi('default');
    let rows = [
      {
        id: 'lib-assign-then-verify',
        plannerKey: 'planner-demo',
        signatureKind: 'dwg-block' as const,
        signature: 'block:demo',
        geometryHash: 'block:*geom:cccccccccccccccc',
        typeKey: 'unknown.unclassified',
        label: 'בלוק לשיוך',
        verificationStatus: 'proposed' as const,
      },
    ];
    vi.spyOn(api, 'listLibrary').mockImplementation(async () => rows);
    vi.spyOn(api, 'assignLibraryTypes').mockImplementation(async (ids, typeKey) => {
      rows = rows.map((row) => (ids.includes(row.id) ? { ...row, typeKey } : row));
      return { assignedCount: 1 };
    });
    const verify = vi.spyOn(api, 'bulkVerifyLibrary').mockResolvedValue({ verifiedCount: 1 });
    render(
      wrap(
        <TakeoffApiProvider api={api}>
          <TakeoffLibraryDialog plannerKey="planner-demo" open onClose={() => {}} canManageLibrary />
        </TakeoffApiProvider>,
      ),
    );
    await waitFor(() => expect(screen.getAllByText('בלוק לשיוך').length).toBeGreaterThan(0));
    fireEvent.click(screen.getByTestId('takeoff-office-library-select-lib-assign-then-verify'));
    fireEvent.change(screen.getByTestId('takeoff-office-library-type'), { target: { value: 'power.socket.single' } });
    fireEvent.click(screen.getByTestId('takeoff-office-library-assign'));
    await waitFor(() => expect(screen.getByTestId('takeoff-office-library-verify')).not.toBeDisabled());
    fireEvent.click(screen.getByTestId('takeoff-office-library-verify'));
    await waitFor(() => expect(verify).toHaveBeenCalledWith(['lib-assign-then-verify']));
  });

  it('shows office empty-search copy when the catalog search has no matches', () => {
    const api = createMockTakeoffApi('default');
    render(
      wrap(
        <TakeoffApiProvider api={api}>
          <TakeoffLibraryDialog plannerKey="planner-demo" open onClose={() => {}} />
        </TakeoffApiProvider>,
      ),
    );

    fireEvent.change(screen.getByTestId('takeoff-office-library-search'), { target: { value: 'בלוק' } });
    expect(screen.getByText(heTakeoff.library.officeEmptySearch)).toBeInTheDocument();
  });

  it('opens from the analyses list without entering a workspace', async () => {
    const api = createMockTakeoffApi('default');
    render(
      wrap(
        <TakeoffApiProvider api={api}>
          <TakeoffAnalysesList projectId={DEMO_PROJECT_ID} basePath="/projects/x/takeoff" uploadApiBase="/api/takeoff/upload" />
        </TakeoffApiProvider>,
      ),
    );

    await waitFor(() => expect(screen.queryByText(heTakeoff.common.loading)).toBeNull());
    fireEvent.click(screen.getByTestId('takeoff-open-library-list'));
    await waitFor(() => expect(screen.getByTestId('takeoff-office-library-shell')).toBeInTheDocument());
  });

  it('opens the upload wizard from ניתוח חדש', async () => {
    const api = createMockTakeoffApi('default');
    render(
      wrap(
        <TakeoffApiProvider api={api}>
          <TakeoffAnalysesList projectId={DEMO_PROJECT_ID} basePath="/projects/x/takeoff" uploadApiBase="/api/takeoff/upload" />
        </TakeoffApiProvider>,
      ),
    );

    await waitFor(() => expect(screen.queryByText(heTakeoff.common.loading)).toBeNull());
    fireEvent.click(screen.getByTestId('takeoff-new-analysis'));
    expect(screen.getByTestId('takeoff-upload-wizard')).toBeInTheDocument();
    expect(screen.getByTestId('takeoff-planner-key')).toBeInTheDocument();
  });

  it('opens the upload wizard from initialDialog=new without a click', async () => {
    const api = createMockTakeoffApi('default');
    render(
      wrap(
        <TakeoffApiProvider api={api}>
          <TakeoffAnalysesList
            projectId={DEMO_PROJECT_ID}
            basePath="/projects/x/takeoff"
            uploadApiBase="/api/takeoff/upload"
            initialDialog="new"
          />
        </TakeoffApiProvider>,
      ),
    );

    expect(screen.getByTestId('takeoff-upload-wizard')).toBeInTheDocument();
    expect(screen.getByTestId('takeoff-planner-key')).toBeInTheDocument();
  });

  it('lists a DWG after the hidden file input changes', async () => {
    const api = createMockTakeoffApi('default');
    render(
      wrap(
        <TakeoffApiProvider api={api}>
          <TakeoffAnalysesList
            projectId={DEMO_PROJECT_ID}
            basePath="/projects/x/takeoff"
            uploadApiBase="/api/takeoff/upload"
            initialDialog="new"
          />
        </TakeoffApiProvider>,
      ),
    );

    const dwg = new File([new Uint8Array([1, 2, 3, 4])], '3096-EL.dwg', { type: 'application/octet-stream' });
    fireEvent.change(screen.getByTestId('takeoff-upload-input'), { target: { files: [dwg] } });
    expect(screen.getByTestId('takeoff-pending-file')).toHaveTextContent('3096-EL.dwg');
  });
});