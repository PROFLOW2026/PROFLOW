/** Display-only: after a main plan is chosen, the folder file list starts collapsed. */
export function folderListOpenForPlan(planSelected: boolean): boolean {
  return !planSelected;
}

/** Inner scroll so a large folder cannot push the takeoff workspace off-screen. */
export const FOLDER_FILES_LIST_SCROLL_CLASS =
  'max-h-[min(40dvh,20rem)] overflow-x-hidden overflow-y-auto';
