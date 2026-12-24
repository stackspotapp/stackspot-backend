/** Dynamic survey definitions + response validation. Redis-backed in surveyStore.js. */

export const QUESTION_TYPES = ["single", "multiple", "rating", "text"];
export const TRIGGERS = ["after-join"];

export function nowIso() {
  return new Date().toISOString();
}

export function newId(prefix) {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}${rand}`;
}

export function normalizeAddress(value) {
  return String(value ?? "").trim();
}

export function normalizePot(value) {
  return String(value ?? "").trim();
}

export function defaultAfterJoinSurvey() {
  return {
    id: "surv_after_join_default",
    trigger: "after-join",
    title: "Quick feedback",
    description: "Optional — helps us improve StacksPot. Skip anytime.",
    enabled: true,
    version: 1,
    questions: [
      {
        id: "q_reason",
        type: "single",
        prompt: "What is your main reason for joining this pot?",
        required: true,
        active: true,
        order: 0,
        options: [
          { id: "win", label: "To win rewards." },
          { id: "yield", label: "To earn yield." },
          { id: "community", label: "To support the community or pot creator." },
          { id: "learn", label: "To explore and learn how StacksPot works." },
          { id: "other", label: "Other." },
        ],
      },
      {
        id: "q_clarity",
        type: "rating",
        prompt: "How well do you understand how StacksPot works and how yield is generated?",
        required: true,
        active: true,
        order: 1,
        min: 1,
        max: 5,
        labels: {
          1: "Not clear at all.",
          2: "Slightly clear.",
          3: "Moderately clear.",
          4: "Very clear.",
          5: "Completely clear.",
        },
      },
      {
        id: "q_confusing",
        type: "text",
        prompt: "Is there anything about joining or participating in this pot that you find confusing?",
        required: false,
        active: true,
        order: 2,
        placeholder: "Optional",
      },
    ],
    createdAt: nowIso(),
    updatedAt: nowIso(),
    publishedAt: nowIso(),
  };
}

function cleanText(value, max = 2000) {
  return String(value ?? "").trim().slice(0, max);
}

export function sanitizeQuestion(raw, index = 0) {
  const type = QUESTION_TYPES.includes(raw?.type) ? raw.type : "text";
  const id = cleanText(raw?.id, 64) || newId("q");
  const question = {
    id,
    type,
    prompt: cleanText(raw?.prompt, 500) || "Question",
    required: Boolean(raw?.required),
    active: raw?.active !== false,
    order: Number.isFinite(Number(raw?.order)) ? Number(raw.order) : index,
  };
  if (type === "single" || type === "multiple") {
    const options = Array.isArray(raw?.options) ? raw.options : [];
    question.options = options
      .map((opt, i) => ({
        id: cleanText(opt?.id, 64) || `opt_${i}`,
        label: cleanText(opt?.label, 240) || `Option ${i + 1}`,
      }))
      .filter((opt) => opt.label);
  }
  if (type === "rating") {
    const min = Number(raw?.min);
    const max = Number(raw?.max);
    question.min = Number.isFinite(min) ? min : 1;
    question.max = Number.isFinite(max) ? max : 5;
    if (question.max < question.min) question.max = question.min;
    question.labels =
      raw?.labels && typeof raw.labels === "object" && !Array.isArray(raw.labels)
        ? Object.fromEntries(
            Object.entries(raw.labels).map(([k, v]) => [String(k), cleanText(v, 120)]),
          )
        : {};
  }
  if (type === "text") {
    question.placeholder = cleanText(raw?.placeholder, 120);
  }
  return question;
}

export function sanitizeSurvey(raw, { keepId = true } = {}) {
  const questions = Array.isArray(raw?.questions) ? raw.questions.map(sanitizeQuestion) : [];
  questions.sort((a, b) => a.order - b.order);
  questions.forEach((q, i) => {
    q.order = i;
  });
  const trigger = TRIGGERS.includes(raw?.trigger) ? raw.trigger : "after-join";
  return {
    id: keepId && raw?.id ? cleanText(raw.id, 64) : newId("surv"),
    trigger,
    title: cleanText(raw?.title, 120) || "Survey",
    description: cleanText(raw?.description, 500),
    enabled: Boolean(raw?.enabled),
    version: Math.max(1, Number(raw?.version) || 1),
    questions,
    createdAt: raw?.createdAt || nowIso(),
    updatedAt: nowIso(),
    publishedAt: raw?.publishedAt ?? null,
  };
}

export function publicSurvey(survey) {
  if (!survey) return null;
  return {
    id: survey.id,
    version: survey.version,
    trigger: survey.trigger,
    title: survey.title,
    description: survey.description,
    questions: (survey.questions ?? [])
      .filter((q) => q.active !== false)
      .sort((a, b) => a.order - b.order),
  };
}

export function activeQuestions(survey) {
  return (survey?.questions ?? []).filter((q) => q.active !== false).sort((a, b) => a.order - b.order);
}

export function validateAnswers(survey, answers) {
  const map = answers && typeof answers === "object" && !Array.isArray(answers) ? answers : {};
  const questions = activeQuestions(survey);
  const cleaned = {};
  for (const question of questions) {
    const value = map[question.id];
    if (question.type === "single") {
      const ids = new Set((question.options ?? []).map((o) => o.id));
      const choice = typeof value === "string" ? value : "";
      if (!choice) {
        if (question.required) return { error: `Question "${question.prompt}" is required` };
        continue;
      }
      if (!ids.has(choice)) return { error: `Invalid option for "${question.prompt}"` };
      cleaned[question.id] = choice;
    } else if (question.type === "multiple") {
      const ids = new Set((question.options ?? []).map((o) => o.id));
      const list = Array.isArray(value) ? value.map(String) : [];
      if (!list.length) {
        if (question.required) return { error: `Question "${question.prompt}" is required` };
        continue;
      }
      if (list.some((id) => !ids.has(id))) return { error: `Invalid options for "${question.prompt}"` };
      cleaned[question.id] = [...new Set(list)];
    } else if (question.type === "rating") {
      const n = Number(value);
      if (value == null || value === "") {
        if (question.required) return { error: `Question "${question.prompt}" is required` };
        continue;
      }
      if (!Number.isInteger(n) || n < question.min || n > question.max) {
        return { error: `Rating for "${question.prompt}" must be ${question.min}–${question.max}` };
      }
      cleaned[question.id] = n;
    } else {
      const text = cleanText(value, 2000);
      if (!text) {
        if (question.required) return { error: `Question "${question.prompt}" is required` };
        continue;
      }
      cleaned[question.id] = text;
    }
  }
  return { answers: cleaned };
}

export function summarizeResponses(survey, responses) {
  const questions = activeQuestions(survey);
  const byQuestion = {};
  for (const question of questions) {
    if (question.type === "rating") {
      byQuestion[question.id] = { type: "rating", count: 0, sum: 0, average: null, buckets: {} };
    } else if (question.type === "text") {
      byQuestion[question.id] = { type: "text", count: 0, samples: [] };
    } else {
      const counts = Object.fromEntries((question.options ?? []).map((o) => [o.id, 0]));
      byQuestion[question.id] = { type: question.type, counts };
    }
  }
  const byPotType = {};
  for (const row of responses) {
    const potType = String(row.potType ?? "unknown");
    byPotType[potType] = (byPotType[potType] ?? 0) + 1;
    const answers = row.answers ?? {};
    for (const question of questions) {
      const value = answers[question.id];
      const slot = byQuestion[question.id];
      if (value == null || value === "") continue;
      if (question.type === "rating") {
        slot.count += 1;
        slot.sum += Number(value);
        const key = String(value);
        slot.buckets[key] = (slot.buckets[key] ?? 0) + 1;
      } else if (question.type === "text") {
        slot.count += 1;
        if (slot.samples.length < 50) slot.samples.push(String(value));
      } else if (question.type === "multiple") {
        for (const id of Array.isArray(value) ? value : []) {
          if (id in slot.counts) slot.counts[id] += 1;
        }
      } else if (value in slot.counts) {
        slot.counts[value] += 1;
      }
    }
  }
  for (const slot of Object.values(byQuestion)) {
    if (slot.type === "rating") {
      slot.average = slot.count ? Math.round((slot.sum / slot.count) * 100) / 100 : null;
    }
  }
  return {
    total: responses.length,
    byPotType,
    byQuestion,
  };
}
