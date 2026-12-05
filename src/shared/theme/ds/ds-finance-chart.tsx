'use client';

import type { DsPreference } from './resolve';

export interface DsFinanceChartPoint {
  readonly month: string;
  readonly collected: string;
  readonly recognized: string;
  readonly collectedLabel: string;
  readonly recognizedLabel: string;
}

function amount(value: string): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function monthLabel(month: string): string {
  return month.slice(5);
}

function Plot({
  points,
  className,
}: {
  points: readonly DsFinanceChartPoint[];
  className: string;
}) {
  const max = Math.max(
    1,
    ...points.flatMap((point) => [amount(point.collected), amount(point.recognized)]),
  );
  return (
    <div className={className} role="img" aria-label="גבייה מול עלות מוכרת">
      {points.map((point) => (
        <div key={point.month} className="pf-ds-fin-col">
          <span className="pf-ds-fin-bars">
            <i
              className="pf-ds-fin-bar pf-ds-fin-bar-collected"
              style={{ height: `${(amount(point.collected) / max) * 100}%` }}
            />
            <i
              className="pf-ds-fin-bar pf-ds-fin-bar-recognized"
              style={{ height: `${(amount(point.recognized) / max) * 100}%` }}
            />
          </span>
          <span dir="ltr" className="pf-numeric">
            {monthLabel(point.month)}
          </span>
        </div>
      ))}
    </div>
  );
}

function Legend() {
  return (
    <p className="pf-ds-fin-legend">
      <span>
        <i className="pf-ds-fin-swatch pf-ds-fin-bar-collected" />
        גבייה
      </span>
      <span>
        <i className="pf-ds-fin-swatch pf-ds-fin-bar-recognized" />
        עלות מוכרת
      </span>
    </p>
  );
}

function Empty({ ds }: { ds: 'a' | 'b' | 'c' }) {
  return (
    <section data-pf-ds-chart={ds}>
      <p data-pf-ds-chart-empty="">אין תנועה חודשית להצגה.</p>
    </section>
  );
}

function ChartA({ points }: { points: readonly DsFinanceChartPoint[] }) {
  return (
    <section data-pf-ds-chart="a" className="pf-ds-fin-a">
      <header className="pf-ds-fin-a-head">
        <h2>תנועה חודשית</h2>
        <Legend />
      </header>
      <Plot points={points} className="pf-ds-fin-a-plot" />
    </section>
  );
}

function ChartB({ points }: { points: readonly DsFinanceChartPoint[] }) {
  return (
    <section data-pf-ds-chart="b" className="pf-ds-fin-b">
      <header className="pf-ds-fin-b-bar">
        <h2>תנועה חודשית</h2>
        <Legend />
      </header>
      <div className="pf-ds-fin-b-split">
        <Plot points={points} className="pf-ds-fin-b-plot" />
        <table className="pf-ds-fin-b-table">
          <thead>
            <tr>
              <th scope="col">חודש</th>
              <th scope="col">גבייה</th>
              <th scope="col">עלות מוכרת</th>
            </tr>
          </thead>
          <tbody>
            {points.map((point) => (
              <tr key={point.month}>
                <th scope="row" dir="ltr" className="pf-numeric">
                  {monthLabel(point.month)}
                </th>
                <td dir="ltr" className="pf-numeric">
                  {point.collectedLabel}
                </td>
                <td dir="ltr" className="pf-numeric">
                  {point.recognizedLabel}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function ChartC({ points }: { points: readonly DsFinanceChartPoint[] }) {
  const max = Math.max(
    1,
    ...points.flatMap((point) => [amount(point.collected), amount(point.recognized)]),
  );
  const width = Math.max(120, points.length * 28);
  return (
    <section data-pf-ds-chart="c" className="pf-ds-fin-c">
      <header className="pf-ds-fin-c-head">
        <h2>תנועה חודשית</h2>
        <Legend />
      </header>
      <svg
        className="pf-ds-fin-c-svg"
        viewBox={`0 0 ${width} 88`}
        role="img"
        aria-label="גבייה מול עלות מוכרת"
      >
        {points.map((point, index) => {
          const x = index * 28 + 6;
          const collectedH = (amount(point.collected) / max) * 64;
          const recognizedH = (amount(point.recognized) / max) * 64;
          return (
            <g key={point.month}>
              <rect
                className="pf-ds-fin-c-collected"
                x={x}
                y={72 - collectedH}
                width={6}
                height={Math.max(collectedH, 1)}
              />
              <rect
                className="pf-ds-fin-c-recognized"
                x={x + 8}
                y={72 - recognizedH}
                width={6}
                height={Math.max(recognizedH, 1)}
              />
              <text x={x + 7} y={84} textAnchor="middle">
                {monthLabel(point.month)}
              </text>
            </g>
          );
        })}
      </svg>
    </section>
  );
}

/** Charts for DS A/B/C only. Never mounted when the fourth axis is off. */
export function DsFinanceChart({
  ds,
  points,
}: {
  ds: DsPreference;
  points: readonly DsFinanceChartPoint[];
}) {
  if (ds !== 'a' && ds !== 'b' && ds !== 'c') return null;
  if (points.length === 0) return <Empty ds={ds} />;
  if (ds === 'a') return <ChartA points={points} />;
  if (ds === 'b') return <ChartB points={points} />;
  return <ChartC points={points} />;
}
