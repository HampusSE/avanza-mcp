"use strict";
const $ = (id) => document.getElementById(id);
const key = location.hash.slice(1);
history.replaceState(null, "", "/");
const number = (n, d = 0) =>
  n.toLocaleString("sv-SE", { minimumFractionDigits: d, maximumFractionDigits: d });
const money = (n) => (n == null ? "Saknas" : number(n / 100, n % 100 ? 2 : 0) + " kr");
const time = (n, full = false) =>
  new Intl.DateTimeFormat("sv-SE", {
    timeStyle: "medium",
    dateStyle: full ? "short" : undefined,
    timeZone: "Europe/Stockholm",
  }).format(n);
const labels = {
  manual: "Manuellt godkännande",
  auto: "Automatisk handel",
  read: "Endast läsning",
};
const states = {
  pending: "Väntar på beslut",
  declined: "Nekad",
  expired: "Utgången",
  sending: "Skickas",
  unknown: "Oklart svar",
  reviewed: "Kontrollerad",
  rejected: "Avvisad",
  submitted: "Mottagen av banken",
  simulated: "Simulerat avslut",
};
const titles = { home: "Min portfölj", log: "Orderjournal", policy: "Handelsregler" };
let data,
  group = "sectors",
  lastFeed = "",
  current = "home",
  loading = false;
const palette = ["#08795b", "#55b89b", "#83a3e4", "#ae92d8", "#edb16e", "#8aaba4"];

