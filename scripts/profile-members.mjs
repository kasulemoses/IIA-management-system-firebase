import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parse } from "csv-parse/sync";

export function profileMembers(csv) {
  const rows = parse(csv, { bom: true, trim: true, skip_empty_lines: true });
  const headers = rows.shift() ?? [];
  const required = ["source_record_id", "global_member_id", "member_status"];
  if (required.some(name => headers.filter(value => value === name).length !== 1)) {
    throw new Error("Expected one column each for source_record_id, global_member_id and member_status.");
  }
  const groups = new Map();
  const exceptions = [];
  const statusCounts = { active: 0, inactive: 0, unmapped: 0 };
  for (const [index, record] of rows.entries()) {
    const row = index + 1;
    for (const field of required.slice(0, 2)) {
      const value = record[headers.indexOf(field)];
      if (!value) { exceptions.push({ issue: `missing_${field}`, rows: [row] }); continue; }
      const key = field + "/" + value;
      if (!groups.has(key)) groups.set(key, { field, rows: [] });
      groups.get(key).rows.push(row);
    }
    const status = record[headers.indexOf("member_status")].toLowerCase();
    if (status === "active" || status === "inactive") statusCounts[status]++;
    else { statusCounts.unmapped++; exceptions.push({ issue: "unmapped_member_status", rows: [row] }); }
  }
  for (const group of groups.values()) {
    if (group.rows.length > 1) exceptions.push({ issue: `repeated_${group.field}`, rows: group.rows });
  }
  return { total: rows.length, statusCounts, exceptions };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (!process.argv[2]) throw new Error("Supply an anonymised CSV path.");
    console.log(JSON.stringify(profileMembers(readFileSync(process.argv[2], "utf8")), null, 2));
  } catch {
    console.error("Unable to profile the CSV. Check the file path, CSV format and required headers.");
    process.exitCode = 1;
  }
}
