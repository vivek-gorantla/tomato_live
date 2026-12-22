import {
    hashPassword,
    isWithinBcryptLimit,
    verifyPassword,
    verifyPasswordOrDummy
} from "../../src/lib/password.js";

describe("Password utilities", () => {
    it("hashes and verifies a valid password", async () => {
        const plain = "StrongPass123";
        const hash = await hashPassword(plain);

        expect(hash).not.toBe(plain);
        await expect(verifyPassword(plain, hash)).resolves.toBe(true);
        await expect(verifyPassword("WrongPass123", hash)).resolves.toBe(false);
    });

    it("enforces the 72-byte UTF-8 bcrypt limit for multi-byte characters", async () => {
        // Each emoji is 4 UTF-8 bytes; 19 emojis = 76 bytes (even though length < 72 UTF-16 code units).
        const emojiPassword = "🍅".repeat(19);
        expect(isWithinBcryptLimit(emojiPassword)).toBe(false);
        await expect(hashPassword(emojiPassword)).rejects.toMatchObject({
            statusCode: 400,
            code: "VALIDATION_ERROR"
        });

        const validEmojiPassword = "🍅".repeat(18); // 72 bytes exact
        expect(isWithinBcryptLimit(validEmojiPassword)).toBe(true);
        const hash = await hashPassword(validEmojiPassword);
        await expect(verifyPassword(validEmojiPassword, hash)).resolves.toBe(true);
        await expect(verifyPassword(emojiPassword, hash)).resolves.toBe(false);
    });

    it("returns false for null hash in verifyPasswordOrDummy", async () => {
        await expect(verifyPasswordOrDummy("StrongPass123", null)).resolves.toBe(false);
    });
});
