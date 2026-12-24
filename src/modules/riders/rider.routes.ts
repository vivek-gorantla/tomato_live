import { Router } from "express";
import { Role } from "../../generated/prisma/enums.js";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { riderLocationLimiter } from "../../middleware/rate-limiter.js";
import { validateBody } from "../../shared/utils/validate.js";
import {
    createRiderProfileSchema,
    updateRiderLocationSchema,
    updateRiderStatusSchema
} from "./rider.schema.js";
import {
    createRiderProfileHandler,
    getRiderCapacityHandler,
    recordRiderHeartbeatHandler,
    updateRiderAvailabilityHandler,
    updateRiderLocationHandler
} from "./rider.controller.js";

export const riderRoutes = Router();

riderRoutes.post(
    "/profile",
    authenticate,
    authorize(Role.RIDER),
    validateBody(createRiderProfileSchema),
    createRiderProfileHandler
);

riderRoutes.patch(
    "/availability",
    authenticate,
    authorize(Role.RIDER),
    validateBody(updateRiderStatusSchema),
    updateRiderAvailabilityHandler
);

riderRoutes.post(
    "/heartbeat",
    authenticate,
    authorize(Role.RIDER),
    recordRiderHeartbeatHandler
);

riderRoutes.get(
    "/capacity",
    authenticate,
    authorize(Role.RIDER),
    getRiderCapacityHandler
);

riderRoutes.patch(
    "/location",
    authenticate,
    authorize(Role.RIDER),
    riderLocationLimiter,
    validateBody(updateRiderLocationSchema),
    updateRiderLocationHandler
);