function tag(type, text, cls) {
  const el = document.createElement(type);
  if (text !== undefined) el.textContent = text;
  if (cls) el.className = cls;
  return el;
}
function svg(type, attrs) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", type);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}
function meter(id, part, color) {
  const el = svg("svg", { viewBox: "0 0 100 8", preserveAspectRatio: "none", "aria-hidden": true });
  el.append(svg("rect", { width: Math.max(0, Math.min(part * 100, 100)), height: 8, fill: color }));
  $(id).replaceChildren(el);
}
async function request(path, body = {}) {
  if (!key) throw Error("Öppna hela länken från terminalen, inklusive delen efter #.");
  const res = await fetch("/" + path, {
    method: "POST",
    headers: { authorization: "Bearer " + key, "content-type": "application/json" },
    body: JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(45000),
  });
  const result = await res.json();
  if (!res.ok) throw Error(result.error || "Kunde inte läsa svaret.");
  return result;
}
function error(e) {
  $("error").textContent =
    e instanceof TypeError || e.name === "TimeoutError"
      ? "Ingen kontakt med panelen. Kontrollera journalen innan du försöker igen."
      : e.message;
  $("error").hidden = false;
}
function go(name, focus = true) {
  if (!data?.holdings && name !== "log") return;
  current = name;
  for (const id of Object.keys(titles)) $(id).hidden = id !== name;
  $("title").textContent = titles[name];
  for (const button of document.querySelectorAll("nav button")) {
    if (button.dataset.tab === name) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  }
  if (focus) $("title").focus();
}
function distribution() {
  for (const id of ["sectors", "regions"]) $(id).setAttribute("aria-pressed", id === group);
  const a = data[group];
  const groups = a.groups.slice(0, 5);
  if (a.groups.length > 5) {
    groups.push({
      label: "Övriga",
      valueOre: a.groups.slice(5).reduce((sum, g) => sum + g.valueOre, 0),
    });
  }
  $("count").textContent = data.holdings.length;
  $("ring").replaceChildren();
  $("legend").replaceChildren();
  let start = 0;
  if (!a.totalOre) $("legend").append(tag("li", "Inga innehav med positivt värde."));
  for (const [i, g] of groups.entries()) {
    if (!a.totalOre) break;
    const percent = (100 * g.valueOre) / a.totalOre;
    const span = groups.length > 1 ? Math.max(0.01, percent - 0.5) : percent;
    $("ring").append(
      svg("circle", {
        cx: 60,
        cy: 60,
        r: 51,
        fill: "none",
        stroke: palette[i],
        "stroke-width": 14,
        pathLength: 100,
        "stroke-dasharray": span + " " + (100 - span),
        "stroke-dashoffset": -start,
      }),
    );
    start += percent;
    const dot = svg("svg", { width: 10, height: 10, "aria-hidden": true });
    dot.append(svg("circle", { cx: 5, cy: 5, r: 5, fill: palette[i] }));
    const li = tag("li");
    li.append(dot, tag("span", g.label), tag("strong", number(percent, 1) + " %"));
    $("legend").append(li);
  }
  $("foot").textContent =
    group === "regions"
      ? "Region efter marknadsland · Utan kassa"
      : "Fördelning utan kassa · Belopp i SEK";
}
function portfolio() {
  const invested = data.sectors.totalOre;
  const total = invested + data.cashOre;
  $("total").replaceChildren(
    document.createTextNode(number(total / 100, total % 100 ? 2 : 0) + " "),
    tag("small", "kr"),
  );
  $("account").textContent = data.account;
  $("cash").textContent = money(data.cashOre);
  $("invested").textContent = money(invested);
  $("available").textContent = money(data.availableOre);
  $("shares").textContent = data.holdings.length + " st";
  $("time").textContent = "Uppdaterad " + time(data.updated);
  meter("assets", total > 0 ? invested / total : 0, "#a2f1c6");
  $("positions").replaceChildren();
  const ordered = [...data.holdings].sort(
    (a, b) => b.valueOre - a.valueOre || a.name.localeCompare(b.name, "sv"),
  );
  for (const h of ordered) {
    const row = tag("tr");
    const name = tag("td");
    const item = tag("div", undefined, "item");
    const initials = tag(
      "span",
      h.name
        .split(/\s+/)
        .slice(0, 2)
        .map((s) => s[0])
        .join("")
        .toUpperCase(),
      "symbol",
    );
    initials.setAttribute("aria-hidden", "true");
    item.append(initials, document.createTextNode(h.name));
    name.append(item);
    row.append(
      name,
      tag("td", h.quantity.toLocaleString("sv-SE", { maximumFractionDigits: 8 })),
      tag("td", number(invested ? (100 * h.valueOre) / invested : 0, 1) + " %", "weight"),
      tag("td", money(h.valueOre)),
    );
    $("positions").append(row);
  }
  distribution();
}
const summary = (t) => (t.side === "buy" ? "Köp " : "Sälj ") + t.quantity + " × " + t.name;
function confirmAction(title, text, label, action) {
  const dialog = document.querySelector("dialog");
  $("confirm-title").textContent = title;
  $("question").textContent = text;
  $("yes").textContent = label;
  $("yes").onclick = () => {
    dialog.close();
    action();
  };
  dialog.showModal();
}
async function act(path, body = {}) {
  try {
    $("error").hidden = true;
    const receipt = await request(path, body);
    if (receipt.state === "unknown" || receipt.state === "rejected") go("log");
    await refresh();
  } catch (e) {
    error(e);
  }
}
function button(label, style, fn) {
  const b = tag("button", label, style);
  b.onclick = fn;
  return b;
}
function renderOrders() {
  const demo = data.environment === "demo";
  const waiting = data.tickets.filter((t) => t.state === "pending");
  $("pending").textContent = waiting.length;
  $("inbox").replaceChildren();
  if (!waiting.length) {
    const copy =
      data.paused || data.uncertain
        ? "Nya order är spärrade."
        : data.mode === "manual"
          ? "Inga order väntar på ditt godkännande."
          : data.mode === "read"
            ? "Agenten har bara läsrättigheter."
            : "Order inom dina gränser skickas direkt.";
    $("inbox").append(tag("p", copy));
    if (demo && data.mode === "manual" && !data.paused && !data.uncertain) {
      $("inbox").append(button("Skapa testorder", "outline", () => act("example")));
    } else $("inbox").append(button("Visa orderjournal →", "link", () => go("log")));
  }
  for (const t of waiting) {
    const entry = tag("div", undefined, "entry");
    const head = tag("div", summary(t), "orderhead");
    head.append(tag("span", money(t.valueOre)));
    const actions = tag("div", undefined, "actions");
    const deny = button("Avslå", "outline", () => act("decision", { id: t.id, approve: false }));
    const accept = button("Granska order", "solid", () => {
      const title = demo ? "Godkänn testorder" : "Skicka riktig order";
      const text =
        summary(t) +
        " (id " +
        t.book +
        ") på " +
        data.account +
        ". Limit " +
        money(t.priceOre) +
        " per aktie. Ordervärde " +
        money(t.valueOre) +
        " före avgifter. Gäller " +
        t.date +
        ". " +
        (demo ? "Bara demokontot påverkas." : "Ordern går till Avanza när du bekräftar.");
      confirmAction(title, text, demo ? "Godkänn testorder" : "Skicka till Avanza", () =>
        act("decision", { id: t.id, approve: true }),
      );
    });
    accept.disabled = data.paused || data.uncertain;
    actions.append(deny, accept);
    entry.append(
      head,
      tag("p", "Limit " + money(t.priceOre) + " · Svara före " + time(t.expires)),
      actions,
    );
    $("inbox").append(entry);
  }
  $("records").replaceChildren();
  if (!data.tickets.length) $("records").append(tag("p", "Inga order ännu."));
  for (const t of data.tickets) {
    const entry = tag("div", undefined, "entry");
    const head = tag("div", summary(t), "orderhead");
    head.append(tag("span", states[t.state]));
    entry.append(
      head,
      tag(
        "p",
        time(t.created, true) +
          " · Limit " +
          money(t.priceOre) +
          " · " +
          money(t.valueOre) +
          " före avgifter",
      ),
      tag("code", t.id + (t.reference ? " · " + t.reference : "")),
    );
    if (t.state === "unknown") {
      entry.append(
        button("Stäm av order", "outline", () =>
          confirmAction(
            "Har du kontrollerat ordern hos banken?",
            "Kontrollera både order och avslut. Markeringen häver spärren för den här ordern men behåller beloppet i dagsgränsen. Ingen ny order skickas.",
            "Jag har kontrollerat",
            () => act("review", { id: t.id }),
          ),
        ),
      );
    }
    $("records").append(entry);
  }
}
function controls() {
  const demo = data.environment === "demo";
  $("environment").textContent = demo ? "Demo" : "Bank";
  $("environment").classList.toggle("live", !demo);
  $("pause").hidden = data.mode === "read" || data.paused;
  $("subtitle").textContent =
    labels[data.mode] + " · " + (demo ? "Fiktiva pengar" : "Riktigt konto");
  $("notice").hidden = !(data.uncertain || data.paused || !demo);
  $("notice").textContent = data.uncertain
    ? "En order saknar säkert svar. Kontrollera banken och öppna orderjournalen."
    : data.paused
      ? "Handeln är pausad. Skickade order påverkas inte. Starta om panelen för att återuppta."
      : "Bankläge · Verkliga kontouppgifter. Inofficiell anslutning.";
  const l = data.limits;
  const read = data.mode === "read";
  $("budget").replaceChildren(
    tag("strong", money(data.usedOre)),
    document.createTextNode(read ? "· Handel avstängd" : "av " + money(l.maxDaySek * 100)),
  );
  meter("spent", read ? 0 : data.usedOre / (l.maxDaySek * 100), "#08795b");
  $("rules").replaceChildren();
  const rules = { Konto: data.account, Läge: labels[data.mode], Handelsdag: data.today };
  if (!read)
    Object.assign(rules, {
      "Tillåtna orderböcker": l.books.join(", "),
      Riktning: l.sides.map((s) => (s === "buy" ? "Köp" : "Sälj")).join(", "),
      "Per order": money(l.maxOrderSek * 100),
      "Per dag": money(l.maxDaySek * 100),
      ...(demo ? {} : { "Avgiftsreserv vid köp": money(l.feeReserveSek * 100) }),
      Prisavvikelse: "± " + number(l.deviationBps / 100, 2) + " %",
      Giltighet: "Förslag i två minuter, limitorder under dagen",
    });
  for (const [k, v] of Object.entries(rules)) $("rules").append(tag("dt", k), tag("dd", v));
  renderOrders();
}
async function refresh() {
  if (loading) return;
  loading = true;
  $("refresh").disabled = true;
  try {
    data = await request("view");
    $("error").hidden = true;
    portfolio();
    controls();
    go(current, false);
    lastFeed = JSON.stringify(data.tickets);
  } catch (e) {
    // Orderjournal och paus ska fungera även när banken inte svarar.
    try {
      const feed = await request("feed");
      data = { ...data, ...feed };
      controls();
      lastFeed = JSON.stringify(feed.tickets);
      if (!data.holdings) go("log", false);
    } catch {
      /* Visa det ursprungliga felet. */
    }
    error(e);
  } finally {
    loading = false;
    $("refresh").disabled = false;
  }
}
async function poll() {
  try {
    if (!data || loading || document.hidden) return;
    const feed = await request("feed");
    if (loading) return;
    const next = JSON.stringify(feed.tickets);
    if (next !== lastFeed || feed.paused !== data.paused || feed.today !== data.today) {
      const updateDemo = data.environment === "demo" && feed.usedOre !== data.usedOre;
      lastFeed = next;
      Object.assign(data, feed);
      controls();
      if (updateDemo) await refresh();
    }
  } catch (e) {
    error(e);
  } finally {
    setTimeout(poll, 2500);
  }
}
for (const button of document.querySelectorAll("[data-tab]"))
  button.onclick = () => go(button.dataset.tab);
for (const id of ["sectors", "regions"])
  $(id).onclick = () => {
    group = id;
    distribution();
  };
$("no").onclick = () => document.querySelector("dialog").close();
$("refresh").onclick = refresh;
$("pause").onclick = () => act("pause");
refresh();
setTimeout(poll, 2500);
