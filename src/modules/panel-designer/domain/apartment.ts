import type { PanelDocument } from './types';
import { PANEL_SCHEMA_VERSION } from './types';

const CIRCUITS: readonly { id: string; name: string; amps: number; libraryItemId: string }[] = [
  { id: 'cir-1', name: 'תאורה כללית', amps: 10, libraryItemId: '1X10A' },
  { id: 'cir-2', name: 'תאורת חוץ', amps: 10, libraryItemId: '1X10A' },
  { id: 'cir-3', name: 'שקעים חדרים', amps: 16, libraryItemId: '1X16A' },
  { id: 'cir-4', name: 'שקעי מטבח', amps: 16, libraryItemId: '1X16A' },
  { id: 'cir-5', name: 'שקעי שירות', amps: 16, libraryItemId: '1X16A' },
  { id: 'cir-6', name: 'מזגן סלון', amps: 16, libraryItemId: '1X16A' },
  { id: 'cir-7', name: 'מזגן חדרים', amps: 20, libraryItemId: '1X16A' },
  { id: 'cir-8', name: 'דוד שמש', amps: 20, libraryItemId: '1X16A' },
  { id: 'cir-9', name: 'תנור', amps: 16, libraryItemId: '1X16A' },
  { id: 'cir-10', name: 'מדיח', amps: 16, libraryItemId: '1X16A' },
  { id: 'cir-11', name: 'מכונת כביסה', amps: 16, libraryItemId: '1X16A' },
  { id: 'cir-12', name: 'מעגל כללי', amps: 10, libraryItemId: '1X10A' },
];

/** A real apartment board: main, RCD, and twelve circuits. Widths stay estimated. */
export function apartmentBoardDocument(): PanelDocument {
  const breakers = CIRCUITS.map((circuit, index) => {
    const onFirstRail = index < 6;
    return {
      id: `dev-q${index + 1}`,
      libraryItemId: circuit.libraryItemId,
      tag: `Q${index + 1}`,
      sectionId: 'section-1',
      railId: onFirstRail ? 'rail-a' : 'rail-b',
      moduleIndex: onFirstRail ? 6 + index : index,
      widthModules: 1,
      widthSource: 'estimated' as const,
      poles: 1,
      rating: {
        amps: circuit.amps,
        curve: 'C',
        residualMa: null,
        kiloAmps: null,
        description: circuit.name,
      },
      circuitId: circuit.id,
    };
  });
  return {
    schemaVersion: PANEL_SCHEMA_VERSION,
    id: 'board-apartment',
    name: 'לוח דירה',
    sources: [{ id: 'src-grid', kind: 'grid', name: 'רשת' }],
    approvals: {},
    boards: [
      {
        id: 'panel-1',
        name: 'לוח דירה',
        kind: 'apartment',
        sections: [{ id: 'section-1', name: 'שדה 1', order: 0 }],
        rails: [
          { id: 'rail-a', sectionId: 'section-1', order: 0, modules: 12 },
          { id: 'rail-b', sectionId: 'section-1', order: 1, modules: 12 },
        ],
        busbars: [],
        circuits: CIRCUITS.map((circuit) => ({
          id: circuit.id,
          name: circuit.name,
          kind: 'power',
          description: '',
        })),
        devices: [
          {
            id: 'dev-main',
            libraryItemId: '3PBreaker',
            tag: 'Q0',
            sectionId: 'section-1',
            railId: 'rail-a',
            moduleIndex: 0,
            widthModules: 3,
            widthSource: 'estimated',
            poles: 3,
            rating: { amps: 40, curve: 'C', residualMa: null, kiloAmps: null, description: 'מפסק ראשי' },
            circuitId: null,
          },
          {
            id: 'dev-rcd',
            libraryItemId: '3PRCD',
            tag: 'QF1',
            sectionId: 'section-1',
            railId: 'rail-a',
            moduleIndex: 3,
            widthModules: 3,
            widthSource: 'estimated',
            poles: 3,
            rating: { amps: 40, curve: null, residualMa: 30, kiloAmps: null, description: 'מפסק מגן' },
            circuitId: null,
          },
          ...breakers,
        ],
        links: [
          { id: 'link-main', fromId: 'src-grid', fromKind: 'source', toDeviceId: 'dev-main', role: 'power' },
          { id: 'link-rcd', fromId: 'dev-main', fromKind: 'device', toDeviceId: 'dev-rcd', role: 'power' },
          ...breakers.map((device, index) => ({
            id: `link-q${index + 1}`,
            fromId: 'dev-rcd',
            fromKind: 'device' as const,
            toDeviceId: device.id,
            role: 'power' as const,
          })),
        ],
      },
    ],
  };
}
