// This fixture always targets the local demo emulator. Re-running it updates the same document.
const endpoint = "http://127.0.0.1:8080/v1/projects/demo-iia-uganda/databases/(default)/documents/publicEvents/sample-workshop";
const at = (days, hourUtc) => {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  date.setUTCHours(hourUtc, 0, 0, 0);
  return { timestampValue: date.toISOString() };
};
const text = value => ({ stringValue: value });
const ticket = (id, name, audience, price) => ({ mapValue: { fields: {
  id: text(id), name: text(name), audience: text(audience), priceUgx: { integerValue: String(price) },
} } });

const result = await fetch(endpoint, {
  method: "PATCH",
  headers: { Authorization: "Bearer owner", "Content-Type": "application/json" },
  body: JSON.stringify({
    fields: {
      title: text("Sample audit workshop"),
      description: text("A fictional workshop for local development."),
      format: text("inPerson"),
      venue: text("Demo training room, Kampala"),
      startsAt: at(1, 6), endsAt: at(1, 14), registrationClosesAt: at(1, 5),
      cpdHours: { doubleValue: 7 },
      capacity: { integerValue: "120" },
      tickets: { arrayValue: { values: [ticket("t-member", "Member", "member", 150000), ticket("t-guest", "Non-member", "nonMember", 200000)] } },
      contact: { mapValue: { fields: { name: text("Events desk"), email: text("events@example.test"), phone: text("") } } },
      terms: text("Fictional terms for local development."),
    },
  }),
});
if (!result.ok) throw new Error(`Seeding the local demo failed (HTTP ${result.status}).`);
console.log("Sample event available at /events/sample-workshop.");
