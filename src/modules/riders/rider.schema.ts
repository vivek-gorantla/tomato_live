import { z } from "zod";
import { RiderStatus } from "../../generated/prisma/enums.js";
import { MAX_REDIS_GEO_LATITUDE } from "./rider.constants.js";

export const createRiderProfileSchema = z
    .object({
        licenceNumber: z.string().trim().min(1),
        vehicleModel: z.string().trim().min(1),
        vehicleRegistration: z.string().trim().min(1).nullable().optional()
    })
    .strict();

export const updateRiderStatusSchema = z
    .object({
        status: z.enum([RiderStatus.AVAILABLE, RiderStatus.OFFLINE])
    })
    .strict();


export const updateRiderLocationSchema = z
    .object({
        latitude: z
            .number()
            .min(-MAX_REDIS_GEO_LATITUDE)
            .max(MAX_REDIS_GEO_LATITUDE),
        longitude: z.number().min(-180).max(180)
    })
    .strict();