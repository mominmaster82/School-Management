import { describe, expect, it } from "vitest";
import { parseCsv } from "./csv.js";

describe("CSV parser", () => {
  it("parses quoted Bengali CSV values", () => {
    const parsed = parseCsv("নাম,রোল\n\"আব্দুল, করিম\",\"১\"\n");
    expect(parsed).toEqual([
      ["নাম", "রোল"],
      ["আব্দুল, করিম", "১"],
    ]);
  });

  it("normalizes CRLF and ignores blank trailing rows", () => {
    expect(parseCsv("নাম,রোল\r\nরহিম,2\r\n")).toEqual([
      ["নাম", "রোল"],
      ["রহিম", "2"],
    ]);
  });
});
