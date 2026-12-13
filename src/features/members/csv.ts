import { parse } from "csv-parse/sync";
import { WorkflowError } from "../../lib/staff/error.ts";
import { checkMemberFields, type MemberFields, type MemberRecord, type Source } from "./model.ts";

/** Column names in the import file, and the member field each fills. */
export const memberColumns = {
  source_record_id: "sourceId",
  global_member_id: "globalId",
  member_status: "status",
  full_name: "name",
  email: "email",
  phone: "phone",
  organisation: "organisation",
  category: "category",
  paid_through: "paidThrough",
} as const satisfies Record<string, keyof MemberFields>;
const requiredColumns = ["source_record_id", "global_member_id", "member_status"] as const;

export interface CsvRow {
  row: number;
  fields: MemberFields;
  record: MemberRecord;
  issues: string[];
}

/**
 * Reads a member export. Rows are numbered from 1 after the header, as the
 * source owner sees them in a spreadsheet. Each row's problems are listed
 * rather than thrown, so one file shows everything that needs review.
 */
export function readMemberRows(source: Source, csv: string): CsvRow[] {
  let records: string[][];
  try {
    records = parse(csv, { bom: true, trim: true, skip_empty_lines: true, relax_column_count: false });
  } catch {
    throw new WorkflowError("The CSV is malformed. Check quoted fields and the number of columns.");
  }
  const headers = (records.shift() ?? []).map(h => h.toLowerCase());
  const repeated = headers.find((h, i) => headers.indexOf(h) !== i && Object.hasOwn(memberColumns, h));
  if (requiredColumns.some(c => !headers.includes(c)) || repeated) {
    throw new WorkflowError("Include one column each for source_record_id, global_member_id and member_status. " +
      "Optional columns: full_name, email, phone, organisation, category and paid_through.");
  }

  const rows = records.map((values, index) => {
    const fields = Object.fromEntries(Object.entries(memberColumns).map(([column, field]) => {
      const at = headers.indexOf(column);
      return [field, at === -1 ? "" : values[at] ?? ""];
    })) as unknown as MemberFields;
    const { record, issues } = checkMemberFields(source, fields, { requireGlobalId: true });
    return { row: index + 1, fields, record, issues };
  });

  // The same identity twice in one file needs a person to decide which row is right.
  const repeats: [string, (row: CsvRow) => string | null][] = [
    ["repeated_source_record_id", row => row.record.sourceId || null],
    ["repeated_global_member_id", row => row.record.globalId],
    ["repeated_email", row => row.record.email],
  ];
  for (const [issue, keyOf] of repeats) {
    const counts = new Map<string, number>();
    for (const row of rows) { const key = keyOf(row); if (key) counts.set(key, (counts.get(key) ?? 0) + 1); }
    for (const row of rows) { const key = keyOf(row); if (key && counts.get(key)! > 1) row.issues.push(issue); }
  }
  return rows;
}
