import { getRedis } from "./cache.js";
import { config } from "./config.js";
import {
  ATTENDANCE,
  adminRegistration,
  newCheckInToken,
  newId,
  nowIso,
  publicRegistration,
  registrationIsOpen,
  sanitizeEvent,
  validateRegistrationFields,
} from "./eventRegs.js";

function ns(network) {
  return `stackspots:${network ?? config.defaultNetwork}:event-regs`;
}

function keys(network) {
  const base = ns(network);
  return {
    index: `${base}:index`,
    item: (id) => `${base}:item:${id}`,
    current: `${base}:current`,
    regs: (eventId) => `${base}:regs:${eventId}`,
  };
}

function parseJson(raw, fallback = null) {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export async function listEvents(network) {
  const redis = getRedis();
  const k = keys(network);
  const ids = await redis.zRange(k.index, 0, -1, { REV: true });
  if (!ids.length) return [];
  const raws = await redis.mGet(ids.map((id) => k.item(id)));
  return raws.map(parseJson).filter(Boolean);
}

export async function getEvent(network, id) {
  const raw = await getRedis().get(keys(network).item(id));
  return parseJson(raw);
}

async function saveEvent(network, event) {
  const redis = getRedis();
  const k = keys(network);
  const score = Date.parse(event.updatedAt ?? nowIso()) || Date.now();
  await redis.set(k.item(event.id), JSON.stringify(event));
  await redis.zAdd(k.index, [{ score, value: event.id }]);
  return event;
}

export async function getCurrentEventId(network) {
  return (await getRedis().get(keys(network).current)) || null;
}

export async function setCurrentEventId(network, id) {
  const k = keys(network);
  if (!id) {
    await getRedis().del(k.current);
    return null;
  }
  await getRedis().set(k.current, id);
  return id;
}

export async function getActiveEvent(network) {
  const events = await listEvents(network);
  const currentId = await getCurrentEventId(network);
  const current = currentId ? events.find((e) => e.id === currentId) : null;
  if (current) return current;
  return events.find((e) => e.registrationEnabled) ?? events[0] ?? null;
}

export async function createEvent(network, body) {
  const event = sanitizeEvent(
    { ...body, id: newId("evt"), registrationEnabled: Boolean(body?.registrationEnabled) },
    { keepId: true },
  );
  event.createdAt = nowIso();
  await saveEvent(network, event);
  if (body?.makeCurrent !== false && event.registrationEnabled) {
    await setCurrentEventId(network, event.id);
  }
  return event;
}

export async function updateEvent(network, id, body) {
  const current = await getEvent(network, id);
  if (!current) return null;
  const next = sanitizeEvent(
    {
      ...current,
      ...body,
      id: current.id,
      createdAt: current.createdAt,
      registrationEnabled:
        body.registrationEnabled == null ? current.registrationEnabled : Boolean(body.registrationEnabled),
    },
    { keepId: true },
  );
  await saveEvent(network, next);
  if (body.makeCurrent === true) await setCurrentEventId(network, next.id);
  return next;
}

export async function listRegistrations(network, eventId) {
  const raws = await getRedis().hVals(keys(network).regs(eventId));
  return raws.map(parseJson).filter(Boolean);
}

export async function getRegistration(network, eventId, address) {
  const raw = await getRedis().hGet(keys(network).regs(eventId), String(address).toLowerCase());
  return parseJson(raw);
}

export async function upsertUserRegistration(network, payload) {
  const address = String(payload.address ?? "").trim();
  if (!address) return { error: "Wallet address is required", status: 400 };

  const active = payload.eventId
    ? await getEvent(network, payload.eventId)
    : await getActiveEvent(network);
  if (!active) return { error: "No event is available for registration", status: 404 };
  const existing = await getRegistration(network, active.id, address);
  if (!existing && !registrationIsOpen(active)) {
    return { error: "Registration is closed for this event", status: 409 };
  }

  const checked = validateRegistrationFields(payload, { requireRequired: true });
  if (checked.error) return { error: checked.error, status: 400 };

  const now = nowIso();
  const record = {
    id: existing?.id ?? newId("reg"),
    eventId: active.id,
    address,
    ...checked.fields,
    attendance: existing?.attendance && ATTENDANCE.includes(existing.attendance)
      ? existing.attendance
      : "registered",
    checkInToken: existing?.checkInToken ?? newCheckInToken(),
    registeredAt: existing?.registeredAt ?? now,
    updatedAt: now,
  };
  await getRedis().hSet(keys(network).regs(active.id), String(address).toLowerCase(), JSON.stringify(record));
  return { record, created: !existing, event: active };
}

export async function adminPatchRegistration(network, eventId, address, patch) {
  const current = await getRegistration(network, eventId, address);
  if (!current) return null;
  const checked = validateRegistrationFields(
    { ...current, ...patch },
    { requireRequired: true },
  );
  if (checked.error) return { error: checked.error, status: 400 };
  const attendance = patch.attendance ?? current.attendance;
  if (attendance && !ATTENDANCE.includes(attendance)) {
    return { error: "Invalid attendance status", status: 400 };
  }
  const record = {
    ...current,
    ...checked.fields,
    attendance: attendance || "registered",
    updatedAt: nowIso(),
  };
  await getRedis().hSet(keys(network).regs(eventId), String(address).toLowerCase(), JSON.stringify(record));
  return { record };
}

export async function adminSetAttendanceByToken(network, eventId, token) {
  const rows = await listRegistrations(network, eventId);
  const match = rows.find((row) => row.checkInToken === token);
  if (!match) return { error: "Check-in token not found", status: 404 };
  return adminPatchRegistration(network, eventId, match.address, { attendance: "checked_in" });
}

export async function deleteRegistration(network, eventId, address) {
  const removed = await getRedis().hDel(keys(network).regs(eventId), String(address).toLowerCase());
  return Number(removed) > 0;
}

export async function clearRegistrations(network, eventId) {
  const k = keys(network).regs(eventId);
  const count = await getRedis().hLen(k);
  await getRedis().del(k);
  return Number(count) || 0;
}

export function filterSortRegistrations(rows, { q, attendance, sort, dir } = {}) {
  let list = rows.map(adminRegistration);
  const query = String(q ?? "").trim().toLowerCase();
  if (query) {
    list = list.filter((row) => {
      const hay = `${row.fullName ?? ""} ${row.address ?? ""} ${row.email ?? ""}`.toLowerCase();
      return hay.includes(query);
    });
  }
  if (attendance && ATTENDANCE.includes(attendance)) {
    list = list.filter((row) => row.attendance === attendance);
  }
  const key = ["fullName", "address", "registeredAt", "attendance"].includes(sort) ? sort : "registeredAt";
  const desc = String(dir ?? "desc").toLowerCase() !== "asc";
  list.sort((a, b) => {
    const av = String(a[key] ?? "").toLowerCase();
    const bv = String(b[key] ?? "").toLowerCase();
    if (av < bv) return desc ? 1 : -1;
    if (av > bv) return desc ? -1 : 1;
    return 0;
  });
  return list;
}

export function attendanceCounts(rows) {
  const counts = { registered: 0, checked_in: 0, not_attended: 0 };
  for (const row of rows) {
    if (row.attendance in counts) counts[row.attendance] += 1;
  }
  return {
    total: rows.length,
    ...counts,
    attended: counts.checked_in,
  };
}

export { publicRegistration };
