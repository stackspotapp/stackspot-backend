/** Event attendee registration: validation + public shapes. */

export const ATTENDANCE = ["registered", "checked_in", "not_attended"];

export function nowIso() {
  return new Date().toISOString();
}

export function newId(prefix) {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}${rand}`;
}

export function newCheckInToken() {
  const rand = Math.random().toString(36).slice(2, 12);
  return `cin_${Date.now().toString(36)}${rand}`;
}

function cleanText(value, max = 500) {
  return String(value ?? "").trim().slice(0, max);
}

export function normalizeAddress(value) {
  return String(value ?? "").trim();
}

export function normalizePhone(value) {
  const raw = String(value ?? "").trim();
  const kept = raw.replace(/[^\d+]/g, "");
  if (!kept) return "";
  if (kept.startsWith("00")) return `+${kept.slice(2)}`;
  if (kept.startsWith("+")) return `+${kept.slice(1).replace(/\+/g, "")}`;
  return `+${kept}`;
}

export function isValidPhone(value) {
  return /^\+[1-9]\d{6,14}$/.test(value);
}

export function isValidEmail(value) {
  if (!value) return true;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254;
}

export function sanitizeEvent(raw, { keepId = true } = {}) {
  return {
    id: keepId && raw?.id ? cleanText(raw.id, 64) : newId("evt"),
    title: cleanText(raw?.title, 120) || "StacksPot event",
    description: cleanText(raw?.description, 1000),
    registrationEnabled: Boolean(raw?.registrationEnabled),
    startsAt: cleanText(raw?.startsAt, 40) || null,
    endsAt: cleanText(raw?.endsAt, 40) || null,
    createdAt: raw?.createdAt || nowIso(),
    updatedAt: nowIso(),
  };
}

export function publicEvent(event) {
  if (!event) return null;
  return {
    id: event.id,
    title: event.title,
    description: event.description,
    registrationEnabled: Boolean(event.registrationEnabled),
    startsAt: event.startsAt,
    endsAt: event.endsAt,
  };
}

export function registrationIsOpen(event, at = new Date()) {
  if (!event?.registrationEnabled) return false;
  const t = at.getTime();
  if (event.startsAt) {
    const start = Date.parse(event.startsAt);
    if (Number.isFinite(start) && t < start) return false;
  }
  if (event.endsAt) {
    const end = Date.parse(event.endsAt);
    if (Number.isFinite(end) && t > end) return false;
  }
  return true;
}

export function publicRegistration(record) {
  if (!record) return null;
  return {
    id: record.id,
    eventId: record.eventId,
    address: record.address,
    fullName: record.fullName,
    phone: record.phone,
    email: record.email,
    twitter: record.twitter,
    discord: record.discord,
    otherSocial: record.otherSocial,
    attendance: record.attendance,
    registeredAt: record.registeredAt,
    updatedAt: record.updatedAt,
  };
}

export function adminRegistration(record) {
  if (!record) return null;
  return {
    ...publicRegistration(record),
    checkInToken: record.checkInToken,
  };
}

export function validateRegistrationFields(body, { requireRequired = true } = {}) {
  const fullName = cleanText(body?.fullName, 120);
  const phone = normalizePhone(body?.phone);
  const email = cleanText(body?.email, 254);
  const twitter = cleanText(String(body?.twitter ?? "").replace(/^@/, ""), 80);
  const discord = cleanText(body?.discord, 80);
  const otherSocial = cleanText(body?.otherSocial, 500);

  if (requireRequired && !fullName) return { error: "Full name is required" };
  if (requireRequired && !phone) return { error: "Phone number is required" };
  if (phone && !isValidPhone(phone)) {
    return { error: "Phone number must include a country code, for example +15551234567" };
  }
  if (!isValidEmail(email)) return { error: "Email address is invalid" };

  return {
    fields: {
      fullName,
      phone,
      email: email || null,
      twitter: twitter || null,
      discord: discord || null,
      otherSocial: otherSocial || null,
    },
  };
}

export function csvEscape(value) {
  const text = value == null ? "" : String(value);
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function registrationsToCsv(rows) {
  const headers = [
    "fullName",
    "phone",
    "email",
    "twitter",
    "discord",
    "otherSocial",
    "address",
    "attendance",
    "registeredAt",
    "updatedAt",
    "eventId",
    "checkInToken",
  ];
  const lines = [headers.join(",")];
  for (const row of rows) {
    lines.push(headers.map((key) => csvEscape(row[key])).join(","));
  }
  return `${lines.join("\n")}\n`;
}
