import { describe, expect, it } from 'vitest';

import {
  applyAutoConfirmPlan,
  planAutoConfirmEdits,
} from '@/modules/electrical-takeoff/application/auto-confirm';
import type { EffectiveDetection } from '@/modules/electrical-takeoff/domain/contracts';
import { applyEdits } from '@/modules/electrical-takeoff/domain/edits';
import type { EligibilityContext } from '@/modules/electrical-takeoff/domain/eligibility';
import { effFromWorker, workerDet } from '../domain/fixtures';

const HASH = 'block:*geom:aaaaaaaaaaaaaaaa';
const ENTRY = '11111111-1111-4111-8111-111111111111';
const OTHER_ENTRY = '22222222-2222-4222-8222-222222222222';
const VERSION = 'office-lib-4';

function ready(extra?: Partial<EffectiveDetection>): EffectiveDetection {
  return effFromWorker(
    workerDet({
      id: 'd1',
      sheetKey: 'p1',
      source: 'dwg',
      typeKey: 'power.socket.single',
      classifiedBy: 'library',
      confidence: 'none',
    }),
    {
      classifiedBy: 'library',
      typeKey: 'power.socket.single',
      confidence: 'none',
      geometryHash: HASH,
      attrPresence: 'not_applicable',
      dynamicPresence: 'not_applicable',
      innerLeafCount: 1,
      installStatus: 'new',
      paperSpace: false,
      status: 'suggested',
      reasons: [],
      ...extra,
    },
  );
}

function ctx(extra?: Partial<EligibilityContext>): EligibilityContext {
  return {
    libraryVerified: true,
    libraryGeometryHash: HASH,
    officeKnown: true,
    officeSplitRuleVerified: false,
    conversionIntegrity: 'ok',
    sheetAnalyzedFull: true,
    ...extra,
  };
}

function plan(
  detections: readonly EffectiveDetection[],
  context: EligibilityContext = ctx(),
  libraryEntryIdByDetectionId?: Record<string, string>,
) {
  return planAutoConfirmEdits({
    detections,
    eligibilityResults: detections.map((detection) => ({ detectionId: detection.id, context })),
    knowledgeVersion: VERSION,
    ...(libraryEntryIdByDetectionId ? { libraryEntryIdByDetectionId } : {}),
  });
}

