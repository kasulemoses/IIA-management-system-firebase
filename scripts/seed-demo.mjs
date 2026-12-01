// This fixture always targets the local demo emulator.
const endpoint = "http://127.0.0.1:8080/v1/projects/demo-iia-uganda/databases/(default)/documents/publicEvents/sample-workshop";
const tomorrow = new Date();
tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
tomorrow.setUTCHours(6, 0, 0, 0);

const result = await fetch(endpoint, {
  method: "PATCH",
  headers: { Authorization: "Bearer owner", "Content-Type": "application/json" },
  body: JSON.stringify({
    fields: {
      title: { stringValue: "Sample audit workshop" },
      description: { stringValue: "A fictional workshop for local development." },
      venue: { stringValue: "Demo training room" },
      startsAt: { timestampValue: tomorrow.toISOString() },
    },
  }),
});
if (!result.ok) throw new Error(`Seeding the local demo failed (HTTP ${result.status}).`);
console.log("Sample event available at /events/sample-workshop.");
