export const sources = { global: "IIA Global", erp: "EMiCros ERP", legacy: "Hostalite" } as const;
export type Source = keyof typeof sources;
export type Decision = "ready" | "existing" | "held";

export interface Member {
  source: Source;
  sourceId: string;
  globalId: string;
  name: string;
  status: string;
}

export interface ImportRow extends Member {
  row: number;
  decision: Decision;
  issues: string[];
}

export const issueLabels: Record<string, string> = {
  missing_source_record_id: "Missing source record ID",
  missing_global_member_id: "Missing Global ID",
  repeated_source_record_id: "Source ID repeated in this file",
  repeated_global_member_id: "Global ID repeated in this file",
  long_source_record_id: "Source ID exceeds 150 characters",
  long_global_member_id: "Global ID exceeds 150 characters",
  long_full_name: "Name exceeds 250 characters",
  unmapped_member_status: "Status needs mapping",
  source_conflict: "Source record differs from the register",
  global_conflict: "Global ID is linked to another record",
  index_conflict: "Existing identity link needs review",
};
export interface Totals { imported: number; existing: number; held: number }
export function countDecisions(rows: ImportRow[]) {
  const counts = { ready: 0, existing: 0, held: 0 };
  for (const row of rows) counts[row.decision]++;
  return counts;
}
