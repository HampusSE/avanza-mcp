import { z } from "zod";
import { check } from "./domain.ts";

// Lokala prov. Inga av dessa funktioner hämtar uppgifter eller ändrar en delning.
export function returnScale(relative: number | null, unit: string | null, displayed: string) {
  const match = /^([+−-]?\d{1,9})(?:[,.](\d{1,6}))?\s*%$/u.exec(displayed.trim());
  if (unit !== "percentage" || relative === null || !Number.isFinite(relative) || !match)
    return "unknown";
  const decimals = match[2] ?? "";
  const visible = Number(match[1]!.replace("−", "-") + "." + decimals);
  const halfUnit = 0.5 * 10 ** -decimals.length;
  const fits = (value: number) =>
    Math.abs(visible - value) <= halfUnit + Math.abs(visible) * Number.EPSILON;
  const direct = fits(relative);
  const ratio = fits(relative * 100);
  if (direct && ratio) return "ambiguous";
  return direct ? "percent" : ratio ? "ratio" : "mismatch";
}

// Datumen är lokala kalenderdagar, inte tidsstämplar för bankhändelser.
// Räkna på datum i UTC så att sommartid inte lägger till eller tar bort en dag.
export function historyWindows(from: string, to: string, days: number, maxViews: number) {
  z.iso.date().parse(from);
  z.iso.date().parse(to);
  z.int().min(1).max(366).parse(days);
  z.int().min(1).max(12).parse(maxViews);
  const day = 86_400_000;
  const first = Date.parse(from);
  const last = Date.parse(to);
  check(first <= last, "Omvänt datumintervall.");
  const count = Math.ceil(((last - first) / day + 1) / days);
  check(count <= maxViews, "Datumintervallet kräver för många vyer.");
  const date = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  return Array.from({ length: count }, (_, i) => {
    const start = first + i * days * day;
    return { from: date(start), to: date(Math.min(last, start + (days - 1) * day)) };
  });
}
