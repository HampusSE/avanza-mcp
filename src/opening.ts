export const companies = [
  { book: "5247", name: "Investor B" },
  { book: "5269", name: "Volvo B" },
  { book: "5255", name: "SEB A" },
] as const;
export type Company = (typeof companies)[number];
export const minute = 60_000;
// Nasdaq Stockholm, aktier. Uppdatera schemat inför varje nytt kalenderår.
const holidays = new Set([
  "2026-01-01",
  "2026-01-06",
  "2026-04-03",
  "2026-04-06",
  "2026-05-01",
  "2026-05-14",
  "2026-06-19",
  "2026-12-24",
  "2026-12-25",
  "2026-12-31",
  "2027-01-01",
  "2027-01-06",
  "2027-03-26",
  "2027-03-29",
  "2027-05-06",
  "2027-06-25",
  "2027-12-24",
  "2027-12-31",
]);
const stockholm = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Stockholm",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
export function startTime(day: string) {
  if (holidays.has(day)) throw Error("Stängd handelsdag i Stockholm.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw Error("Ange handelsdag som ÅÅÅÅ-MM-DD.");
  for (const hour of ["07", "08"]) {
    const t = Date.parse(day + "T" + hour + ":00:00Z");
    if (
      Number.isFinite(t) &&
      stockholm.format(t) === day + " 09:00" &&
      ![0, 6].includes(new Date(t).getUTCDay())
    )
      return t;
  }
  throw Error("Kontrollera handelsdagen.");
}
