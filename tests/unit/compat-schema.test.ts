import { OrderStatus } from "../../src/generated/prisma/enums.js";
import {
    compatCreateOrderSchema,
    compatRiderLocationSchema,
    compatUpdateOrderStatusSchema,
    evalActorsSchema
} from "../../src/modules/compat/compat.schema.js";
import { evalPaymentWebhookSchema } from "../../src/modules/payments/webhooks/eval-webhook.service.js";
import { getTransitionRule } from "../../src/modules/orders/order.state-machine.js";

const SAMPLE_UUID = "11111111-1111-4111-8111-111111111111";

describe("compat contract schemas & transitions", () => {
    it("maps brief status aliases to internal OrderStatus values", () => {
        expect(compatUpdateOrderStatusSchema.parse({ status: "ACCEPTED" }).status).toBe(
            OrderStatus.CONFIRMED
        );
        expect(compatUpdateOrderStatusSchema.parse({ status: "READY" }).status).toBe(
            OrderStatus.READY_FOR_PICKUP
        );
        expect(compatUpdateOrderStatusSchema.parse({ status: "PICKED_UP" }).status).toBe(
            OrderStatus.OUT_FOR_DELIVERY
        );
        expect(compatUpdateOrderStatusSchema.parse({ status: "delivered" }).status).toBe(
            OrderStatus.DELIVERED
        );
        expect(
            compatUpdateOrderStatusSchema.safeParse({ status: "TELEPORTED" }).success
        ).toBe(false);
    });

    it("permits direct CONFIRMED -> READY_FOR_PICKUP transition", () => {
        expect(
            getTransitionRule(OrderStatus.CONFIRMED, OrderStatus.READY_FOR_PICKUP)
        ).not.toBeNull();
    });

    it("accepts snake_case and camelCase create order payloads", () => {
        const snake = compatCreateOrderSchema.safeParse({
            restaurant_id: SAMPLE_UUID,
            delivery_address: "123 MG Road, Bengaluru",
            dropoff: { lat: 12.97, lng: 77.59 },
            items: [{ menu_item_id: SAMPLE_UUID, quantity: 2 }]
        });
        expect(snake.success).toBe(true);

        const camel = compatCreateOrderSchema.safeParse({
            restaurantId: SAMPLE_UUID,
            deliveryAddress: "123 MG Road, Bengaluru",
            deliveryLatitude: 12.97,
            deliveryLongitude: 77.59,
            items: [{ menuItemId: SAMPLE_UUID, quantity: 1 }]
        });
        expect(camel.success).toBe(true);
    });

    it("accepts lat/lng and latitude/longitude location pings", () => {
        expect(compatRiderLocationSchema.safeParse({ lat: 12.97, lng: 77.59 }).success).toBe(
            true
        );
        expect(
            compatRiderLocationSchema.safeParse({ latitude: 12.97, longitude: 77.59 }).success
        ).toBe(true);
        expect(compatRiderLocationSchema.safeParse({ lat: 12.97 }).success).toBe(false);
    });

    it("validates eval actors and webhook schemas", () => {
        expect(
            evalActorsSchema.parse({
                riders: 5,
                restaurants: 2,
                customers: 3,
                near: { lat: 12.97, lng: 77.59 },
                rider_capacity: 2
            }).rider_capacity
        ).toBe(2);

        expect(
            evalPaymentWebhookSchema.safeParse({
                id: "evt_1",
                type: "payment.succeeded",
                data: { order_id: SAMPLE_UUID, amount: 25000 }
            }).success
        ).toBe(true);
    });
});
