import { z } from "zod";
import { RiderStatus } from "../../generated/prisma/enums.js";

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
