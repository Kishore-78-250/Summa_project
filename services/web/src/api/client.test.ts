import { describe, expect, it } from "vitest";
import { formatApiErrorMessage } from "./client";

describe("formatApiErrorMessage", () => {
  it("formats FastAPI validation details without exposing object stringification", () => {
    expect(formatApiErrorMessage([
      { loc: ["body", "reason"], msg: "Field required" },
      { loc: ["body", "decision"], msg: "Input should be valid" },
    ], 422)).toBe("reason: Field required; decision: Input should be valid");
  });

  it("preserves API string errors and falls back for unknown response shapes", () => {
    expect(formatApiErrorMessage("Invoice is not awaiting review", 409))
      .toBe("Invoice is not awaiting review");
    expect(formatApiErrorMessage(undefined, 500)).toBe("Request failed (500)");
  });
});
