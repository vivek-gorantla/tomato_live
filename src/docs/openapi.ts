export const openApiSpec: Record<string, unknown> = {
    openapi: "3.0.3",
    info: {
        title: "Tomato Live API",
        version: "1.0.0",
        description:
            "Real-time food order dispatch and live rider tracking backend. Includes idempotent order creation, strict order state machine, signed HMAC-SHA256 webhooks with replay protection, Redis GEO + Lua location ingestion, async BullMQ dispatch with outbox pattern, route-aware 2-order batching, surge-aware zone assignment, SSE live tracking with ETA, and grounded AI support with delay intelligence."
    },
    servers: [
        { url: "/", description: "Current host" },
        { url: "http://localhost:5000", description: "Local development" }
    ],
    tags: [
        { name: "Orders", description: "Order lifecycle & idempotent creation" },
        { name: "Riders", description: "Location ingestion, offers, and accept flow" },
        { name: "Tracking", description: "Real-time SSE tracking & ETA" },
        { name: "Payments", description: "Signed webhook processing" },
        { name: "Dispatch", description: "Zone surge metrics and dispatch helpers" },
        { name: "Support", description: "Grounded AI support assistant & delay intelligence" },
        { name: "Eval", description: "Automated evaluation actor provisioning (env-gated)" },
        { name: "Health", description: "Service liveness and readiness" }
    ],
    components: {
        securitySchemes: {
            bearerAuth: {
                type: "http",
                scheme: "bearer",
                bearerFormat: "JWT"
            }
        },
        schemas: {
            ErrorResponse: {
                type: "object",
                required: ["success", "message", "code"],
                properties: {
                    success: { type: "boolean", example: false },
                    message: { type: "string", example: "Invalid order status transition" },
                    code: { type: "string", example: "INVALID_STATUS_TRANSITION" },
                    requestId: { type: "string" },
                    details: { type: "object", additionalProperties: true }
                }
            },
            Order: {
                type: "object",
                required: ["id", "status", "total"],
                properties: {
                    id: { type: "string", format: "uuid" },
                    status: {
                        type: "string",
                        enum: [
                            "PLACED",
                            "CONFIRMED",
                            "PREPARING",
                            "READY_FOR_PICKUP",
                            "OUT_FOR_DELIVERY",
                            "DELIVERED",
                            "CANCELLED",
                            "REJECTED"
                        ]
                    },
                    total: {
                        type: "integer",
                        description: "Order total in paise (minor currency unit)",
                        example: 25000
                    },
                    totalAmountPaise: { type: "integer", example: 25000 },
                    customerId: { type: "string", format: "uuid" },
                    restaurantId: { type: "string", format: "uuid" },
                    riderId: { type: "string", format: "uuid", nullable: true },
                    deliveryAddress: { type: "string" },
                    deliveryLatitude: { type: "number", nullable: true },
                    deliveryLongitude: { type: "number", nullable: true },
                    items: {
                        type: "array",
                        items: {
                            type: "object",
                            properties: {
                                id: { type: "string", format: "uuid" },
                                menuItemId: { type: "string", format: "uuid" },
                                itemName: { type: "string" },
                                quantity: { type: "integer" },
                                unitPricePaise: { type: "integer" },
                                subtotalPaise: { type: "integer" }
                            }
                        }
                    },
                    createdAt: { type: "string", format: "date-time" },
                    updatedAt: { type: "string", format: "date-time" }
                }
            },
            ZoneSurgeState: {
                type: "object",
                properties: {
                    level: {
                        type: "string",
                        enum: ["NORMAL", "ELEVATED", "HIGH", "CRITICAL"]
                    },
                    multiplier: { type: "number", example: 1.5 },
                    demandCount: { type: "integer", example: 18 },
                    supplyCount: { type: "integer", example: 10 },
                    demandSupplyRatio: { type: "number", example: 1.8 },
                    recommendedRadiusKm: { type: "number", example: 9 },
                    extraBatchDetourKm: { type: "number", example: 1.0 },
                    computedAt: { type: "string", format: "date-time" }
                }
            }
        }
    },
    paths: {
        "/api/v1/health": {
            get: {
                tags: ["Health"],
                summary: "Health check",
                responses: {
                    "200": { description: "Service healthy" }
                }
            }
        },
        "/api/eval/actors": {
            post: {
                tags: ["Eval"],
                summary: "Provision test riders, restaurants, and customers (requires ENABLE_EVAL_HOOKS=true)",
                requestBody: {
                    required: true,
                    content: {
                        "application/json": {
                            schema: {
                                type: "object",
                                required: ["near"],
                                properties: {
                                    riders: { type: "integer", default: 0, example: 5 },
                                    restaurants: { type: "integer", default: 0, example: 1 },
                                    customers: { type: "integer", default: 0, example: 2 },
                                    near: {
                                        type: "object",
                                        required: ["lat", "lng"],
                                        properties: {
                                            lat: { type: "number", example: 12.9716 },
                                            lng: { type: "number", example: 77.5946 }
                                        }
                                    },
                                    rider_capacity: { type: "integer", default: 2, example: 2 }
                                }
                            }
                        }
                    }
                },
                responses: {
                    "201": {
                        description: "Provisioned actors with JWT tokens and seeded Redis GEO/heartbeats",
                        content: {
                            "application/json": {
                                schema: {
                                    type: "object",
                                    properties: {
                                        riders: {
                                            type: "array",
                                            items: {
                                                type: "object",
                                                properties: {
                                                    id: { type: "string", format: "uuid" },
                                                    profile_id: { type: "string", format: "uuid" },
                                                    token: { type: "string" },
                                                    capacity: { type: "integer" }
                                                }
                                            }
                                        },
                                        restaurants: {
                                            type: "array",
                                            items: {
                                                type: "object",
                                                properties: {
                                                    id: { type: "string", format: "uuid" },
                                                    owner_id: { type: "string", format: "uuid" },
                                                    menu_item_id: { type: "string", format: "uuid" },
                                                    token: { type: "string" }
                                                }
                                            }
                                        },
                                        customers: {
                                            type: "array",
                                            items: {
                                                type: "object",
                                                properties: {
                                                    id: { type: "string", format: "uuid" },
                                                    token: { type: "string" }
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        },
        "/api/orders": {
            post: {
                tags: ["Orders"],
                summary: "Create an order idempotently",
                security: [{ bearerAuth: [] }],
                parameters: [
                    {
                        name: "Idempotency-Key",
                        in: "header",
                        required: true,
                        schema: { type: "string" },
                        description: "Unique printable ASCII key (max 128 chars) per logical order"
                    }
                ],
                requestBody: {
                    required: true,
                    content: {
                        "application/json": {
                            schema: {
                                type: "object",
                                required: ["items"],
                                properties: {
                                    restaurantId: { type: "string", format: "uuid" },
                                    restaurant_id: { type: "string", format: "uuid" },
                                    deliveryAddress: { type: "string", example: "123 MG Road, Bengaluru" },
                                    delivery_address: { type: "string" },
                                    deliveryLatitude: { type: "number", example: 12.978 },
                                    deliveryLongitude: { type: "number", example: 77.602 },
                                    dropoff: {
                                        type: "object",
                                        properties: {
                                            lat: { type: "number" },
                                            lng: { type: "number" }
                                        }
                                    },
                                    items: {
                                        type: "array",
                                        items: {
                                            type: "object",
                                            required: ["quantity"],
                                            properties: {
                                                menuItemId: { type: "string", format: "uuid" },
                                                menu_item_id: { type: "string", format: "uuid" },
                                                quantity: { type: "integer", minimum: 1 }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                },
                responses: {
                    "201": {
                        description: "Order created (or replayed with Idempotency-Replayed: true)",
                        content: {
                            "application/json": {
                                schema: { $ref: "#/components/schemas/Order" }
                            }
                        }
                    },
                    "400": { description: "Validation or missing Idempotency-Key" },
                    "409": { description: "Idempotency key conflict or unavailable item" }
                }
            }
        },
        "/api/orders/{id}": {
            get: {
                tags: ["Orders"],
                summary: "Fetch order details (role & ownership checked)",
                security: [{ bearerAuth: [] }],
                parameters: [
                    { name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }
                ],
                responses: {
                    "200": {
                        description: "Order JSON including id, status, and total",
                        content: {
                            "application/json": {
                                schema: { $ref: "#/components/schemas/Order" }
                            }
                        }
                    },
                    "403": { description: "Forbidden" },
                    "404": { description: "Order not found" }
                }
            }
        },
        "/api/orders/{id}/status": {
            post: {
                tags: ["Orders"],
                summary: "Transition order status (supports brief aliases & enforces payment before ACCEPTED)",
                security: [{ bearerAuth: [] }],
                parameters: [
                    { name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }
                ],
                requestBody: {
                    required: true,
                    content: {
                        "application/json": {
                            schema: {
                                type: "object",
                                required: ["status"],
                                properties: {
                                    status: {
                                        type: "string",
                                        enum: [
                                            "ACCEPTED",
                                            "CONFIRMED",
                                            "PREPARING",
                                            "READY",
                                            "READY_FOR_PICKUP",
                                            "PICKED_UP",
                                            "OUT_FOR_DELIVERY",
                                            "DELIVERED",
                                            "CANCELLED",
                                            "REJECTED"
                                        ]
                                    },
                                    note: { type: "string" },
                                    reason: { type: "string" }
                                }
                            }
                        }
                    }
                },
                responses: {
                    "200": {
                        description: "Updated Order JSON",
                        content: {
                            "application/json": {
                                schema: { $ref: "#/components/schemas/Order" }
                            }
                        }
                    },
                    "402": { description: "Payment required before accepting order" },
                    "403": { description: "Role or ownership violation" },
                    "409": { description: "Illegal state transition or concurrency conflict" }
                }
            }
        },
        "/api/orders/{id}/track": {
            get: {
                tags: ["Tracking"],
                summary: "Subscribe to live SSE order tracking stream with ETA updates",
                description:
                    "Authenticate with `Authorization: Bearer <token>` or single-use `?ticket=<opaque>` (obtained from `POST /api/v1/tracking/orders/:orderId/stream-ticket`). Supports `Last-Event-ID` replay buffer. Emits `tracking.snapshot`, `delivery.status_changed`, `rider.location_updated`, and `tracking.completed` events.",
                security: [{ bearerAuth: [] }],
                parameters: [
                    { name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } },
                    { name: "ticket", in: "query", required: false, schema: { type: "string" } },
                    { name: "lastEventId", in: "query", required: false, schema: { type: "string" } },
                    { name: "Last-Event-ID", in: "header", required: false, schema: { type: "string" } }
                ],
                responses: {
                    "200": {
                        description: "Server-Sent Events stream (`text/event-stream`)",
                        content: { "text/event-stream": { schema: { type: "string" } } }
                    },
                    "401": { description: "Missing or invalid token/ticket" },
                    "403": { description: "Not authorized to track this order" }
                }
            }
        },
        "/api/riders/{id}/location": {
            post: {
                tags: ["Riders"],
                summary: "Ingest rider GPS ping (atomic Lua write to Redis GEO + 60s heartbeat + meta hash)",
                security: [{ bearerAuth: [] }],
                parameters: [
                    { name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }
                ],
                requestBody: {
                    required: true,
                    content: {
                        "application/json": {
                            schema: {
                                type: "object",
                                properties: {
                                    lat: { type: "number", example: 12.9716 },
                                    lng: { type: "number", example: 77.5946 },
                                    latitude: { type: "number" },
                                    longitude: { type: "number" },
                                    heading: { type: "number" },
                                    speedMps: { type: "number" },
                                    accuracyM: { type: "number" },
                                    recordedAt: { type: "string", format: "date-time" }
                                }
                            }
                        }
                    }
                },
                responses: {
                    "200": { description: "Location ingested (or ignored if strictly stale)" },
                    "403": { description: "Unauthorized rider" },
                    "409": { description: "Rider is offline" }
                }
            }
        },
        "/api/riders/{id}/offers": {
            get: {
                tags: ["Riders"],
                summary: "List active unexpired pending delivery offers for a rider",
                security: [{ bearerAuth: [] }],
                parameters: [
                    { name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }
                ],
                responses: {
                    "200": {
                        description: "Pending offers",
                        content: {
                            "application/json": {
                                schema: {
                                    type: "object",
                                    properties: {
                                        offers: {
                                            type: "array",
                                            items: {
                                                type: "object",
                                                properties: {
                                                    offer_id: { type: "string", format: "uuid" },
                                                    order_id: { type: "string", format: "uuid" },
                                                    status: { type: "string", example: "PENDING" },
                                                    expires_at: { type: "string", format: "date-time" }
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        },
        "/api/riders/{id}/offers/{offerId}/accept": {
            post: {
                tags: ["Riders"],
                summary: "Atomically accept a pending delivery offer (prevents double assignment & capacity overflow)",
                security: [{ bearerAuth: [] }],
                parameters: [
                    { name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } },
                    { name: "offerId", in: "path", required: true, schema: { type: "string", format: "uuid" } }
                ],
                responses: {
                    "200": { description: "Offer accepted and order assigned" },
                    "403": { description: "Offer belongs to another rider" },
                    "409": { description: "Offer expired, already responded, order already assigned, or rider at capacity" }
                }
            }
        },
        "/api/payments/webhook": {
            post: {
                tags: ["Payments"],
                summary: "Process signed payment provider webhook idempotently",
                parameters: [
                    {
                        name: "X-Signature",
                        in: "header",
                        required: true,
                        schema: { type: "string" },
                        description: 'Format: `t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>`'
                    }
                ],
                requestBody: {
                    required: true,
                    content: {
                        "application/json": {
                            schema: {
                                type: "object",
                                required: ["id", "type", "data"],
                                properties: {
                                    id: { type: "string", example: "evt_001" },
                                    type: {
                                        type: "string",
                                        enum: ["payment.succeeded", "payment.failed"]
                                    },
                                    data: {
                                        type: "object",
                                        required: ["order_id", "amount"],
                                        properties: {
                                            order_id: { type: "string", format: "uuid" },
                                            amount: { type: "number", example: 25000 }
                                        }
                                    }
                                }
                            }
                        }
                    }
                },
                responses: {
                    "200": { description: "Processed or idempotently ignored duplicate event" },
                    "400": { description: "Invalid JSON payload or amount mismatch" },
                    "401": { description: "Missing, malformed, expired/replayed, or invalid HMAC signature" }
                }
            }
        },
        "/api/dispatch/surge": {
            get: {
                tags: ["Dispatch"],
                summary: "Inspect live zone demand/supply surge multiplier & dynamic search radius",
                security: [{ bearerAuth: [] }],
                parameters: [
                    { name: "lat", in: "query", required: true, schema: { type: "number", example: 12.9716 } },
                    { name: "lng", in: "query", required: true, schema: { type: "number", example: 77.5946 } },
                    { name: "radiusKm", in: "query", required: false, schema: { type: "number", example: 5 } }
                ],
                responses: {
                    "200": {
                        description: "Current surge state",
                        content: {
                            "application/json": {
                                schema: {
                                    type: "object",
                                    properties: {
                                        success: { type: "boolean", example: true },
                                        data: { $ref: "#/components/schemas/ZoneSurgeState" }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        },
        "/api/support/ask": {
            post: {
                tags: ["Support"],
                summary: "Ask AI support grounded in real order/delivery tool calls",
                security: [{ bearerAuth: [] }],
                requestBody: {
                    required: true,
                    content: {
                        "application/json": {
                            schema: {
                                type: "object",
                                required: ["question"],
                                properties: {
                                    question: { type: "string", example: "Where is my order and why is it late?" },
                                    orderId: { type: "string", format: "uuid" },
                                    order_id: { type: "string", format: "uuid" }
                                }
                            }
                        }
                    }
                },
                responses: {
                    "200": { description: "Grounded answer with sources, toolsCalled, and unavailableData" },
                    "503": { description: "AI provider not configured" }
                }
            }
        }
    }
};
