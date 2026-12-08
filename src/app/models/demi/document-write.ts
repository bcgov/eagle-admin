/** Ids a document row carries, legacy (`_id`, `project`) or native (`eagleId`, `projectEagleId`). */
export interface DocumentWriteIds {
  _id?: string | null;
  project?: string | null;
  eagleId?: string | null;
  projectEagleId?: string | null;
}

/** Parent project id of a document row, legacy `project` first, else native `projectEagleId`. Fills `project` in `legacyDocumentRow`; null when the row has neither. */
export function eagleWriteProjectId(row: DocumentWriteIds): string | null {
  return row.project || row.projectEagleId || null;
}
