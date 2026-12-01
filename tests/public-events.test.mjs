import assert from "node:assert/strict";
import { test } from "node:test";
import { findPublicEvent, formatEventTime, listUpcomingEvents } from "../src/features/events/public-events.ts";

process.env.FIREBASE_PROJECT_ID = "demo-iia-uganda";
process.env.FIRESTORE_EMULATOR_HOST = "127.0.0.1:8080";

const eventName = "projects/demo-iia-uganda/databases/(default)/documents/publicEvents/test-workshop";
const timestamp = "2030-04-10T06:00:00.000Z";
const document = {
  name: eventName,
  updateTime: timestamp,
  fields: {
    title: { stringValue: "Workshop" },
    venue: { stringValue: "Main hall" },
    description: { stringValue: "A test event." },
    startsAt: { timestampValue: timestamp },
    other: { stringValue: "An unexpected field." },
  },
};

test("directory asks for the next 20 public events and returns display fields only", async (t) => {
  const fetchMock = t.mock.method(globalThis, "fetch", async () => Response.json([{ document }]));
  const events = await listUpcomingEvents();
  const [url, request] = fetchMock.mock.calls[0].arguments;
  assert.match(String(url), /documents:runQuery$/);
  const { structuredQuery } = JSON.parse(request.body);
  assert.equal(structuredQuery.from[0].collectionId, "publicEvents");
  assert.equal(structuredQuery.where.fieldFilter.op, "GREATER_THAN_OR_EQUAL");
  assert.equal(structuredQuery.where.fieldFilter.field.fieldPath, "startsAt");
  assert.equal(structuredQuery.orderBy[0].field.fieldPath, "startsAt");
  assert.equal(structuredQuery.limit, 20);
  assert.deepEqual(events.map(({ slug, title, description, venue, startsAt }) => ({ slug, title, description, venue, startsAt })), [{
    slug: "test-workshop", title: "Workshop", description: "A test event.",
    venue: "Main hall", startsAt: new Date(timestamp),
  }]);
  assert.equal("other" in events[0], false);
  assert.match(formatEventTime(events[0].startsAt), /9:00.*EAT/i);
});

test("an empty query result is a valid empty directory", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json([{ readTime: timestamp }]));
  assert.deepEqual(await listUpcomingEvents(), []);
});

test("published detail resolves its stable public document path", async (t) => {
  const fetchMock = t.mock.method(globalThis, "fetch", async () => Response.json([{ found: document }]));
  assert.equal((await findPublicEvent("test-workshop")).title, "Workshop");
  const [, request] = fetchMock.mock.calls[0].arguments;
  assert.deepEqual(JSON.parse(request.body).documents, [eventName]);
});

test("missing events return null and malformed slugs do not issue reads", async (t) => {
  const fetchMock = t.mock.method(globalThis, "fetch", async () => Response.json([{ missing: eventName, readTime: timestamp }]));
  assert.equal(await findPublicEvent("test-workshop"), null);
  assert.equal(await findPublicEvent("../private"), null);
  assert.equal(fetchMock.mock.callCount(), 1);
});

test("an invalid published record surfaces a data error", async (t) => {
  const malformed = { ...document, fields: { ...document.fields, venue: { stringValue: "" } } };
  t.mock.method(globalThis, "fetch", async () => Response.json([{ document: malformed }]));
  await assert.rejects(listUpcomingEvents, /invalid fields/);
});

test("event details, prices and contact are read for display", async (t) => {
  const detailed = { ...document, fields: { ...document.fields,
    format: { stringValue: "hybrid" },
    endsAt: { timestampValue: "2030-04-11T14:00:00.000Z" },
    registrationClosesAt: { timestampValue: "2030-04-08T14:00:00.000Z" },
    cpdHours: { doubleValue: 7.5 }, capacity: { integerValue: "1000" },
    tickets: { arrayValue: { values: [{ mapValue: { fields: {
      id: { stringValue: "t-member" }, name: { stringValue: "Member" }, audience: { stringValue: "member" }, priceUgx: { integerValue: "1500000" },
    } } }] } },
    contact: { mapValue: { fields: { name: { stringValue: "Events desk" }, email: { stringValue: "events@example.test" }, phone: { stringValue: "" } } } },
    terms: { stringValue: "No refunds." },
  } };
  t.mock.method(globalThis, "fetch", async () => Response.json([{ found: detailed }]));
  const event = await findPublicEvent("test-workshop");
  assert.equal(event.format, "hybrid");
  assert.equal(event.capacity, 1000);
  assert.equal(event.cpdHours, 7.5);
  assert.deepEqual(event.tickets, [{ id: "t-member", name: "Member", audience: "member", priceUgx: 1500000 }]);
  assert.equal(event.contact.name, "Events desk");
  assert.equal(event.endsAt.toISOString(), "2030-04-11T14:00:00.000Z");
});

test("events published before event details existed use neutral defaults", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json([{ found: document }]));
  const event = await findPublicEvent("test-workshop");
  assert.equal(event.format, "inPerson");
  assert.deepEqual(event.tickets, []);
  assert.equal(event.capacity, null);
  assert.equal(event.endsAt.valueOf(), event.startsAt.valueOf());
  assert.equal(event.registrationClosesAt.valueOf(), event.startsAt.valueOf());
});

test("a malformed ticket is a data error rather than a wrong price", async (t) => {
  const malformed = { ...document, fields: { ...document.fields, tickets: { arrayValue: { values: [{ mapValue: { fields: {
    id: { stringValue: "t" }, name: { stringValue: "Member" }, audience: { stringValue: "member" }, priceUgx: { stringValue: "free" },
  } } }] } } } };
  t.mock.method(globalThis, "fetch", async () => Response.json([{ found: malformed }]));
  await assert.rejects(findPublicEvent("test-workshop"), /invalid fields/);
});
