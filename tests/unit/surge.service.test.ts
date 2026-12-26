import { classifySurgeFromCounts } from "../../src/modules/dispatch/surge.service.js";

describe("surge-aware zone classification", () => {
    it("classifies NORMAL when supply exceeds demand", () => {
        const state = classifySurgeFromCounts(4, 10);
        expect(state.level).toBe("NORMAL");
        expect(state.multiplier).toBe(1.0);
        expect(state.recommendedRadiusKm).toBe(5);
        expect(state.extraBatchDetourKm).toBe(0);
    });

    it("classifies ELEVATED when demand equals or slightly exceeds supply", () => {
        const state = classifySurgeFromCounts(12, 10);
        expect(state.level).toBe("ELEVATED");
        expect(state.multiplier).toBe(1.25);
        expect(state.recommendedRadiusKm).toBe(7);
        expect(state.extraBatchDetourKm).toBe(0.5);
    });

    it("classifies HIGH when demand/supply ratio is between 1.5 and 2.5", () => {
        const state = classifySurgeFromCounts(18, 10);
        expect(state.level).toBe("HIGH");
        expect(state.multiplier).toBe(1.5);
        expect(state.recommendedRadiusKm).toBe(9);
        expect(state.extraBatchDetourKm).toBe(1.0);
    });

    it("classifies CRITICAL when ratio >= 2.5 or zero supply with active demand", () => {
        const highRatio = classifySurgeFromCounts(30, 10);
        expect(highRatio.level).toBe("CRITICAL");
        expect(highRatio.multiplier).toBe(2.0);
        expect(highRatio.recommendedRadiusKm).toBe(12);
        expect(highRatio.extraBatchDetourKm).toBe(1.5);

        const zeroSupply = classifySurgeFromCounts(5, 0);
        expect(zeroSupply.level).toBe("CRITICAL");
        expect(zeroSupply.multiplier).toBe(2.0);
        expect(zeroSupply.supplyCount).toBe(0);
    });
});
