import type { Page } from "playwright-core";
import { bankOrigin, overviewUrl } from "./bank-navigation.ts";
import type { Interval } from "./history.ts";
import type { Portfolio } from "./domain.ts";
import type { Extras } from "./portfolio.ts";
import { scaleOptions, confirmScale, independentOptions, periodChecks } from "./returns.ts";

// Ändra bara datumfilter i den avgränsade transaktionsfliken. Ett lyckat
// fältbyte säger inget om datan. historyView kräver fortfarande exakt källintervall.
export async function chooseDates(
  page: Page,
  range: Interval,
  stop: () => boolean,
  probe: NonNullable<Extras["historyProbe"]>,
  displayed: () => Interval | undefined = () => undefined,
) {
  const active = () =>
    !stop() && !page.isClosed() && page.url() === bankOrigin + "/min-ekonomi/transaktioner.html";
  const input = page.locator(
    "input:is(:not([type]),[type=text],[type=date]):not([formaction]):not([form]):not(a *)",
  );
  const date = (name: RegExp, keys: string[]) => {
    const marked = page.locator(
      keys
        .flatMap((key) =>
          ["id", "name", "formcontrolname", "data-e2e"].map(
            (attr) => "input[" + attr + '="' + key + '" i]',
          ),
        )
        .join(","),
    );
    return page.getByLabel(name).or(marked).and(input).filter({ visible: true });
  };
  let from = date(
    /^(?:Från(?: och med)?(?: datum)?|Fråndatum|Startdatum|Fr\.?\s*o\.?\s*m\.?)\s*:?$/i,
    ["fromDate", "dateFrom", "startDate", "from-date", "date-from", "start-date"],
  );
  let to = date(/^(?:Till(?: och med)?(?: datum)?|Tilldatum|Slutdatum|T\.?\s*o\.?\s*m\.?)\s*:?$/i, [
    "toDate",
    "dateTo",
    "endDate",
    "to-date",
    "date-to",
    "end-date",
  ]);
  const button = (name: RegExp) =>
    page
      .getByRole("button", { name })
      .and(
        page.locator(
          "button:not([formaction]):not([form]):not([type=submit]):not(a *):not([contenteditable=true] *)",
        ),
      )
      .filter({ visible: true });
  const opts = { timeout: 1000 };
  const safeClick = async (control: ReturnType<typeof button>) => {
    if ((await control.count()) !== 1 || !(await control.isEnabled(opts))) return false;
    const safe = await control.evaluate(
      (b) =>
        b instanceof HTMLButtonElement &&
        (!b.form || b.type === "button") &&
        !b.closest("th,[role=columnheader],[aria-sort],[aria-disabled=true]"),
      undefined,
      opts,
    );
    if (!safe || !active()) return false;
    await control.click(opts);
    return true;
  };
  const expand = button(
    /^(?:Välj (?:tids)?period|Välj datum(?:intervall)?|Anpassad period|Eget (?:datum)?intervall|Visa datumfilter|Filtrera på datum|Datumintervall|Ange datum|Annan period|Ändra datumintervall|Öppna datumfilter|Visa transaktionsfilter)$/i,
  );
  // En datumrubrik i en tabell kan vara sortering. Tillåt bara en tydlig
  // menyknapp eller en knapp som återger bankens exakta, senaste intervall.
  const popup = button(/^(?:Datum|Period|Tidsperiod)$/i).and(
    page.locator(
      "button:is([aria-haspopup=dialog],[aria-haspopup=menu],[aria-haspopup=listbox],[aria-expanded]):not(th *):not([role=columnheader] *)",
    ),
  );
  const picker = () => {
    const source = displayed();
    const preset = button(
      /^(?:(?:Datum|Period|Tidsperiod)\s*:\s*)?(?:Senaste (?:\d{1,3} dagarna|veckan|månaden|året)|Denna månad|Innevarande månad|Förra månaden|I år)$/i,
    ).and(
      page.locator(
        "main button:is([aria-expanded],[aria-haspopup],[aria-controls]),[role=main] button:is([aria-expanded],[aria-haspopup],[aria-controls])",
      ),
    );
    const base = expand.or(popup).or(preset);
    if (!source || ![source.from, source.to].every((v) => /^\d{4}-\d\d-\d\d$/.test(v))) return base;
    const swedish = (iso: string) => {
      const month = [
        "januari",
        "februari",
        "mars",
        "april",
        "maj",
        "juni",
        "juli",
        "augusti",
        "september",
        "oktober",
        "november",
        "december",
      ][Number(iso.slice(5, 7)) - 1];
      if (!month) return iso;
      const day = Number(iso.slice(8));
      return (
        "(?:" +
        iso +
        "|" +
        (day < 10 ? "0?" : "") +
        day +
        "\\s+(?:" +
        month +
        "|" +
        month.slice(0, 3) +
        "\\.?)\\s+" +
        iso.slice(0, 4) +
        ")"
      );
    };
    return base.or(
      button(
        new RegExp(
          "^(?:(?:Datum|Period|Tidsperiod|Datumintervall|Välj datumintervall)\\s*:?\\s*)?(?:Från\\s+)?" +
            swedish(source.from) +
            "\\s*(?:-|–|—|till)\\s*" +
            swedish(source.to) +
            "$",
          "i",
        ),
      ).and(page.locator("button:not(th *):not([role=columnheader] *)")),
    );
  };
  const custom = button(
    /^(?:Anpassad period|Eget datumintervall|Eget intervall|Egen period|Välj datumintervall|Välj egna datum|Annat datumintervall)$/i,
  ).and(page.locator(":is(dialog,[role=dialog],[role=menu],[role=listbox]) button"));
  let panelId: string | null = null;
  let panelTried = false,
    opened = false,
    selected = false;
  const end = performance.now() + 4000;
  while (active() && performance.now() < end) {
    const [a, b] = await Promise.all([from.count(), to.count()]);
    if (a > 1 || b > 1) {
      probe.controls = "ambiguous";
      return;
    }
    if (a === 1 && b === 1) break;
    if (!a && !b) {
      // Två omärkta datumfält får bara identifieras i ett avgränsat
      // datumfilter med exakt samma värden som det besvarade intervallet.
      const current = displayed();
      if (current && current.from !== current.to) {
        const group = page
          .locator('fieldset,[role="group"],dialog,[role="dialog"]')
          .filter({
            has: page
              .locator("legend,h2,h3,[role=heading]")
              .filter({ hasText: /^(?:Period|Datumintervall|Datumfilter|Välj datumintervall)$/i }),
          })
          .filter({ visible: true });
        const pair = group.locator("input[type=date]").and(input).filter({ visible: true });
        if ((await group.count()) === 1 && (await pair.count()) === 2) {
          const values = await pair.evaluateAll((nodes) =>
            nodes.map((el) =>
              el instanceof HTMLInputElement &&
              !el.closest("form,[contenteditable=true]") &&
              !el.labels?.length &&
              !el.hasAttribute("aria-label") &&
              !el.hasAttribute("aria-labelledby")
                ? el.value
                : null,
            ),
          );
          if (values[0] === current.from && values[1] === current.to) {
            from = pair.nth(0);
            to = pair.nth(1);
            break;
          }
        }
      }
    }
    if (!a && !b && !selected) {
      let target: ReturnType<typeof button> = opened ? custom : picker();
      if (!panelTried && !opened && !(await target.count()))
        target = button(/^(?:Visa|Öppna) filter$/i).and(
          page.locator("main button[aria-expanded=false], [role=main] button[aria-expanded=false]"),
        );
      const n = await target.count();
      if (n > 1) {
        probe.controls = "ambiguous";
        return;
      }
      if (n === 1) {
        const panel: number = await target.and(button(/^(?:Visa|Öppna) filter$/i)).count();
        if (panel) panelTried = true;
        if (opened || (await target.and(custom).count())) selected = true;
        opened = !panel;
        const controlled = await target.getAttribute("aria-controls", opts);
        if (
          (await target.getAttribute("aria-expanded", opts)) !== "true" &&
          (await safeClick(target))
        ) {
          probe.openedFilter = true;
          if (controlled) panelId = controlled;
        }
      }
    }
    await page.waitForTimeout(100);
  }
  if (!active()) return;
  if ((await from.count()) !== 1 || (await to.count()) !== 1) {
    probe.controls = "not_found";
    const count = await input
      .filter({ visible: true })
      .evaluateAll(
        (nodes) =>
          nodes.filter(
            (n) =>
              n instanceof HTMLInputElement &&
              (n.type === "date" ||
                /^\d{4}-\d\d-\d\d$/.test(n.value) ||
                /^(?:åååå|yyyy)-mm-dd$/i.test(n.placeholder)),
          ).length,
      );
    probe.layout =
      count > 2
        ? "many_fields"
        : count === 2
          ? "date_pair"
          : count
            ? "one_field"
            : (await button(/datum|period|\d{4}-\d\d-\d\d/i).count())
              ? "date_button"
              : (await page
                    .locator('[role="grid"],[class*="datepicker" i], [class*="date-picker" i]')
                    .filter({ visible: true })
                    .count())
                ? "custom_calendar"
                : "none";
    if (probe.layout === "date_button") {
      const dateButton = button(/datum|period|\d{4}-\d\d-\d\d/i);
      probe.dateControl = (await dateButton
        .and(page.locator("th button,[role=columnheader] button"))
        .count())
        ? "column"
        : (await button(/\d{4}-\d\d-\d\d.*\d{4}-\d\d-\d\d/i).count())
          ? "iso_pair"
          : (await button(/\d{4}-\d\d-\d\d/i).count())
            ? "iso_single"
            : (await dateButton
                  .and(page.locator("button[aria-haspopup],button[aria-expanded]"))
                  .count())
              ? "calendar"
              : (await button(/period/i).count())
                ? "period"
                : "other";
    }
    return;
  }
  if (await from.and(to).count()) {
    probe.controls = "ambiguous";
    return;
  }
  const compatible = (el: Element) =>
    el instanceof HTMLInputElement &&
    (el.type === "date" ||
      /^\d{4}-\d\d-\d\d$/.test(el.value) ||
      (!el.value && /^(?:åååå|yyyy)-mm-dd$/i.test(el.placeholder)));
  if (
    !(await from.evaluate(compatible, undefined, opts)) ||
    !(await to.evaluate(compatible, undefined, opts))
  ) {
    probe.controls = "not_editable";
    return;
  }
  if (!(await from.isEditable(opts)) || !(await to.isEditable(opts))) {
    probe.controls = "not_editable";
    return;
  }
  const initial = await to.inputValue(opts);
  const pairs = [
    [from, range.from],
    [to, range.to],
  ] as const;
  for (const [field, value] of initial && range.from > initial ? [...pairs].reverse() : pairs) {
    if (!active()) return;
    if ((await field.inputValue(opts)) !== value) {
      probe.controls = "edited";
      await field.fill(value, opts);
      if (active()) await field.blur(opts);
    }
  }
  if (!active()) return;
  await page.waitForTimeout(250);
  if (!active()) return;
  if ((await from.inputValue(opts)) !== range.from || (await to.inputValue(opts)) !== range.to) {
    probe.controls = "value_mismatch";
    return;
  }
  // Datumväljare med egen bekräftelseknapp. Tillåt de korta etiketterna
  // endast när båda fälten finns i samma namngivna datumdialog.
  const dateDialogs = page
    .locator("dialog,[role=dialog],fieldset,[role=group],[role=menu]")
    .filter({ visible: true })
    .filter({ has: from })
    .filter({ has: to });
  if ((await dateDialogs.count()) === 1) {
    const confirm = dateDialogs
      .getByRole("button", {
        name: /^(Klar|Klart|OK|Välj|Välj period|Bekräfta datum|Visa perioden|Använd period|Uppdatera datum)$/i,
      })
      .filter({ visible: true });
    const count = await confirm.count();
    if (count) {
      probe.applyControl = count > 1 ? "ambiguous" : "blocked";
      if (count !== 1) return;
      const dialog = await dateDialogs.elementHandle(opts);
      const handle = await confirm.elementHandle(opts);
      try {
        const safe = await handle.evaluate(
          (b, { root, range }) => {
            if (
              !(b instanceof HTMLButtonElement) ||
              b.form ||
              b.hasAttribute("formaction") ||
              b.hasAttribute("form") ||
              b.hasAttribute("aria-controls") ||
              b.closest("a,form,nav,[contenteditable=true],[aria-disabled=true]") ||
              !root.contains(b) ||
              root.querySelector("textarea,form,[contenteditable=true],input[type=password]")
            )
              return false;
            const inputs = [...root.querySelectorAll("input")];
            if (
              inputs.length !== 2 ||
              inputs.some(
                (n) =>
                  n.form || !n.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
              )
            )
              return false;
            if (
              inputs
                .map((n) => n.value)
                .sort()
                .join("/") !== [range.from, range.to].join("/")
            )
              return false;
            const heading =
              root.getAttribute("aria-label") ??
              root.querySelector("legend,h1,h2,h3,[role=heading]")?.textContent;
            return (
              !!heading &&
              /^(Datum|Period|Datumintervall|Anpassad period|Datumfilter|Välj datumintervall|Välj period|Från och till)$/i.test(
                heading.trim(),
              )
            );
          },
          { root: dialog, range },
        );
        if (safe && active() && (await handle.isEnabled())) {
          await handle.click(opts);
          probe.applyControl = "date_panel";
          probe.controls = "applied";
        }
      } finally {
        await dialog.dispose();
        await handle.dispose();
      }
      return;
    }
  }
  const apply = button(
    /^(?:Visa transaktioner|Filtrera transaktioner|Tillämpa datumfilter|Visa vald period|Tillämpa period|Uppdatera transaktioner)$/i,
  );
  if (await apply.count()) {
    if (await safeClick(apply)) probe.controls = "applied";
    else if (active()) probe.applyControl = "blocked";
    return;
  }
  // En kort knapptext får bara användas i samma avgränsade datumfilter.
  // Fält och knapp kontrolleras tillsammans efter att båda datumen har satts.
  const name =
    /^(?:Visa(?: resultat)?|Tillämpa(?: filter)?|Filtrera|Sök|Använd(?: filter)?|Verkställ|Uppdatera|Visa transaktioner)(?: \(\d+\))?$/i;
  const associated = page
    .getByRole("button", { name })
    .and(
      page.locator(
        "button[type=button][form]:not([formaction]):not(a *):not([contenteditable=true] *)",
      ),
    )
    .filter({ visible: true });
  const inPanel =
    panelId && /^[a-z][\w-]{0,80}$/i.test(panelId)
      ? button(name).and(page.locator("#" + panelId + " button"))
      : associated;
  const action = associated
    .or(inPanel)
    .or(
      button(name).and(
        page.locator(
          'fieldset button, dialog button, [role=dialog] button, [role=group] button, form button, [class*="filter" i] button, [data-e2e*="filter" i] button,button[aria-controls]',
        ),
      ),
    );
  const n = await action.count();
  if (n !== 1) {
    probe.applyControl =
      n > 1
        ? "ambiguous"
        : (await page.getByRole("button", { name }).count())
          ? "blocked"
          : "missing";
    return;
  }
  const [a, b] = await Promise.all([from.elementHandle(opts), to.elementHandle(opts)]);
  try {
    const same = await action.evaluate(
      (node, { a, b, range, panelId }) => {
        if (
          !(a instanceof HTMLInputElement) ||
          !(b instanceof HTMLInputElement) ||
          !a.isConnected ||
          !b.isConnected ||
          a.value !== range.from ||
          b.value !== range.to
        )
          return "detached" as const;
        if (node.closest("a,th,[role=columnheader],[aria-disabled=true],[contenteditable=true]"))
          return "unsafe" as const;
        if (a.form !== b.form) return "different_form" as const;
        if (node instanceof HTMLButtonElement && node.hasAttribute("form")) {
          const form = node.form;
          return (
            (!!form &&
              node.type === "button" &&
              !node.hasAttribute("aria-controls") &&
              !node.closest("form") &&
              form === a.form &&
              form === b.form &&
              form.contains(a) &&
              form.contains(b) &&
              !!form.id &&
              document.querySelectorAll("#" + CSS.escape(form.id)).length === 1 &&
              !form.querySelector("table,textarea,[contenteditable=true],input[type=password]")) ||
            ("different_form" as const)
          );
        }
        const controlled = node.getAttribute("aria-controls");
        if (controlled) {
          if (!/^[a-z][\w-]{0,80}$/i.test(controlled) || node.closest("form"))
            return "target" as const;
          const targets = document.querySelectorAll("#" + controlled);
          const filter = targets[0];
          return (
            (targets.length === 1 &&
              !!filter &&
              filter.matches(
                'fieldset,dialog,[role=dialog],[role=group],[class*="filter" i],[data-e2e*="filter" i]',
              ) &&
              filter.contains(a) &&
              filter.contains(b) &&
              !filter.querySelector(
                "table,textarea,[contenteditable=true],input[type=password]",
              )) ||
            ("target" as const)
          );
        }
        // Datumknappen som öppnade panelen kan själv ange vilket område den styr.
        if (panelId && /^[a-z][\w-]{0,80}$/i.test(panelId)) {
          const panels = document.querySelectorAll("#" + panelId),
            panel = panels[0];
          if (
            panels.length === 1 &&
            panel &&
            panel.contains(node) &&
            panel.contains(a) &&
            panel.contains(b) &&
            !panel.closest("form,nav,header,aside") &&
            !panel.querySelector("table,textarea,form,[contenteditable=true]") &&
            panel.querySelectorAll("input").length === 2 &&
            !a.form &&
            !b.form &&
            /^(Tillämpa|Visa resultat|Använd|Filtrera)( filter)?$/i.test(node.textContent.trim())
          )
            return true;
        }
        for (let el = node.parentElement; el && el !== document.body; el = el.parentElement) {
          if (
            !el.matches(
              'fieldset,dialog,[role=dialog],[role=group],form,[class*="filter" i],[data-e2e*="filter" i]',
            )
          )
            continue;
          if (!el.contains(a) || !el.contains(b)) continue;
          if (el.querySelector("textarea,[contenteditable=true],input[type=password]"))
            return "other_fields" as const;
          const tables = [...el.querySelectorAll("table")];
          // En kalender är ett datumreglage. Någon annan tabell, inklusive
          // historiken, gör området för brett för att använda en kort knapptext.
          if (tables.length) {
            if (
              el.querySelectorAll("input").length !== 2 ||
              el.querySelector("select,form") ||
              !/^(Tillämpa|Visa resultat|Använd|Filtrera)( filter)?$/i.test(node.textContent.trim())
            )
              return "other_fields" as const;
            if (
              tables.length > 2 ||
              !tables.every((t) => {
                const cells = [...t.querySelectorAll("tbody td")];
                return (
                  t.getAttribute("role") === "grid" &&
                  !t.contains(node) &&
                  !t.querySelector("input,textarea,a[href],form,table") &&
                  cells.length >= 28 &&
                  cells.length <= 42 &&
                  cells.every((c) => /^([1-9]|[12]\d|3[01])?$/.test(c.textContent.trim())) &&
                  new Set(cells.map((c) => c.textContent.trim()).filter(Boolean)).size >= 28
                );
              })
            )
              return "table" as const;
          }
          if (
            el.closest("form") &&
            (!(node instanceof HTMLButtonElement) || node.type !== "button")
          )
            return "form_submit" as const;
          return true;
        }
        return "container" as const;
      },
      { a, b, range, panelId },
      opts,
    );
    if (same !== true) {
      probe.filterBlocker = same;
      probe.applyControl = "outside_filter";
      return;
    }
    if (active() && (await safeClick(action))) {
      probe.controls = "applied";
      probe.applyControl = "filter";
    } else if (active()) probe.applyControl = "blocked";
  } finally {
    await Promise.all([a.dispose(), b.dispose()]);
  }
}

