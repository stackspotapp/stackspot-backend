import { getRedis } from "./cache.js";
import { config } from "./config.js";
import {
  defaultAfterJoinSurvey,
  newId,
  nowIso,
  publicSurvey,
  sanitizeSurvey,
  summarizeResponses,
  validateAnswers,
} from "./surveys.js";

function ns(network) {
  return `stackspots:${network ?? config.defaultNetwork}:surveys`;
}

function keys(network) {
  const base = ns(network);
  return {
    index: `${base}:index`,
    item: (id) => `${base}:item:${id}`,
    settings: `${base}:settings`,
    responses: (id, version) => `${base}:responses:${id}:v${version}`,
    uniqueJoin: (address, pot) => `${base}:join-done:${String(address).toLowerCase()}:${String(pot).toLowerCase()}`,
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

export async function getSurveySettings(network) {
  const redis = getRedis();
  const raw = await redis.get(keys(network).settings);
  const parsed = parseJson(raw, {});
  return {
    afterJoinEnabled: parsed.afterJoinEnabled !== false,
  };
}

export async function setSurveySettings(network, patch) {
  const current = await getSurveySettings(network);
  const next = {
    afterJoinEnabled:
      patch.afterJoinEnabled == null ? current.afterJoinEnabled : Boolean(patch.afterJoinEnabled),
  };
  await getRedis().set(keys(network).settings, JSON.stringify(next));
  return next;
}

export async function listSurveys(network) {
  const redis = getRedis();
  const k = keys(network);
  const ids = await redis.zRange(k.index, 0, -1, { REV: true });
  if (!ids.length) return [];
  const raws = await redis.mGet(ids.map((id) => k.item(id)));
  return raws.map(parseJson).filter(Boolean);
}

export async function getSurvey(network, id) {
  const raw = await getRedis().get(keys(network).item(id));
  return parseJson(raw);
}

async function saveSurvey(network, survey) {
  const redis = getRedis();
  const k = keys(network);
  const score = Date.parse(survey.updatedAt ?? nowIso()) || Date.now();
  await redis.set(k.item(survey.id), JSON.stringify(survey));
  await redis.zAdd(k.index, [{ score, value: survey.id }]);
  return survey;
}

export async function ensureDefaultSurvey(network) {
  const existing = await listSurveys(network);
  if (existing.length) return existing;
  const seeded = sanitizeSurvey(defaultAfterJoinSurvey(), { keepId: true });
  await saveSurvey(network, seeded);
  return [seeded];
}

export async function createSurvey(network, body) {
  const survey = sanitizeSurvey(
    { ...body, id: newId("surv"), version: 1, enabled: false, publishedAt: null },
    { keepId: true },
  );
  survey.createdAt = nowIso();
  return saveSurvey(network, survey);
}

export async function updateSurvey(network, id, body) {
  const current = await getSurvey(network, id);
  if (!current) return null;
  const next = sanitizeSurvey(
    {
      ...current,
      ...body,
      id: current.id,
      version: current.version,
      createdAt: current.createdAt,
      publishedAt: current.publishedAt,
      enabled: body.enabled == null ? current.enabled : Boolean(body.enabled),
    },
    { keepId: true },
  );
  if (body.questions != null && JSON.stringify(body.questions) !== JSON.stringify(current.questions)) {
    next.enabled = false;
  }
  return saveSurvey(network, next);
}

export async function publishSurvey(network, id) {
  const current = await getSurvey(network, id);
  if (!current) return null;
  const alreadyPublished = Boolean(current.publishedAt);
  const published = sanitizeSurvey(
    {
      ...current,
      version: alreadyPublished ? Number(current.version || 1) + 1 : Math.max(1, Number(current.version) || 1),
      enabled: true,
      publishedAt: nowIso(),
    },
    { keepId: true },
  );
  const others = await listSurveys(network);
  for (const other of others) {
    if (other.id === id || other.trigger !== published.trigger) continue;
    if (!other.enabled) continue;
    other.enabled = false;
    other.updatedAt = nowIso();
    await saveSurvey(network, other);
  }
  return saveSurvey(network, published);
}

export async function getActiveSurvey(network, trigger = "after-join") {
  const settings = await getSurveySettings(network);
  if (trigger === "after-join" && !settings.afterJoinEnabled) {
    return { settings, survey: null };
  }
  const surveys = await ensureDefaultSurvey(network);
  const survey = surveys.find((s) => s.trigger === trigger && s.enabled) ?? null;
  return { settings, survey };
}

export async function joinAlreadySubmitted(network, address, pot) {
  const flag = await getRedis().get(keys(network).uniqueJoin(address, pot));
  return Boolean(flag);
}

export async function submitSurveyResponse(network, payload) {
  const address = String(payload.address ?? "").trim();
  const pot = String(payload.pot ?? payload.potId ?? "").trim();
  const surveyId = String(payload.surveyId ?? "").trim();
  if (!address || !pot || !surveyId) {
    return { error: "address, pot, and surveyId are required", status: 400 };
  }
  const survey = await getSurvey(network, surveyId);
  if (!survey || !survey.enabled) {
    return { error: "Survey is not active", status: 409 };
  }
  const version = Number(payload.version ?? survey.version);
  if (version !== Number(survey.version)) {
    return { error: "Survey was updated. Refresh and try again.", status: 409 };
  }
  const checked = validateAnswers(survey, payload.answers);
  if (checked.error) return { error: checked.error, status: 400 };

  const redis = getRedis();
  const k = keys(network);
  const uniqueKey = k.uniqueJoin(address, pot);
  const claimed = await redis.set(uniqueKey, survey.id, { NX: true });
  if (claimed !== "OK" && claimed !== true) {
    return { error: "Already submitted for this pot", status: 409, duplicate: true };
  }

  const record = {
    id: newId("resp"),
    surveyId: survey.id,
    version: survey.version,
    trigger: survey.trigger,
    address,
    pot,
    potType: String(payload.potType ?? "").trim() || null,
    txid: String(payload.txid ?? payload.txId ?? "").trim() || null,
    answers: checked.answers,
    submittedAt: nowIso(),
  };
  await redis.rPush(k.responses(survey.id, survey.version), JSON.stringify(record));
  return { record };
}

export async function listResponses(network, surveyId, version) {
  const survey = await getSurvey(network, surveyId);
  if (!survey) return { survey: null, responses: [] };
  const ver = version == null ? survey.version : Number(version);
  const raws = await getRedis().lRange(keys(network).responses(surveyId, ver), 0, -1);
  return { survey, version: ver, responses: raws.map((row) => parseJson(row)).filter(Boolean) };
}

export async function surveyAnalytics(network, surveyId, version) {
  const { survey, responses } = await listResponses(network, surveyId, version);
  if (!survey) return null;
  return {
    survey: publicSurvey(survey),
    version: version == null ? survey.version : Number(version),
    ...summarizeResponses(survey, responses),
  };
}
