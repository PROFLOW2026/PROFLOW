export const TAKEOFF_HELP_SECTION_FIELDS = [
  'purpose',
  'when',
  'how',
  'result',
  'caution',
  'example',
] as const;

export type TakeoffHelpSectionField = (typeof TAKEOFF_HELP_SECTION_FIELDS)[number];

export const TAKEOFF_HELP_TOPICS = {
  start: ['what', 'howStart', 'projectVsTools', 'whenPath', 'casual'],
  files: ['mainFile', 'formats', 'folderZip', 'pickPlan', 'xrefFiles', 'noPdfNeeded', 'explicitMerge'],
  tools: ['noProject', 'localFiles', 'viewVsTakeoff', 'sessionTtl', 'whatSaved', 'exportBeforeEnd', 'reattach', 'hostXref'],
  workspace: ['hostXref', 'identify', 'review', 'approve', 'export'],
  exceptions: ['kinds', 'beforeApprove', 'infoOnly', 'uncertain', 'floorUnassigned', 'completeness'],
  sheets: [
    'sheetVsFloor',
    'modelLayout',
    'assignFloor',
    'typicalMultiplier',
    'doubleCount',
    'linearDetect',
    'classifyLinear',
    'scale',
    'lengthBoq',
    'noDoublePath',
  ],
  library: [
    'what',
    'why',
    'import',
    'classifyVerify',
    'proposedVsVerified',
    'futurePlans',
    'changedBlock',
    'updateClass',
    'quality',
    'planVsOffice',
    'autoVsHuman',
  ],
  catalog: ['what', 'createEdit', 'useInReview'],
  template: ['purpose', 'create', 'use', 'chapters', 'mapAccessories', 'consistency', 'updateVsApproved'],
  revisions: ['updatedPlan', 'compare', 'addedRemoved', 'previousApprovals', 'qtyChange'],
} as const;

export type TakeoffHelpTopic = keyof typeof TAKEOFF_HELP_TOPICS;
