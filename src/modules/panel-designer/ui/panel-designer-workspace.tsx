'use client';

import { PanelDesignerScreen } from './panel-designer-screen';
import { exportPanelPdfAction, savePanelBoardAction } from '../application/actions';
import type { PanelDocument } from '../domain/types';

function openPanelPdfFile(base64: string, name: string) {
  const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${name}.pdf`;
  anchor.click();
  URL.revokeObjectURL(url);
}

export function PanelDesignerWorkspace({ initial }: { initial?: PanelDocument }) {
  return (
    <PanelDesignerScreen
      initial={initial}
      onSave={async (document) => {
        const result = await savePanelBoardAction(document);
        return result.ok ? 'הלוח נשמר בארגון' : result.message;
      }}
      onExportPdf={async (document) => {
        const result = await exportPanelPdfAction(document);
        if (!result.ok) return result.message;
        openPanelPdfFile(result.value, document.name);
        return 'ה־PDF ירד';
      }}
    />
  );
}
