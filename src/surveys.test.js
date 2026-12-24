import assert from "node:assert/strict";
import test from "node:test";
import {
  defaultAfterJoinSurvey,
  publicSurvey,
  sanitizeSurvey,
  summarizeResponses,
  validateAnswers,
} from "./surveys.js";

test("default after-join survey has three live questions", () => {
  const survey = sanitizeSurvey(defaultAfterJoinSurvey(), { keepId: true });
  assert.equal(survey.id, "surv_after_join_default");
  assert.equal(survey.questions.length, 3);
  assert.equal(survey.questions[0].type, "single");
  assert.equal(survey.questions[1].type, "rating");
  assert.equal(survey.questions[2].required, false);
});

test("validateAnswers requires single + rating, allows empty text", () => {
  const survey = sanitizeSurvey(defaultAfterJoinSurvey(), { keepId: true });
  const missing = validateAnswers(survey, {});
  assert.match(missing.error, /required/i);
  const badOption = validateAnswers(survey, { q_reason: "nope", q_clarity: 4 });
  assert.match(badOption.error, /Invalid option/);
  const ok = validateAnswers(survey, { q_reason: "yield", q_clarity: 4 });
  assert.deepEqual(ok.answers, { q_reason: "yield", q_clarity: 4 });
  const withText = validateAnswers(survey, {
    q_reason: "learn",
    q_clarity: 2,
    q_confusing: "  when does yield pay?  ",
  });
  assert.equal(withText.answers.q_confusing, "when does yield pay?");
});

test("publicSurvey hides inactive questions", () => {
  const survey = sanitizeSurvey(defaultAfterJoinSurvey(), { keepId: true });
  survey.questions[2].active = false;
  const pub = publicSurvey(survey);
  assert.equal(pub.questions.length, 2);
});

test("summarizeResponses groups by pot type and ratings", () => {
  const survey = sanitizeSurvey(defaultAfterJoinSurvey(), { keepId: true });
  const stats = summarizeResponses(survey, [
    { potType: "jackpot", answers: { q_reason: "win", q_clarity: 5 } },
    { potType: "jackpot", answers: { q_reason: "yield", q_clarity: 3 } },
    { potType: "sequential", answers: { q_reason: "win", q_clarity: 4, q_confusing: "cycle?" } },
  ]);
  assert.equal(stats.total, 3);
  assert.equal(stats.byPotType.jackpot, 2);
  assert.equal(stats.byQuestion.q_reason.counts.win, 2);
  assert.equal(stats.byQuestion.q_clarity.average, 4);
  assert.equal(stats.byQuestion.q_confusing.count, 1);
});
