import { describe, expect, it } from "vitest";
import { createInitialState, isValidBackup } from "./db.js";

describe("database helpers", () => {
  it("creates a complete initial state", () => {
    const state = createInitialState();
    expect(state.version).toBe(1);
    expect(Array.isArray(state.students)).toBe(true);
    expect(state.attendance).toEqual({});
  });

  it("accepts only valid backup objects", () => {
    const state = createInitialState();
    expect(isValidBackup(state)).toBe(true);
    expect(isValidBackup({ ...state, students: null })).toBe(false);
    expect(isValidBackup(null)).toBe(false);
  });
});