describe('planAutoConfirmEdits', () => {
  it('writes a system confirm for eligible suggested detections', () => {
    const edits = planAutoConfirmEdits({
      detections: [ready({ id: 'd2' }), ready({ id: 'd1' })],
      eligibilityResults: [
        { detectionId: 'd1', context: ctx() },
        { detectionId: 'd2', context: ctx() },
      ],
      knowledgeVersion: VERSION,
      libraryEntryIdByDetectionId: { d1: ENTRY, d2: ENTRY },
    });

    expect(edits).toEqual([
      {
        op: 'confirm',
        detectionIds: ['d1', 'd2'],
        actorType: 'system',
        knowledgeVersion: VERSION,
        libraryEntryId: ENTRY,
      },
    ]);
    expect(edits[0]).not.toHaveProperty('overrideUnconfirm');

    const system = edits[0];
    if (!system || system.op !== 'confirm') throw new Error('expected a confirm edit');
    const confirmed = applyEdits([workerDet({ id: 'd1', sheetKey: 'p1' })], [system]);
    expect(confirmed.find((row) => row.id === 'd1')?.status).toBe('confirmed');

    const sticky = applyEdits(
      [workerDet({ id: 'd1', sheetKey: 'p1' })],
      [{ op: 'unconfirm', detectionIds: ['d1'] }, system],
    );
    expect(sticky.find((row) => row.id === 'd1')?.status).toBe('suggested');
    expect(sticky.find((row) => row.id === 'd1')?.reasons.includes('user_unconfirmed')).toBe(true);
  });

  it('splits confirms when library entries differ and omits an unknown entry', () => {
    const edits = planAutoConfirmEdits({
      detections: [ready({ id: 'd2' }), ready({ id: 'd1' }), ready({ id: 'd3' })],
      eligibilityResults: [
        { detectionId: 'd1', context: ctx() },
        { detectionId: 'd2', context: ctx() },
        { detectionId: 'd3', context: ctx() },
      ],
      knowledgeVersion: VERSION,
      libraryEntryIdByDetectionId: new Map<string, string>([
        ['d1', ENTRY],
        ['d2', OTHER_ENTRY],
      ]),
    });

    expect(edits).toEqual([
      {
        op: 'confirm',
        detectionIds: ['d1'],
        actorType: 'system',
        knowledgeVersion: VERSION,
        libraryEntryId: ENTRY,
      },
      {
        op: 'confirm',
        detectionIds: ['d2'],
        actorType: 'system',
        knowledgeVersion: VERSION,
        libraryEntryId: OTHER_ENTRY,
      },
      {
        op: 'confirm',
        detectionIds: ['d3'],
        actorType: 'system',
        knowledgeVersion: VERSION,
      },
    ]);
  });

  it('does not system-confirm a sticky user unconfirm', () => {
    expect(plan([ready({ reasons: ['user_unconfirmed'] })], ctx(), { d1: ENTRY })).toEqual([]);
  });

  it('does not write a second confirm for a detection that is already confirmed', () => {
    expect(plan([ready({ status: 'confirmed' })], ctx(), { d1: ENTRY })).toEqual([]);
  });

  it('returns no edits when nothing is eligible', () => {
    expect(
      planAutoConfirmEdits({
        detections: [],
        eligibilityResults: [],
        knowledgeVersion: VERSION,
      }),
    ).toEqual([]);
    expect(
      planAutoConfirmEdits({
        detections: [ready()],
        eligibilityResults: [],
        knowledgeVersion: VERSION,
      }),
    ).toEqual([]);
    expect(planAutoConfirmEdits({
      detections: [ready()],
      eligibilityResults: [{ detectionId: 'd1', context: ctx() }],
      knowledgeVersion: '   ',
    })).toEqual([]);
  });

  it('does not confirm a high-confidence detection that is not library-verified', () => {
    const detection = ready({ confidence: 'high', classifiedBy: 'library' });
    expect(plan([detection], ctx({ libraryVerified: false }), { d1: ENTRY })).toEqual([]);
    expect(
      plan([ready({ confidence: 'high', classifiedBy: 'legend_text', geometryHash: undefined })]),
    ).toEqual([]);
  });

  it('does not confirm through xref, duplicate, exploded, lossy, unknown conversion, or unknown install', () => {
    expect(plan([ready({ reasons: ['xref_missing'] })])).toEqual([]);
    expect(plan([ready({ reasons: ['possible_duplicate'] })])).toEqual([]);
    expect(plan([ready({ reasons: ['possible_exploded_symbol'] })])).toEqual([]);
    expect(plan([ready({ reasons: ['possible_detail_duplicate'] })])).toEqual([]);
    expect(plan([ready({ installStatus: undefined })])).toEqual([]);
    expect(plan([ready({ installStatus: 'unknown', reasons: ['install_unknown'] })])).toEqual([]);
    expect(plan([ready()], ctx({ conversionIntegrity: 'lossy' }))).toEqual([]);
    expect(plan([ready()], ctx({ conversionIntegrity: 'unknown' }))).toEqual([]);
    expect(plan([ready()], ctx({ conversionIntegrity: null }))).toEqual([]);
  });
});

describe('applyAutoConfirmPlan', () => {
  const input = {
    detections: [ready()],
    eligibilityResults: [{ detectionId: 'd1', context: ctx() }],
    knowledgeVersion: VERSION,
    libraryEntryIdByDetectionId: { d1: ENTRY },
  };

  it('returns no edits unless the write gate is on', () => {
    expect(applyAutoConfirmPlan({ ...input, env: { NODE_ENV: 'test' } })).toEqual([]);
    expect(
      applyAutoConfirmPlan({
        ...input,
        env: { NODE_ENV: 'test', TAKEOFF_AUTO_CONFIRM: '1' },
        fullCheckMode: true,
      }),
    ).toEqual([]);
    expect(
      applyAutoConfirmPlan({
        ...input,
        env: { NODE_ENV: 'production', TAKEOFF_AUTO_CONFIRM: '1' },
      }),
    ).toEqual([]);
    expect(
      applyAutoConfirmPlan({
        ...input,
        env: { NODE_ENV: 'test', TAKEOFF_AUTO_CONFIRM: '1' },
        vercelEnv: 'production',
      }),
    ).toEqual([]);

    expect(
      applyAutoConfirmPlan({
        ...input,
        env: { NODE_ENV: 'test', TAKEOFF_AUTO_CONFIRM: '1' },
        fullCheckMode: false,
        vercelEnv: 'preview',
      }),
    ).toEqual([
      {
        op: 'confirm',
        detectionIds: ['d1'],
        actorType: 'system',
        knowledgeVersion: VERSION,
        libraryEntryId: ENTRY,
      },
    ]);
  });
});
