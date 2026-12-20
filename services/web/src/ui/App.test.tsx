import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { App } from "./App";

describe("Invoice operations", () => {
  it("shows a sign-in workspace before protected pages", async () => {
    localStorage.removeItem("invoice-token");
    render(<App />);
    expect(await screen.findByText("Sign in to your workspace")).toBeInTheDocument();
    expect(screen.getByLabelText(/Work email/)).toBeInTheDocument();
  });
});
