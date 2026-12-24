import assert from "node:assert/strict";
import test from "node:test";
import {
  isValidPhone,
  normalizePhone,
  publicEvent,
  registrationIsOpen,
  registrationsToCsv,
  sanitizeEvent,
  validateRegistrationFields,
} from "./eventRegs.js";

test("phone normalizes to E.164-style and rejects missing country code length", () => {
  assert.equal(normalizePhone("+1 (555) 123-4567"), "+15551234567");
  assert.equal(isValidPhone("+15551234567"), true);
  assert.equal(isValidPhone("5551234567"), false);
  assert.equal(isValidPhone(normalizePhone("5551234")), true);
});

test("validateRegistrationFields requires name and phone", () => {
  const missing = validateRegistrationFields({});
  assert.match(missing.error, /Full name/);
  const badMail = validateRegistrationFields({
    fullName: "Ada",
    phone: "+15551234567",
    email: "not-an-email",
  });
  assert.match(badMail.error, /Email/);
  const ok = validateRegistrationFields({
    fullName: "Ada Lovelace",
    phone: "+44 7700 900123",
    twitter: "@ada",
  });
  assert.equal(ok.fields.twitter, "ada");
  assert.equal(ok.fields.phone, "+447700900123");
});

test("registration window respects enabled flag and end date", () => {
  const event = sanitizeEvent({
    title: "Meetup",
    registrationEnabled: true,
    startsAt: "2026-01-01T00:00:00.000Z",
    endsAt: "2026-12-31T00:00:00.000Z",
  });
  assert.equal(registrationIsOpen(event, new Date("2026-06-01T00:00:00.000Z")), true);
  assert.equal(registrationIsOpen({ ...event, registrationEnabled: false }, new Date("2026-06-01")), false);
  assert.equal(registrationIsOpen(event, new Date("2027-01-02T00:00:00.000Z")), false);
  assert.equal(publicEvent(event).title, "Meetup");
  assert.equal("registrationEnabled" in publicEvent(event), true);
});

test("csv export quotes commas", () => {
  const csv = registrationsToCsv([
    {
      fullName: "Ada, Countess",
      phone: "+15551234567",
      address: "SP1",
      attendance: "registered",
    },
  ]);
  assert.match(csv, /"Ada, Countess"/);
  assert.match(csv, /fullName,phone/);
});
