import "server-only";
import type { DocumentSnapshot, Query } from "firebase-admin/firestore";
import { staffContext } from "../../lib/staff/context.ts";
import { WorkflowError } from "../../lib/staff/error.ts";
import { matchesWords, wordQuery } from "../../lib/text/search.ts";
import { permissionsOf } from "../access/model.ts";
import { readStaffRecord } from "../access/store.ts";
import type { MemberRecord, MemberStatus } from "./model.ts";

const pageSize = 25;

export interface RegisterEntry extends MemberRecord { id: string }

function entry(doc: DocumentSnapshot): RegisterEntry {
  const text = (key: string) => String(doc.get(key) ?? "");
  return {
    id: doc.id, source: doc.get("source"), sourceId: text("sourceId"), globalId: doc.get("globalId") || null,
    name: text("name"), status: doc.get("status") as MemberStatus, email: doc.get("email") || null, phone: text("phone"),
    organisation: text("organisation"), category: text("category"), paidThrough: doc.get("paidThrough") || null,
  };
}

/**
 * Pages through the register by name, or finds members by name, email or
 * Global ID. Membership and Management can read it (§1: membership data is
 * for Membership and Management).
 */
export async function searchRegister(token: string, text = "", after?: string) {
  const ctx = await staffContext(token);
  const held = permissionsOf(readStaffRecord(await ctx.access.get()), new Date());
  if (!held.has("members.manage") && !held.has("members.approve")) throw new WorkflowError("Your account cannot view the member register.");
  const members = ctx.db.collection("members");
  const typed = typeof text === "string" ? text.trim() : "";

  if (typed) {
    if (typed.length > 254) throw new WorkflowError("Shorten the search.");
    let query: Query;
    let words: string[] = [];
    if (typed.includes("@")) query = members.where("search", "array-contains", "e:" + typed.toLowerCase());
    else if (/\d/.test(typed) && !/\s/.test(typed)) query = members.where("search", "array-contains", "g:" + typed.toLowerCase());
    else {
      const parsed = wordQuery(typed);
      if (!parsed) throw new WorkflowError("Enter at least two letters of a name, an email address or a Global ID.");
      query = members.where("search", "array-contains", parsed.key);
      words = parsed.words;
    }
    const found = await query.limit(200).get();
    const items = found.docs.map(entry).filter(m => matchesWords(m.name, words)).sort((a, b) => a.name.localeCompare(b.name));
    return { items: items.slice(0, 50), next: null, truncated: items.length > 50 };
  }

  if (after !== undefined && !/^[a-f0-9]{64}$/.test(after)) throw new WorkflowError("Invalid register page.");
  let query = members.orderBy("name").orderBy("__name__").limit(pageSize + 1);
  if (after) {
    const cursor = await members.doc(after).get();
    if (!cursor.exists) throw new WorkflowError("Invalid register page.");
    query = query.startAfter(cursor);
  }
  const page = await query.get();
  const items = page.docs.slice(0, pageSize).map(entry);
  return { items, next: page.size > pageSize ? items.at(-1)!.id : null, truncated: false };
}
