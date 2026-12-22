
import request from "supertest";
import app from "../src/app";

describe("Tomato Live API", () => {
    it("should return 404 for unknown routes", async () => {
        const response = await request(app)
            .get("/api/v1/unknown");

        expect(response.status).toBe(404);
        expect(response.body.success).toBe(false);
        expect(response.body.code).toBe("ROUTE_NOT_FOUND");
    });
});