// Jämför en synlig kontorad bara när kontots fullständiga id och kolumnernas
// perioder är entydiga. Inga kontonamn, tabeller eller skärmtexter sparas.
export async function visibleScale(
  page: Page,
  id: string,
  points: NonNullable<Portfolio["performance"]>,
  report: (reason: NonNullable<Extras["scaleProbe"]>) => void = () => {},
  perPeriod: (result: ReturnType<typeof periodChecks>) => void = () => {},
  allowPeriodButtons = false,
) {
  const options = scaleOptions(points);
  if (!independentOptions(points)) {
    report("insufficient_points");
    return;
  }
  if (page.url() !== overviewUrl || !/^\d+$/.test(id)) {
    report("unavailable");
    return;
  }
  const short: Record<string, string[]> = {
    ONE_WEEK: ["1 v", "1 vecka"],
    ONE_MONTH: ["1 mån", "1 månad"],
    THREE_MONTHS: ["3 mån", "3 månader"],
    ONE_YEAR: ["1 år"],
    THREE_YEARS: ["3 år"],
  };
  const periods = options.map(({ period, label }) => ({
    period,
    names: [label.toLowerCase(), ...(short[period] ?? [])],
  }));
  const readTable = (expectedTable = "") =>
    page.evaluate(
      ({ id, periods, expectedTable }) => {
        const visible = (n: HTMLElement) =>
          n.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
          !n.closest('[aria-hidden="true"],[hidden],[aria-busy=true],[inert]');
        const result: [string, string][][] = [];
        const normalized = (s: string) =>
          s
            .trim()
            .toLowerCase()
            .replace(/\s+/g, " ")
            .replace(/\s*(?:\(%\)|%)$/, "")
            .replace(/\.$/, "");
        const explicitId = (s: string) =>
          /^(?:Konto|Kontonummer|Kontonr\.?)\s*:?\s*[1-9][0-9 -]*$/i.test(s.trim()) &&
          s.replace(/\D/g, "") === id;
        // I en kontospecifik tabell kan perioderna stå lodrätt. Kräv ett
        // fullständigt, märkt nummer i tabellens egen synliga rubrik.
        for (const table of document.querySelectorAll("table")) {
          const cap = table.caption;
          if (
            !visible(table) ||
            !cap ||
            !visible(cap) ||
            !explicitId(cap.innerText) ||
            table.tHead?.rows.length !== 1
          )
            continue;
          const head = [...table.tHead.rows[0]!.cells];
          if (
            head.length !== 2 ||
            head.some((c) => !visible(c) || c.colSpan !== 1 || c.rowSpan !== 1) ||
            !/^Period$/i.test(head[0]!.innerText.trim()) ||
            !/^(Avkastning|Utveckling)(?: \(%\)| %)?$/i.test(head[1]!.innerText.trim())
          )
            continue;
          const values: [string, string][] = [];
          const seen = new Set<string>();
          for (const row of table.querySelectorAll<HTMLTableRowElement>(":scope > tbody > tr")) {
            if (
              !visible(row) ||
              row.cells.length !== 2 ||
              [...row.cells].some((c) => !visible(c) || c.colSpan !== 1 || c.rowSpan !== 1)
            )
              continue;
            const key = periods.find((p) => p.names.includes(normalized(row.cells[0]!.innerText)));
            if (!key) continue;
            if (seen.has(key.period))
              return { foundHeader: true, ambiguous: true, values: undefined };
            seen.add(key.period);
            const value = row.cells[1]!.innerText.trim();
            if (/^[+−-]?\d{1,9}(?:[.,]\d{1,6})?\s*%$/.test(value)) values.push([key.period, value]);
          }
          if (expectedTable) return { foundHeader: true, ambiguous: true, values: undefined };
          result.push(values);
        }
        let foundHeader = result.length > 0,
          linked = true;
        for (const table of document.querySelectorAll("table")) {
          if (!visible(table)) continue;
          const headers = Array.from(
            table.querySelectorAll<HTMLTableRowElement>(":scope > thead > tr"),
          ).filter(visible);
          if (headers.length !== 1) continue;
          const labels = [...headers[0]!.cells];
          if (labels.some((c) => c.colSpan !== 1 || c.rowSpan !== 1)) continue;
          const keys = labels.flatMap((c, i) =>
            visible(c) && /^(?:Konto|Kontonummer|Kontonr\.?)$/i.test(c.innerText.trim()) ? [i] : [],
          );
          if (keys.length !== 1) continue;
          foundHeader = true;
          for (const row of table.querySelectorAll<HTMLTableRowElement>(":scope > tbody > tr")) {
            const cells = [...row.cells];
            if (
              !visible(row) ||
              cells.length !== labels.length ||
              cells.some((c) => c.colSpan !== 1 || c.rowSpan !== 1)
            )
              continue;
            const account = cells[keys[0]!]!;
            if (
              !visible(account) ||
              (account.innerText.replace(/[\s-]/g, "") !== id && !explicitId(account.innerText))
            )
              continue;
            const values: [string, string][] = [];
            for (const { period, names } of periods) {
              const indices = labels.flatMap((c, i) =>
                visible(c) &&
                names.includes(
                  c.innerText
                    .trim()
                    .toLowerCase()
                    .replace(/\s+/g, " ")
                    .replace(/\s*(?:\(%\)|%)$/, "")
                    .replace(/\.$/, ""),
                )
                  ? [i]
                  : [],
              );
              if (indices.length !== 1) continue;
              const cell = cells[indices[0]!]!;
              if (!visible(cell)) continue;
              const v = cell.innerText.trim();
              if (/^[+−-]?\d{1,9}(?:[.,]\d{1,6})?\s*%$/.test(v)) values.push([period, v]);
            }
            if (
              expectedTable &&
              (table.id !== expectedTable ||
                document.querySelectorAll("#" + expectedTable).length !== 1)
            )
              linked = false;
            result.push(values);
          }
        }
        return {
          foundHeader,
          ambiguous: result.length > 1 || !linked,
          values: result.length === 1 ? result[0] : undefined,
        };
      },
      { id, periods, expectedTable },
    );
  const matches = await readTable();
  // Bara i en separat läsflik. Kräv en knappgrupp som styr exakt tabellen
  // med kontoraden, aktiv knapp och en ny periodrubrik efter bytet.
  if (allowPeriodButtons && matches.values?.length === 1 && page.url() === overviewUrl) {
    const buttons = page
      .locator("button[type=button][aria-pressed][aria-controls]:not([form]):not([formaction])")
      .filter({ visible: true });
    const control = async (current: string, next: string) => {
      const state = await buttons.evaluateAll(
        (nodes, { periods, current, next, id }) => {
          const visible = (e: Element) =>
            e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
            !e.closest("[inert],[hidden],[aria-busy=true],[aria-hidden=true]");
          const key = (el: Element) =>
            periods.find((p) =>
              p.names.includes(
                (el.textContent ?? "").trim().toLowerCase().replace(/\s+/g, " ").replace(/\.$/, ""),
              ),
            )?.period;
          const candidates = nodes.filter((n) => key(n) === next && visible(n));
          if (candidates.length !== 1) return null;
          const b = candidates[0]!,
            group = b.closest("[role=group]");
          if (
            !group ||
            !/^(Avkastning|Utveckling)(?: per period)?$/i.test(
              group.getAttribute("aria-label") ?? "",
            ) ||
            group.closest("form,a,[contenteditable=true]") ||
            b.closest("form,a,[contenteditable=true],[aria-disabled=true]") ||
            b.getAttribute("aria-pressed") !== "false" ||
            b.hasAttribute("disabled")
          )
            return null;
          const active = nodes.filter(
            (n) => group.contains(n) && visible(n) && n.getAttribute("aria-pressed") === "true",
          );
          const target = b.getAttribute("aria-controls");
          if (
            !target ||
            !/^[a-z][\w-]{0,80}$/i.test(target) ||
            active.length !== 1 ||
            key(active[0]!) !== current ||
            active[0]!.getAttribute("aria-controls") !== target
          )
            return null;
          const tables = document.querySelectorAll("#" + target),
            table = tables[0];
          if (tables.length !== 1 || !(table instanceof HTMLTableElement) || !visible(table))
            return null;
          const header = table.tHead?.rows[0];
          if (!header || ![...header.cells].some((c) => visible(c) && key(c) === current))
            return null;
          const account = [...header.cells].findIndex(
            (c) => visible(c) && /^(Konto|Kontonummer|Kontonr\.?)$/i.test(c.innerText.trim()),
          );
          if (
            account < 0 ||
            ![...table.rows].some((r) => {
              const c = r.cells[account];
              return c && visible(c) && c.innerText.replace(/[\s-]/g, "") === id;
            })
          )
            return null;
          return { target, index: nodes.indexOf(b) };
        },
        { periods, current, next, id },
      );
      if (!state) return;
      const button = await buttons.nth(state.index).elementHandle({ timeout: 500 });
      try {
        const safe = await button.evaluate(
          (n, { target, names }) =>
            n.isConnected &&
            n instanceof HTMLButtonElement &&
            !n.form &&
            n.type === "button" &&
            !n.hasAttribute("formaction") &&
            !n.closest("a,form,[contenteditable=true],[aria-disabled=true]") &&
            n.getAttribute("aria-controls") === target &&
            n.getAttribute("aria-pressed") === "false" &&
            names.includes(
              n.innerText.trim().toLowerCase().replace(/\s+/g, " ").replace(/\.$/, ""),
            ),
          { target: state.target, names: periods.find((p) => p.period === next)!.names },
        );
        if (!safe || page.url() !== overviewUrl) return;
        await button.click({ timeout: 1000 });
        return state.target;
      } finally {
        await button.dispose();
      }
    };
    let [current, last] = matches.values[0]!;
    for (const { period } of periods) {
      if (matches.values.some(([name]) => name === period)) continue;
      const target = await control(current, period);
      if (!target) break;
      let updated = false;
      for (let i = 0; i < 8 && page.url() === overviewUrl; i++) {
        await page.waitForTimeout(100);
        const fresh = await readTable(target);
        if (fresh.ambiguous || !fresh.values || fresh.values.length !== 1) continue;
        const [name, value] = fresh.values[0]!;
        if (name !== period || value === last) continue;
        const active = buttons.and(
          page.locator('[aria-controls="' + target + '"][aria-pressed=true]'),
        );
        if (
          (await active.count()) !== 1 ||
          !periods
            .find((p) => p.period === period)
            ?.names.includes(
              (await active.innerText({ timeout: 500 }))
                .trim()
                .toLowerCase()
                .replace(/\s+/g, " ")
                .replace(/\.$/, ""),
            )
        )
          break;
        matches.values.push([period, value]);
        updated = true;
        current = period;
        last = value;
        break;
      }
      if (!updated) break;
    }
  }
  if (page.url() !== overviewUrl) {
    report("unavailable");
    return;
  }
  perPeriod(periodChecks(points, new Map(matches.values)));
  const receipt = matches.values && confirmScale("K1", points, new Map(matches.values));
  report(
    !matches.foundHeader
      ? "no_account_header"
      : matches.ambiguous
        ? "ambiguous"
        : !matches.values
          ? "no_matching_row"
          : matches.values.length < 2
            ? "missing_periods"
            : receipt
              ? "confirmed"
              : "inconsistent",
  );
  return receipt;
}
// Endast typ av rubrik. Ta aldrig med rubriktext, konton eller procenttal.
export async function scaleTableLayout(page: Page) {
  return page.evaluate(() => {
    const visible = (n: Element) =>
      n.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
      !n.closest("[hidden],[aria-hidden=true],[aria-busy=true],[inert]");
    const tables = [...document.querySelectorAll("table,[role=table],[role=grid]")].filter(visible);
    if (!tables.length) return "no_table" as const;
    const heads = tables.flatMap((t) =>
      [...t.querySelectorAll("thead th,thead td,[role=columnheader],tr:first-child th")].filter(
        visible,
      ),
    );
    if (!heads.length) return "no_head" as const;
    if (heads.some((h) => /\bkonto(?:nummer|nr)?\b/i.test(h.textContent)))
      return "account_label" as const;
    if (heads.some((h) => /\b(period|avkastning|utveckling|vecka|månad)\b/i.test(h.textContent)))
      return "period_labels" as const;
    if (tables.some((t) => t.querySelectorAll("thead tr").length > 1))
      return "multi_header" as const;
    return "other_header" as const;
  });
}
