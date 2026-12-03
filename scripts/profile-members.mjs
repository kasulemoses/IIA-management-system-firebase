import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { readMemberRows } from "../src/features/members/csv.ts";
import { sources } from "../src/features/members/model.ts";

/**
 * Profiles a member export locally with the same rules as the import, without
 * touching any database. Prints counts per mapped status and, for each kind of
 * problem, the one-based data rows that have it.
 */
export function profileMembers(csv, source = "global") {
  const rows = readMemberRows(source, csv);
  const statusCounts = { unmapped: 0 };
  const exceptions = new Map();
  for (const row of rows) {
    if (row.issues.includes("unmapped_member_status")) statusCounts.unmapped++;
    else statusCounts[row.record.status] = (statusCounts[row.record.status] ?? 0) + 1;
    for (const issue of row.issues) exceptions.set(issue, [...(exceptions.get(issue) ?? []), row.row]);
  }
  return {
    total: rows.length,
    statusCounts,
    exceptions: [...exceptions].map(([issue, rowNumbers]) => ({ issue, rows: rowNumbers })),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [path, source = "global"] = process.argv.slice(2);
    if (!path) throw new Error("Supply an anonymised CSV path.");
    if (!Object.hasOwn(sources, source)) throw new Error("Unknown source.");
    console.log(JSON.stringify(profileMembers(readFileSync(path, "utf8"), source), null, 2));
  } catch (error) {
    console.error(`Unable to profile the CSV: ${error.message} Check the file path, CSV format and required headers.`);
    process.exitCode = 1;
  }
}
