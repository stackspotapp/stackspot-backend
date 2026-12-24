import { requireBackendAdmin } from "../adminAuth.js";
import { networkEnvelope, parseLimitOffset, requestContext } from "../http.js";
import { publicSurvey } from "../surveys.js";
import {
  createSurvey,
  getActiveSurvey,
  getSurvey,
  getSurveySettings,
  joinAlreadySubmitted,
  listResponses,
  listSurveys,
  publishSurvey,
  setSurveySettings,
  submitSurveyResponse,
  surveyAnalytics,
  updateSurvey,
} from "../surveyStore.js";

export function registerSurveyRoutes(app) {
  app.get("/surveys/active", async (req, res, next) => {
    try {
      const ctx = requestContext(req);
      const trigger = String(req.query.trigger ?? "after-join");
      const { settings, survey } = await getActiveSurvey(ctx.network, trigger);
      res.json({
        ...networkEnvelope(ctx),
        enabled: Boolean(settings.afterJoinEnabled && survey),
        survey: survey ? publicSurvey(survey) : null,
      });
    } catch (error) {
      next(error);
    }
  });

  app.get("/surveys/eligibility", async (req, res, next) => {
    try {
      const ctx = requestContext(req);
      const address = String(req.query.address ?? "").trim();
      const pot = String(req.query.pot ?? "").trim();
      if (!address || !pot) {
        res.status(400).json({ error: "address and pot are required" });
        return;
      }
      const { settings, survey } = await getActiveSurvey(ctx.network, "after-join");
      const submitted = await joinAlreadySubmitted(ctx.network, address, pot);
      res.json({
        ...networkEnvelope(ctx),
        eligible: Boolean(settings.afterJoinEnabled && survey && !submitted),
        submitted,
        enabled: Boolean(settings.afterJoinEnabled && survey),
        surveyId: survey?.id ?? null,
        version: survey?.version ?? null,
      });
    } catch (error) {
      next(error);
    }
  });

  app.post("/surveys/responses", async (req, res, next) => {
    try {
      const ctx = requestContext(req);
      const result = await submitSurveyResponse(ctx.network, { ...req.body, ...req.query });
      if (result.error) {
        res.status(result.status ?? 400).json({ error: result.error, duplicate: result.duplicate ?? false });
        return;
      }
      res.status(201).json({ ...networkEnvelope(ctx), response: result.record });
    } catch (error) {
      next(error);
    }
  });

  app.get("/surveys", async (req, res, next) => {
    try {
      if (!requireBackendAdmin(req, res)) return;
      const ctx = requestContext(req);
      const surveys = await listSurveys(ctx.network);
      const settings = await getSurveySettings(ctx.network);
      res.json({ ...networkEnvelope(ctx), settings, surveys });
    } catch (error) {
      next(error);
    }
  });

  app.post("/surveys", async (req, res, next) => {
    try {
      if (!requireBackendAdmin(req, res)) return;
      const ctx = requestContext(req);
      const survey = await createSurvey(ctx.network, req.body ?? {});
      res.status(201).json({ ...networkEnvelope(ctx), survey });
    } catch (error) {
      next(error);
    }
  });

  app.post("/surveys/settings", async (req, res, next) => {
    try {
      if (!requireBackendAdmin(req, res)) return;
      const ctx = requestContext(req);
      const settings = await setSurveySettings(ctx.network, req.body ?? {});
      res.json({ ...networkEnvelope(ctx), settings });
    } catch (error) {
      next(error);
    }
  });

  app.get("/surveys/:id/responses", async (req, res, next) => {
    try {
      if (!requireBackendAdmin(req, res)) return;
      const ctx = requestContext(req);
      const { limit, offset } = parseLimitOffset(req.query);
      const version = req.query.version != null ? Number(req.query.version) : undefined;
      const { survey, responses } = await listResponses(ctx.network, req.params.id, version);
      if (!survey) {
        res.status(404).json({ error: "Survey not found" });
        return;
      }
      res.json({
        ...networkEnvelope(ctx),
        survey: publicSurvey(survey),
        total: responses.length,
        limit,
        offset,
        responses: responses.slice(offset, offset + limit),
      });
    } catch (error) {
      next(error);
    }
  });

  app.get("/surveys/:id/analytics", async (req, res, next) => {
    try {
      if (!requireBackendAdmin(req, res)) return;
      const ctx = requestContext(req);
      const version = req.query.version != null ? Number(req.query.version) : undefined;
      const analytics = await surveyAnalytics(ctx.network, req.params.id, version);
      if (!analytics) {
        res.status(404).json({ error: "Survey not found" });
        return;
      }
      res.json({ ...networkEnvelope(ctx), ...analytics });
    } catch (error) {
      next(error);
    }
  });

  app.get("/surveys/:id", async (req, res, next) => {
    try {
      if (!requireBackendAdmin(req, res)) return;
      const ctx = requestContext(req);
      const survey = await getSurvey(ctx.network, req.params.id);
      if (!survey) {
        res.status(404).json({ error: "Survey not found" });
        return;
      }
      res.json({ ...networkEnvelope(ctx), survey });
    } catch (error) {
      next(error);
    }
  });

  app.patch("/surveys/:id", async (req, res, next) => {
    try {
      if (!requireBackendAdmin(req, res)) return;
      const ctx = requestContext(req);
      const survey = await updateSurvey(ctx.network, req.params.id, req.body ?? {});
      if (!survey) {
        res.status(404).json({ error: "Survey not found" });
        return;
      }
      res.json({ ...networkEnvelope(ctx), survey });
    } catch (error) {
      next(error);
    }
  });

  app.post("/surveys/:id/publish", async (req, res, next) => {
    try {
      if (!requireBackendAdmin(req, res)) return;
      const ctx = requestContext(req);
      const survey = await publishSurvey(ctx.network, req.params.id);
      if (!survey) {
        res.status(404).json({ error: "Survey not found" });
        return;
      }
      res.json({ ...networkEnvelope(ctx), survey });
    } catch (error) {
      next(error);
    }
  });
}
