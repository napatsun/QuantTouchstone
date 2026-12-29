import { expect, it } from "vitest";

import {
  formatChange,
  formatDate,
  formatDateTime,
  formatPrice,
  formatPValue,
  formatSharpe,
  formatTime,
} from "../lib/format";

it("writes dates and times as in spec 09, section 8", () => {
  expect(formatDate("2026-12-22", "th")).toBe("22 ธ.ค. 2026");
  expect(formatDate("2026-12-22", "en")).toBe("22 Dec 2026");
  expect(formatDate("2026-09-01", "en")).toBe("1 Sep 2026");
  expect(formatTime("2026-12-22T14:30:00Z", "th")).toBe("21:30 น.");
  expect(formatTime("2026-12-22T14:30:00Z", "en")).toBe("21:30 ICT");
  expect(formatDateTime("2026-12-22T17:05:00Z", "en")).toBe("23 Dec 2026 00:05 ICT");
});

it.each([
  [formatChange, 0.0125, "+1.25%"],
  [formatChange, -0.5, "−50.00%"],
  [formatChange, 0, "0.00%"],
  [formatChange, -0.000001, "0.00%"],
  [formatChange, 12.5, "+1,250.00%"],
  [formatPrice, 1234.5, "1,234.50"],
  [formatPrice, 1, "1.00"],
  [formatPrice, 0.12345, "0.1235"],
  [formatPrice, 0, "0.00"],
  [formatSharpe, -0.456, "−0.46"],
  [formatSharpe, -0.001, "0.00"],
  [formatPValue, 0.118, "0.118"],
  [formatPValue, 0.001, "0.001"],
  [formatPValue, 0.0009, "< 0.001"],
])("writes numbers: %o", (format, value, text) => {
  expect(format(value)).toBe(text);
});
