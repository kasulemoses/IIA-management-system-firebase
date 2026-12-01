import { parse } from "csv-parse/sync";
import { WorkflowError } from "../../lib/staff/error.ts";

const required = ["source_record_id", "global_member_id", "member_status"] as const;
export interface CsvRow {
  row: number;
  sourceId: string;
  globalId: string;
  status: string;
  name: string;
  issues: string[];
}

export function readMemberRows(csv: string): CsvRow[] {
  let records: string[][];
  try {
    records = parse(csv, { bom: true, trim: true, skip_empty_lines: true });
  } catch {
    throw new WorkflowError("The CSV is malformed. Check quoted fields and the number of columns.");
  }
  const headers = records.shift() ?? [];
  if (required.some(field => headers.filter(h => h === field).length !== 1) ||
      headers.filter(h => h === "full_name").length > 1) {
    throw new WorkflowError("Include one column each for source_record_id, global_member_id and member_status. full_name is optional.");
  }
  const rows = records.map((record, index) => {
    const field = (key: string) => record[headers.indexOf(key)]?.trim() ?? "";
    return {
      row: index + 1, sourceId: field("source_record_id"), globalId: field("global_member_id"),
      status: field("member_status").toLowerCase(), name: field("full_name"), issues: [] as string[],
    };
  });
  for (const [key, field] of [["sourceId", "source_record_id"], ["globalId", "global_member_id"]] as const) {
    const counts = new Map<string, number>();
    for (const row of rows) counts.set(row[key], (counts.get(row[key]) ?? 0) + 1);
    for (const row of rows) {
      if (!row[key]) row.issues.push("missing_" + field);
      else if (counts.get(row[key])! > 1) row.issues.push("repeated_" + field);
      if (row[key].length > 150) row.issues.push("long_" + field);
    }
  }
  for (const row of rows) {
    if (row.status !== "active" && row.status !== "inactive") row.issues.push("unmapped_member_status");
    if (row.name.length > 250) row.issues.push("long_full_name");
  }
  return rows;
}
