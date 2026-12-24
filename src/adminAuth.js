import { config } from "./config.js";

export function adminKeyFrom(req) {
  const header = String(req.headers["x-survey-admin-key"] ?? req.headers["x-admin-key"] ?? "").trim();
  if (header) return header;
  const auth = String(req.headers.authorization ?? "");
  const bearer = auth.match(/^Bearer\s+(.+)$/i);
  return bearer ? bearer[1].trim() : "";
}

export function configuredAdminKey() {
  return String(config.surveyAdminKey ?? "").trim();
}

export function requireBackendAdmin(req, res) {
  const expected = configuredAdminKey();
  if (!expected) {
    res.status(503).json({ error: "Admin key is not configured (SURVEY_ADMIN_KEY)" });
    return false;
  }
  if (adminKeyFrom(req) !== expected) {
    res.status(401).json({ error: "Unauthorized" });
    return false;
  }
  return true;
}
