// Business dates are Philippines calendar dates, not timestamps.
export const today = () =>
  new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
export function addDays(day, count) {
  if (
    typeof day !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
    Number.isNaN(Date.parse(day + "T00:00:00Z")) ||
    new Date(day + "T00:00:00Z").toISOString().slice(0, 10) !== day
  )
    throw new Error("Use an exact business date in YYYY-MM-DD format.");
  const date = new Date(day + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}
export function weekStart(day) {
  const date = new Date(day + "T00:00:00Z");
  return addDays(day, -((date.getUTCDay() + 6) % 7));
}
export function dateRange(period, day = today()) {
  addDays(day, 0); // Validate even presets that otherwise use string slices only.
  const week = weekStart(day);
  switch (period) {
    case "Day":
      return { from: day, to: day };
    case "Week":
      return { from: week, to: day };
    case "Last week":
      return { from: addDays(week, -7), to: addDays(week, -1) };
    case "Month":
      return { from: day.slice(0, 7) + "-01", to: day };
    case "Year":
      return { from: day.slice(0, 4) + "-01-01", to: day };
    default:
      throw new Error("Select a reporting period.");
  }
}
