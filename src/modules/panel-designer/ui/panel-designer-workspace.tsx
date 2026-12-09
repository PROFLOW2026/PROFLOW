'use client';

import { useEffect, useState } from 'react';
import { duplicatePanelDocument } from '../domain/cabinet';
import type { PanelDocument } from '../domain/types';
import type { PanelBoardSummary } from '../application/boards';
import {
  exportPanelExcelAction,
  exportPanelPdfAction,
  listPanelBoardsAction,
  listPanelProjectsAction,
  loadPanelBoardAction,
  savePanelBoardAction,
} from '../application/actions';
import { PanelDesignerScreen } from './panel-designer-screen';
import { PanelHome } from './panel-home';

function openBinaryFile(base64: string, name: string, type: string) {
  const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  URL.revokeObjectURL(url);
}

export function PanelDesignerWorkspace({ companyName = 'הארגון' }: { companyName?: string }) {
  const [boards, setBoards] = useState<PanelBoardSummary[]>([]);
  const [projects, setProjects] = useState<{ id: string; name: string }[]>([]);
  const [document, setDocument] = useState<PanelDocument | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [persisted, setPersisted] = useState(false);

  async function refresh() {
    const listed = await listPanelBoardsAction();
    if (listed.ok) setBoards(listed.value);
    else setNotice(listed.message);
  }

  useEffect(() => {
    void listPanelBoardsAction().then((listed) => {
      if (listed.ok) setBoards(listed.value);
      else setNotice(listed.message);
    });
    void listPanelProjectsAction().then((result) => {
      if (result.ok) setProjects(result.value);
    });
  }, []);

  async function save(next: PanelDocument): Promise<string | null> {
    const result = await savePanelBoardAction(next);
    if (!result.ok) return result.message;
    setPersisted(true);
    await refresh();
    return 'הלוח נשמר';
  }

  return document ? (
    <PanelDesignerScreen
      key={document.id}
      initial={document}
      onBack={() => {
        setDocument(null);
        setPersisted(false);
        void refresh();
      }}
      persistedInitially={persisted}
      companyName={companyName}
      onSave={save}
      onExportPdf={async (current, kind) => {
        const result = await exportPanelPdfAction(current, kind);
        if (!result.ok) return result.message;
        openBinaryFile(result.value, `${current.name}-${kind}.pdf`, 'application/pdf');
        return 'ה־PDF ירד';
      }}
      onExportExcel={async (current) => {
        const result = await exportPanelExcelAction(current);
        if (!result.ok) return result.message;
        openBinaryFile(result.value, `${current.name}-boq.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        return 'קובץ האקסל ירד';
      }}
    />
  ) : (
    <PanelHome
      boards={boards}
      projects={projects}
      notice={notice}
      onOpen={(id) => {
        void loadPanelBoardAction(id).then((result) => {
          if (!result.ok || !result.value) {
            setNotice(result.ok ? 'הלוח לא נמצא' : result.message);
            return;
          }
          setPersisted(true);
          setDocument(result.value);
        });
      }}
      onCreate={(next) => {
        setPersisted(false);
        setDocument(next);
      }}
      onDuplicate={(id) => {
        void loadPanelBoardAction(id).then(async (result) => {
          if (!result.ok || !result.value) return;
          const copy = duplicatePanelDocument(result.value);
          const saved = await savePanelBoardAction(copy);
          setNotice(saved.ok ? 'הלוח שוכפל' : saved.message);
          if (saved.ok) await refresh();
        });
      }}
      onRename={(id, name) => {
        void loadPanelBoardAction(id).then(async (result) => {
          if (!result.ok || !result.value) return;
          const renamed = { ...result.value, name, boards: result.value.boards.map((board, index) => index === 0 ? { ...board, name } : board) };
          const saved = await savePanelBoardAction(renamed);
          setNotice(saved.ok ? 'השם עודכן' : saved.message);
          if (saved.ok) await refresh();
        });
      }}
    />
  );
}
