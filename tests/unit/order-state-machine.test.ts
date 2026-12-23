import { OrderStatus, Role } from "../../src/generated/prisma/enums.js";
import {
    assertOrderTransitionAllowed,
    type OrderTransitionContext
} from "../../src/modules/orders/order.state-machine.js";
import { AppError } from "../../src/shared/errors/app-error.js";

function makeOrder(
    status: OrderStatus,
    overrides: Partial<OrderTransitionContext> = {}
): OrderTransitionContext {
    return {
        id: "order-1",
        status,
        customerId: "cust-1",
        restaurantOwnerId: "owner-1",
        riderId: "rider-1",
        ...overrides
    };
}

function expectAppError(fn: () => void, statusCode: number, code: string) {
    try {
        fn();
        throw new Error("Expected AppError to be thrown");
    } catch (error) {
        expect(error).toBeInstanceOf(AppError);
        const appErr = error as AppError;
        expect(appErr.statusCode).toBe(statusCode);
        expect(appErr.code).toBe(code);
    }
}

describe("order.state-machine", () => {
    it("allows the full happy-path lifecycle with valid roles and ownership", () => {
        expect(() =>
            assertOrderTransitionAllowed(
                makeOrder(OrderStatus.PLACED),
                OrderStatus.CONFIRMED,
                { id: "owner-1", role: Role.RESTAURANT }
            )
        ).not.toThrow();

        expect(() =>
            assertOrderTransitionAllowed(
                makeOrder(OrderStatus.CONFIRMED),
                OrderStatus.PREPARING,
                { id: "owner-1", role: Role.RESTAURANT }
            )
        ).not.toThrow();

        expect(() =>
            assertOrderTransitionAllowed(
                makeOrder(OrderStatus.PREPARING),
                OrderStatus.READY_FOR_PICKUP,
                { id: "owner-1", role: Role.RESTAURANT }
            )
        ).not.toThrow();

        expect(() =>
            assertOrderTransitionAllowed(
                makeOrder(OrderStatus.READY_FOR_PICKUP),
                OrderStatus.OUT_FOR_DELIVERY,
                { id: "rider-1", role: Role.RIDER }
            )
        ).not.toThrow();

        expect(() =>
            assertOrderTransitionAllowed(
                makeOrder(OrderStatus.OUT_FOR_DELIVERY),
                OrderStatus.DELIVERED,
                { id: "rider-1", role: Role.RIDER }
            )
        ).not.toThrow();
    });

    it("rejects unauthorized roles and non-owners with 403", () => {
        // Customer cannot confirm
        expectAppError(
            () =>
                assertOrderTransitionAllowed(
                    makeOrder(OrderStatus.PLACED),
                    OrderStatus.CONFIRMED,
                    { id: "cust-1", role: Role.CUSTOMER }
                ),
            403,
            "ORDER_FORBIDDEN"
        );

        // Other restaurant cannot accept
        expectAppError(
            () =>
                assertOrderTransitionAllowed(
                    makeOrder(OrderStatus.PLACED),
                    OrderStatus.CONFIRMED,
                    { id: "owner-2", role: Role.RESTAURANT }
                ),
            403,
            "ORDER_FORBIDDEN"
        );

        // Rider cannot confirm
        expectAppError(
            () =>
                assertOrderTransitionAllowed(
                    makeOrder(OrderStatus.PLACED),
                    OrderStatus.CONFIRMED,
                    { id: "rider-1", role: Role.RIDER }
                ),
            403,
            "ORDER_FORBIDDEN"
        );

        // Restaurant cannot mark out for delivery
        expectAppError(
            () =>
                assertOrderTransitionAllowed(
                    makeOrder(OrderStatus.READY_FOR_PICKUP),
                    OrderStatus.OUT_FOR_DELIVERY,
                    { id: "owner-1", role: Role.RESTAURANT }
                ),
            403,
            "ORDER_FORBIDDEN"
        );

        // Unassigned rider cannot mark delivered
        expectAppError(
            () =>
                assertOrderTransitionAllowed(
                    makeOrder(OrderStatus.OUT_FOR_DELIVERY),
                    OrderStatus.DELIVERED,
                    { id: "rider-other", role: Role.RIDER }
                ),
            403,
            "ORDER_FORBIDDEN"
        );

        // Restaurant cannot cancel while still PLACED (must use REJECTED)
        expectAppError(
            () =>
                assertOrderTransitionAllowed(
                    makeOrder(OrderStatus.PLACED),
                    OrderStatus.CANCELLED,
                    { id: "owner-1", role: Role.RESTAURANT }
                ),
            403,
            "ORDER_FORBIDDEN"
        );
    });

    it("allows both customer and restaurant owner to cancel from CONFIRMED", () => {
        expect(() =>
            assertOrderTransitionAllowed(
                makeOrder(OrderStatus.CONFIRMED),
                OrderStatus.CANCELLED,
                { id: "cust-1", role: Role.CUSTOMER }
            )
        ).not.toThrow();

        expect(() =>
            assertOrderTransitionAllowed(
                makeOrder(OrderStatus.CONFIRMED),
                OrderStatus.CANCELLED,
                { id: "owner-1", role: Role.RESTAURANT }
            )
        ).not.toThrow();
    });

    it("rejects skipped, backward, and terminal state transitions with 409", () => {
        expectAppError(
            () =>
                assertOrderTransitionAllowed(
                    makeOrder(OrderStatus.PLACED),
                    OrderStatus.PREPARING,
                    { id: "owner-1", role: Role.RESTAURANT }
                ),
            409,
            "INVALID_STATUS_TRANSITION"
        );

        expectAppError(
            () =>
                assertOrderTransitionAllowed(
                    makeOrder(OrderStatus.PREPARING),
                    OrderStatus.CONFIRMED,
                    { id: "owner-1", role: Role.RESTAURANT }
                ),
            409,
            "INVALID_STATUS_TRANSITION"
        );

        expectAppError(
            () =>
                assertOrderTransitionAllowed(
                    makeOrder(OrderStatus.DELIVERED),
                    OrderStatus.PREPARING,
                    { id: "admin-1", role: Role.ADMIN }
                ),
            409,
            "INVALID_STATUS_TRANSITION"
        );

        expectAppError(
            () =>
                assertOrderTransitionAllowed(
                    makeOrder(OrderStatus.CANCELLED),
                    OrderStatus.CONFIRMED,
                    { id: "admin-1", role: Role.ADMIN }
                ),
            409,
            "INVALID_STATUS_TRANSITION"
        );

        expectAppError(
            () =>
                assertOrderTransitionAllowed(
                    makeOrder(OrderStatus.REJECTED),
                    OrderStatus.CONFIRMED,
                    { id: "admin-1", role: Role.ADMIN }
                ),
            409,
            "INVALID_STATUS_TRANSITION"
        );

        expectAppError(
            () =>
                assertOrderTransitionAllowed(
                    makeOrder(OrderStatus.PREPARING),
                    OrderStatus.CANCELLED,
                    { id: "cust-1", role: Role.CUSTOMER }
                ),
            409,
            "INVALID_STATUS_TRANSITION"
        );
    });
});
