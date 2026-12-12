'use client';

import { useMemo } from 'react';
import { drawingContext, pageToSvg, singleLinePages } from '../domain/drawing';
import { chooseFrontPages } from '../domain/physical-draw';
import { feedTree } from '../domain/multi-board';
import { commitScheduleBuild, previewScheduleBuild, suggestEnlarge } from '../domain/schedule';
import type { PanelDocument } from '../domain/types';

/** In-memory build only. Nothing is saved until the user confirms. */
export function PanelBuildPreview({ document }: { document: PanelDocument }) {
  const view = useMemo(() => {
    const preview = previewScheduleBuild(document, 'initial');
    const suggestion = suggestEnlarge(document);
    const built = commitScheduleBuild(document, { mode: 'initial', allowPartial: false });
    const context = drawingContext('EXLFY');
    const source = built.ok ? built.document : null;
    return {
      preview,
      suggestion,
      built,
      front: source ? chooseFrontPages(source, context)[0] ?? null : null,
      sld: source ? singleLinePages(source, context)[0] ?? null : null,
      feeds: feedTree(document),
    };
  }, [document]);

  return (
    <div className="flex min-w-0 flex-col gap-2" data-testid="panel-build-preview">
      <p className="text-sm">
        נדרש {view.preview.modulesNeeded} מודולים, פנוי {view.preview.modulesFree}.
        הצעת ארון: {view.suggestion.rows} מסילות בכל שדה × {view.suggestion.modules} מודולים, {view.suggestion.fields} שדות.
        זו הצעת מקום גאומטרית, לא בדיקת חום, מרווחי בטיחות או התאמה לתקן.
      </p>
      {view.preview.feedGaps.length > 0 ? (
        <div className="text-xs">
          <p>לפני הבנייה חסרים קשרי הזנה. יצירה מלאה חסומה עד השלמת השיוך או אישור מפורש.</p>
          <ul>
            {view.preview.feedGaps.map((gap) => (
              <li key={`${gap.kind}:${gap.name}`}>{gap.name}: {gap.circuitNumbers.join(', ')}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {!view.built.ok ? <p className="text-sm">{view.built.message ?? 'הבנייה לא הושלמה. הלוח לא נשמר.'}</p> : null}
      <ul className="max-h-32 overflow-auto text-xs">
        {view.preview.rows.map((row) => <li key={row.circuitId}>{row.circuitNumber}: {row.message}</li>)}
      </ul>
      {view.feeds.length > 1 ? (
        <ul className="text-xs">
          {view.feeds.map((node) => {
            const parent = view.feeds.find((item) => item.id === node.fedFromBoardId);
            return <li key={node.id}>{node.name}: {parent ? `מוזן מ־${parent.name}` : 'בלי לוח מזין'}</li>;
          })}
        </ul>
      ) : null}
      <div className="grid gap-2 lg:grid-cols-2">
        {view.front ? <div className="max-h-80 overflow-auto rounded border border-[var(--pf-border)]" dangerouslySetInnerHTML={{ __html: pageToSvg(view.front) }} /> : null}
        {view.sld ? <div className="max-h-80 overflow-auto rounded border border-[var(--pf-border)]" dangerouslySetInnerHTML={{ __html: pageToSvg(view.sld) }} /> : null}
      </div>
    </div>
  );
}
