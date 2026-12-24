import { requireBackendAdmin } from "../adminAuth.js";
import { networkEnvelope, parseLimitOffset, requestContext } from "../http.js";
import { publicEvent, registrationIsOpen, registrationsToCsv } from "../eventRegs.js";
import {
  adminPatchRegistration,
  adminSetAttendanceByToken,
  attendanceCounts,
  clearRegistrations,
  createEvent,
  deleteRegistration,
  filterSortRegistrations,
  getActiveEvent,
  getEvent,
  getRegistration,
  listEvents,
  listRegistrations,
  setCurrentEventId,
  updateEvent,
  upsertUserRegistration,
} from "../eventRegStore.js";

export function registerEventRegRoutes(app) {
  app.get("/event-regs/active", async (req, res, next) => {
    try {
      const ctx = requestContext(req);
      const event = await getActiveEvent(ctx.network);
      const open = registrationIsOpen(event);
      res.json({
        ...networkEnvelope(ctx),
        enabled: Boolean(event?.registrationEnabled),
        open,
        event: publicEvent(event),
      });
    } catch (error) {
      next(error);
    }
  });

  app.get("/event-regs/mine", async (req, res, next) => {
    try {
      const ctx = requestContext(req);
      const address = String(req.query.address ?? "").trim();
      if (!address) {
        res.status(400).json({ error: "address is required" });
        return;
      }
      const event = req.query.eventId
        ? await getEvent(ctx.network, String(req.query.eventId))
        : await getActiveEvent(ctx.network);
      if (!event) {
        res.json({ ...networkEnvelope(ctx), event: null, registration: null, open: false });
        return;
      }
      const registration = await getRegistration(ctx.network, event.id, address);
      res.json({
        ...networkEnvelope(ctx),
        open: registrationIsOpen(event),
        event: publicEvent(event),
        registration: registration
          ? {
              id: registration.id,
              eventId: registration.eventId,
              address: registration.address,
              fullName: registration.fullName,
              phone: registration.phone,
              email: registration.email,
              twitter: registration.twitter,
              discord: registration.discord,
              otherSocial: registration.otherSocial,
              attendance: registration.attendance,
              registeredAt: registration.registeredAt,
              updatedAt: registration.updatedAt,
            }
          : null,
      });
    } catch (error) {
      next(error);
    }
  });

  app.put("/event-regs/mine", async (req, res, next) => {
    try {
      const ctx = requestContext(req);
      const result = await upsertUserRegistration(ctx.network, { ...req.body, ...req.query });
      if (result.error) {
        res.status(result.status ?? 400).json({ error: result.error });
        return;
      }
      res.status(result.created ? 201 : 200).json({
        ...networkEnvelope(ctx),
        created: result.created,
        event: publicEvent(result.event),
        registration: {
          id: result.record.id,
          eventId: result.record.eventId,
          address: result.record.address,
          fullName: result.record.fullName,
          phone: result.record.phone,
          email: result.record.email,
          twitter: result.record.twitter,
          discord: result.record.discord,
          otherSocial: result.record.otherSocial,
          attendance: result.record.attendance,
          registeredAt: result.record.registeredAt,
          updatedAt: result.record.updatedAt,
        },
      });
    } catch (error) {
      next(error);
    }
  });

  app.get("/event-regs/events", async (req, res, next) => {
    try {
      if (!requireBackendAdmin(req, res)) return;
      const ctx = requestContext(req);
      const events = await listEvents(ctx.network);
      const active = await getActiveEvent(ctx.network);
      res.json({ ...networkEnvelope(ctx), events, currentEventId: active?.id ?? null });
    } catch (error) {
      next(error);
    }
  });

  app.post("/event-regs/events", async (req, res, next) => {
    try {
      if (!requireBackendAdmin(req, res)) return;
      const ctx = requestContext(req);
      const event = await createEvent(ctx.network, req.body ?? {});
      res.status(201).json({ ...networkEnvelope(ctx), event });
    } catch (error) {
      next(error);
    }
  });

  app.patch("/event-regs/events/:id", async (req, res, next) => {
    try {
      if (!requireBackendAdmin(req, res)) return;
      const ctx = requestContext(req);
      const event = await updateEvent(ctx.network, req.params.id, req.body ?? {});
      if (!event) {
        res.status(404).json({ error: "Event not found" });
        return;
      }
      res.json({ ...networkEnvelope(ctx), event });
    } catch (error) {
      next(error);
    }
  });

  app.post("/event-regs/events/:id/current", async (req, res, next) => {
    try {
      if (!requireBackendAdmin(req, res)) return;
      const ctx = requestContext(req);
      const event = await getEvent(ctx.network, req.params.id);
      if (!event) {
        res.status(404).json({ error: "Event not found" });
        return;
      }
      await setCurrentEventId(ctx.network, event.id);
      res.json({ ...networkEnvelope(ctx), event, currentEventId: event.id });
    } catch (error) {
      next(error);
    }
  });

  app.get("/event-regs/events/:id/attendees", async (req, res, next) => {
    try {
      if (!requireBackendAdmin(req, res)) return;
      const ctx = requestContext(req);
      const event = await getEvent(ctx.network, req.params.id);
      if (!event) {
        res.status(404).json({ error: "Event not found" });
        return;
      }
      const { limit, offset } = parseLimitOffset(req.query);
      const rows = await listRegistrations(ctx.network, event.id);
      const filtered = filterSortRegistrations(rows, req.query);
      const counts = attendanceCounts(rows);
      res.json({
        ...networkEnvelope(ctx),
        event,
        counts,
        total: filtered.length,
        limit,
        offset,
        attendees: filtered.slice(offset, offset + limit),
      });
    } catch (error) {
      next(error);
    }
  });

  app.get("/event-regs/events/:id/attendees.csv", async (req, res, next) => {
    try {
      if (!requireBackendAdmin(req, res)) return;
      const ctx = requestContext(req);
      const event = await getEvent(ctx.network, req.params.id);
      if (!event) {
        res.status(404).json({ error: "Event not found" });
        return;
      }
      const rows = filterSortRegistrations(await listRegistrations(ctx.network, event.id), req.query);
      const csv = registrationsToCsv(rows);
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${event.id}-attendees.csv"`,
      );
      res.send(csv);
    } catch (error) {
      next(error);
    }
  });

  app.patch("/event-regs/events/:id/attendees/:address", async (req, res, next) => {
    try {
      if (!requireBackendAdmin(req, res)) return;
      const ctx = requestContext(req);
      const result = await adminPatchRegistration(
        ctx.network,
        req.params.id,
        req.params.address,
        req.body ?? {},
      );
      if (result?.error) {
        res.status(result.status ?? 400).json({ error: result.error });
        return;
      }
      if (!result) {
        res.status(404).json({ error: "Registration not found" });
        return;
      }
      res.json({ ...networkEnvelope(ctx), registration: result.record });
    } catch (error) {
      next(error);
    }
  });

  app.delete("/event-regs/events/:id/attendees/:address", async (req, res, next) => {
    try {
      if (!requireBackendAdmin(req, res)) return;
      const ctx = requestContext(req);
      const removed = await deleteRegistration(ctx.network, req.params.id, req.params.address);
      if (!removed) {
        res.status(404).json({ error: "Registration not found" });
        return;
      }
      res.json({ ...networkEnvelope(ctx), deleted: true, accountPreserved: true });
    } catch (error) {
      next(error);
    }
  });

  app.post("/event-regs/events/:id/attendees/clear", async (req, res, next) => {
    try {
      if (!requireBackendAdmin(req, res)) return;
      const ctx = requestContext(req);
      const confirm = req.body?.confirm === true || req.query.confirm === "1";
      if (!confirm) {
        res.status(400).json({
          error: "Confirmation required. Export attendees first, then POST with { confirm: true }.",
        });
        return;
      }
      const event = await getEvent(ctx.network, req.params.id);
      if (!event) {
        res.status(404).json({ error: "Event not found" });
        return;
      }
      const deleted = await clearRegistrations(ctx.network, event.id);
      res.json({ ...networkEnvelope(ctx), deleted, accountPreserved: true });
    } catch (error) {
      next(error);
    }
  });

  app.post("/event-regs/events/:id/check-in", async (req, res, next) => {
    try {
      if (!requireBackendAdmin(req, res)) return;
      const ctx = requestContext(req);
      const token = String(req.body?.token ?? req.query.token ?? "").trim();
      if (!token) {
        res.status(400).json({ error: "token is required" });
        return;
      }
      const result = await adminSetAttendanceByToken(ctx.network, req.params.id, token);
      if (result?.error) {
        res.status(result.status ?? 400).json({ error: result.error });
        return;
      }
      res.json({ ...networkEnvelope(ctx), registration: result.record });
    } catch (error) {
      next(error);
    }
  });
}
