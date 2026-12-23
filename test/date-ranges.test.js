import test from "node:test";
import assert from "node:assert/strict";
import { dateRange, weekStart } from "../web/date-ranges.js";
test("report presets use inclusive Manila calendar dates and Monday billing weeks", () => {
  assert.deepEqual(dateRange("Day", "2026-12-20"), {
    from: "2026-12-20",
    to: "2026-12-20",
  });
  assert.deepEqual(dateRange("Week", "2026-12-20"), {
    from: "2026-12-14",
    to: "2026-12-20",
  });
  assert.deepEqual(dateRange("Last week", "2027-01-01"), {
    from: "2026-12-21",
    to: "2026-12-27",
  });
  assert.deepEqual(dateRange("Month", "2024-02-29"), {
    from: "2024-02-01",
    to: "2024-02-29",
  });
  assert.deepEqual(dateRange("Year", "2027-01-01"), {
    from: "2027-01-01",
    to: "2027-01-01",
  });
  assert.equal(weekStart("2026-12-21"), "2026-12-21");
});
