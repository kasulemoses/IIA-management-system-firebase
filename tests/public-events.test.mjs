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
  assert.deepEqual(events, [{
    slug: "test-workshop", title: "Workshop", description: "A test event.",
    venue: "Main hall", startsAt: new Date(timestamp),
  }]);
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
