// Browser tests for index.html. Needs Node 18+ and Playwright, which the site itself doesn't use:
//   npm install --no-save playwright && npx playwright install chromium
//   node --test tests/timeline.test.js
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const { chromium } = require("playwright");

const HTML = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8"), URL_ = "http://timeline.test/";
let browser;
test.before(async () => { browser = await chromium.launch(); });
test.after(() => browser.close());

async function newTab(ctx) {
  const p = await ctx.newPage();
  p.errors = [];
  p.on("pageerror", e => p.errors.push(e.message));
  await p.route("**/*", r => r.request().url() === URL_ ? r.fulfill({ body: HTML, contentType: "text/html" }) : r.abort());
  await p.goto(URL_, { waitUntil: "domcontentloaded" });
  return p;
}
// Opens the tool, with `saved` already in the browser's storage if given.
async function open(saved) {
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 1000 } });
  if (saved !== undefined) await ctx.addInitScript(v => { if (!localStorage.getItem("seeded")) { localStorage.setItem("seeded", "1"); localStorage.setItem("tl-v2", v); } }, saved);
  return newTab(ctx);
}
const statuses = p => p.evaluate(() => ST.rows.map(r => r[3]));
const names = p => p.evaluate(() => ST.rows.map(r => r[0]));
const edit = p => p.locator("#title").fill("My own plan"); // makes the example the visitor's own work
const pasteInCell = (p, text) => p.evaluate(t => { const d = new DataTransfer(); d.setData("text", t); document.querySelector("#rows input").dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true })); }, text);

test("dates: reads real ones and rejects the rest", async () => {
  const p = await open();
  const want = {
    "2026-01-12": "2026-01-12", "2026/1/5": "2026-01-05", "5/6/2026": "2026-05-06", "31/12/2026": "2026-12-31", "25.12.26": "2026-12-25",
    "15 Jan 2026": "2026-01-15", "15-Jan-26": "2026-01-15", "Jan 15, 2026": "2026-01-15", "Mon, January 12th, 2026": "2026-01-12", "Sept 2026": "2026-09-01", "Jan-26": "2026-01-01",
    "1/12/2026 9:00 AM": "2026-01-12", "2026-01-12T00:00:00Z": "2026-01-12", "46034": "2026-01-12", "2026": "2026-01-01",
    "2026-02-31": null, "13/13/2026": null, "Phase 1": null, "Sprint 12": null, "Room 101": null, "Launch Mar 2026": null, "Jan 5": null, "TBC": null, "": null,
  };
  assert.deepEqual(await p.evaluate(l => Object.fromEntries(l.map(s => [s, pd(s) && iso(pd(s))])), Object.keys(want)), want);
});

test("category names can't run code, from a project key or a paste", async () => {
  const p = await open(), bad = "X</option></select><img src=x onerror=\"window.PWN=1\">";
  await p.evaluate(n => { $("key").value = "TL1:" + btoa(JSON.stringify({ rows: ST.rows, cats: [{ n, c: "#112233", d: 0 }] })); $("lk").click(); }, bad);
  await p.locator("#rep_y").click();
  await p.waitForFunction(() => ST.cats.length === 1);
  await p.evaluate(n => { ST.rows = []; $("paste").value = "Event\tStart\tStatus\nA\t2026-01-01\tz" + n; $("pbtn").click(); }, bad);
  await p.waitForTimeout(300);
  assert.equal(await p.evaluate(() => ST.cats.length), 2);
  assert.equal(await p.evaluate(() => window.PWN), undefined);
});

test("pasting over your own events asks first", async () => {
  const p = await open();
  await edit(p);
  const before = await names(p);
  await pasteInCell(p, "New A\t2026-05-01\t\tBrand new\nNew B\t2026-05-02");
  await p.locator("#rep button", { hasText: "Cancel" }).click();
  assert.deepEqual(await names(p), before);
  assert.equal(await p.evaluate(() => ST.cats.length), 3, "a cancelled paste adds no categories");
  await pasteInCell(p, "New A\t2026-05-01\nNew B\t2026-05-02");
  await p.locator("#rep_y").click();
  await p.waitForFunction(() => ST.rows.length === 2); // the dialog reports its answer just after it closes
  assert.deepEqual(await names(p), ["New A", "New B"]);
});

test("the untouched example is replaced without asking", async () => {
  const p = await open();
  await pasteInCell(p, "New A\t2026-05-01\nNew B\t2026-05-02");
  assert.deepEqual(await names(p), ["New A", "New B"]);
});

test("paste keeps numbered names, counts skipped rows and spots day-first dates", async () => {
  const p = await open(), parse = t => p.evaluate(t => parseText(t), t);
  let r = await parse("Phase 1\t2026-01-12\nSprint 12\t2026-02-01\t2026-02-14\tPlanned\tOps\nWaiting\tTBC");
  assert.deepEqual(r.rows, [["Phase 1", "2026-01-12", "", "", []], ["Sprint 12", "2026-02-01", "2026-02-14", "Planned", ["Ops"]]]);
  assert.equal(r.skipped, 1);
  assert.deepEqual(r.cats, []);
  r = await parse("Event\tStart\tEnd\nA\t05/06/2026\t25/06/2026");
  assert.deepEqual(r.rows, [["A", "2026-06-05", "2026-06-25", "", []]]);
  r = await parse("2026-03-01\tDone\tKickoff");
  assert.deepEqual(r.rows, [["Kickoff", "2026-03-01", "", "Done", []]]);
});

test("the downloaded template pastes back unchanged", async () => {
  const p = await open();
  assert.ok(await p.evaluate(() => { const t = templateCsv().slice(1).split("\r\n").map(l => [...l.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map(m => m[1] ?? m[2]).join("\t")).join("\n"); return JSON.stringify(parseText(t).rows) === JSON.stringify(ST.rows); }));
});

test("renaming a category never mixes its events with another's", async () => {
  const p = await open(), f = p.locator("#cats input[data-f=n]").nth(1);
  await p.evaluate(() => { ST.rows[0][3] = ""; rows(); draw(); });
  const before = await statuses(p);
  await f.fill("");
  await f.pressSequentially("Done late");
  await f.blur();
  assert.deepEqual(await statuses(p), before.map(s => s === "Planned" ? "Done late" : s));
  for (const n of ["Done", ""]) { await f.fill(n); await f.blur(); assert.equal(await f.inputValue(), "Done late"); }
  assert.deepEqual(await statuses(p), before.map(s => s === "Planned" ? "Done late" : s));
});

test("a saved project opens with everything it had", async () => {
  const p = await open();
  assert.ok(await p.evaluate(() => {
    ST.cats = Array.from({ length: 15 }, (_, i) => ({ n: "Cat " + (i + 1), c: "#0000" + (10 + i), d: i % 2 }));
    ST.rows = [["A", "2026-01-01", "2026-02-01", "Cat 14", ["Ops", "Legal"]]];
    const j = JSON.stringify(ST); load(JSON.parse(j)); return JSON.stringify(ST) === j;
  }));
});

test("damaged saved data doesn't stop the tool", async () => {
  for (const v of ["{", "{\"rows\":5}", "{\"rows\":[],\"cats\":null}", "{\"rows\":[null,[\"A\",\"2026-01-01\",{},5,\"x\"]],\"cats\":[null],\"c\":7}", "{\"rows\":[],\"c\":{}}"]) {
    const p = await open(v);
    assert.deepEqual(p.errors, [], v);
    assert.equal(await p.locator("#stage svg").count(), 1, v);
  }
});

test("saved work reopens as it was", async () => {
  const p = await open();
  await edit(p);
  const before = await p.evaluate(() => JSON.stringify(ST));
  await p.reload({ waitUntil: "domcontentloaded" });
  assert.equal(await p.evaluate(() => JSON.stringify(ST)), before);
  assert.equal(await p.locator("#tab2").isHidden(), true);
});

// The example as versions before December 2026 saved it, without being asked.
const OLD_EXAMPLE = { title: "Project timeline", sub: "Key milestones, 2026", rows: [["Kickoff","2026-01-12","","Done",["Operations"]],["Discovery","2026-01-19","2026-03-06","Done",["Operations","Legal"]],["Design sign-off","2026-03-20","","Done",["Design"]],["Build phase","2026-03-23","2026-07-31","Planned",["Integrations"]],["Pilot launch","2026-06-15","","Planned",["Operations","Integrations"]],["Full rollout","2026-09-14","2026-10-30","Expected",["Operations"]],["Project close","2026-12-11","","Expected",["Operations"]]] };
const EXAMPLE_NAMES = ["Kickoff", "Discovery", "Contract signed", "Design sign-off", "Build phase", "Privacy review", "Pilot launch", "Staff training", "Full rollout", "Project close"];

test("an untouched copy of the old example gets the current one", async () => {
  const noWorkstreams = { ...OLD_EXAMPLE, rows: OLD_EXAMPLE.rows.map(r => r.slice(0, 4)) };
  for (const v of [undefined, OLD_EXAMPLE, noWorkstreams]) {
    const p = await open(v && JSON.stringify(v));
    assert.deepEqual(await names(p), EXAMPLE_NAMES);
    assert.equal(await p.evaluate(() => FRESH), true);
    assert.deepEqual(p.errors, []);
  }
});

test("an example someone changed is never replaced", async () => {
  const change = f => { const o = JSON.parse(JSON.stringify(OLD_EXAMPLE)); f(o); return o; };
  const own = [
    change(o => { o.title = "My plan"; }), change(o => { o.rows[0][0] = "Start"; }), change(o => { o.rows[1][2] = "2026-03-07"; }), change(o => { o.rows[3][3] = "Done"; }),
    change(o => { o.rows[2][4] = ["Legal"]; }), change(o => { o.rows.pop(); }), change(o => { o.rows.push(["Extra", "2026-12-20", "", "Expected", []]); }), change(o => { o.rows = []; }),
  ];
  for (const o of own) {
    const p = await open(JSON.stringify(o));
    assert.deepEqual(await p.evaluate(() => ({ title: ST.title, sub: ST.sub, rows: ST.rows })), o);
    assert.deepEqual(await p.evaluate(() => JSON.parse(localStorage.getItem("tl-v2"))), o, "the saved copy is left alone");
  }
});

test("opening a file with the old example's events keeps them", async () => {
  const p = await open();
  await p.evaluate(o => load(o), OLD_EXAMPLE);
  assert.deepEqual(await p.evaluate(() => ST.rows), OLD_EXAMPLE.rows);
});

test("the example's statuses fit today's date all month long", async () => {
  for (const day of ["2026-12-01", "2026-12-31", "2027-02-01", "2027-02-28", "2027-05-31", "2027-08-01", "2028-02-29"]) {
    const ctx = await browser.newContext();
    await ctx.clock.setFixedTime(new Date(day + "T12:00:00"));
    const p = await newTab(ctx);
    for (const [n, start, end, status] of await p.evaluate(() => ST.rows)) {
      if (status === "Done") assert.ok((end || start) < day, `${n} is done before ${day}`);
      else assert.ok((end || start) > day, `${n} is not finished by ${day}`);
    }
  }
});

test("two tabs don't overwrite each other", async () => {
  const a = await open(), stored = () => a.evaluate(() => JSON.parse(localStorage.getItem("tl-v2")).title);
  const b = await newTab(a.context());
  await a.locator("#title").fill("From A");
  await b.waitForFunction(() => ST.title === "From A"); // b was still on the example, so it follows
  await b.locator("#title").fill("From B");
  await a.locator("#tab2").waitFor();
  await a.locator("#sub").fill("Edited in A");
  assert.equal(await stored(), "From B");
  await a.locator("#t2k").click();
  assert.equal(await stored(), "From A");
  await b.locator("#t2u").click();
  assert.equal(await b.locator("#sub").inputValue(), "Edited in A");
  await b.locator("#title").fill("From B again");
  assert.equal(await stored(), "From B again");
});

test("an end before the start is pointed out, and events due today aren't done yet", async () => {
  const p = await open();
  await p.evaluate(() => { ST.rows = [["A", "2026-05-01", "2026-04-01", "", []], ["B", iso(new Date()), "", "", []]]; rows(); draw(); });
  assert.equal(await p.locator("#rows .bad").count(), 1);
  assert.match(await p.locator("#rmsg").textContent(), /1 end date is before the start/);
  assert.equal(await p.evaluate(() => CT(events().find(e => e.l === "B").s).n), "Planned");
  await p.locator("#rows [data-j='2']").first().fill("2026-06-01");
  assert.equal(await p.locator("#rmsg").isHidden(), true);
});

test("long titles and names stay inside the image, and every setting has a label", async () => {
  const p = await open();
  for (const view of ["line", "gantt", "lanes"]) {
    const right = await p.evaluate(v => { ST.view = v; ST.title = "Regional distribution centre consolidation 🚚 ".repeat(6); ST.sub = ST.title.repeat(2); ST.rows[0][0] = "Regulatory approval submission deadline for the board"; rows(); draw(); return Math.max(...[...document.querySelectorAll("#stage svg > text")].slice(0, 2).map(t => { const b = t.getBBox(); return b.x + b.width; })); }, view);
    assert.ok(right <= 1165, view + " " + right);
  }
  await p.evaluate(() => { ST.view = "gantt"; draw(); });
  assert.match(await p.locator("#stage text", { hasText: "Regulatory" }).textContent(), /…$/);
  assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll("aside :is(input,select,textarea)")].filter(e => !e.hidden && !e.labels.length && !e.getAttribute("aria-label")).map(e => e.id)), []);
});

const lanes = p => p.locator('[data-view="lanes"]').click();
const label = (p, w) => p.locator(`#stage [data-lane="${w}"]`);
const labelColor = (p, w) => label(p, w).locator("rect").getAttribute("fill");

test("swimlanes: events take the lane's color and other views keep status colors", async () => {
  const p = await open();
  for (const v of ["line", "gantt"]) {
    await p.locator(`[data-view="${v}"]`).click();
    const svg = await p.evaluate(() => build());
    assert.ok(svg.includes("#F2B04A") && svg.includes("#96590A") && !svg.includes("#2F6178"), v);
    assert.equal(await p.locator("#cats input[type=color]").first().isVisible(), true);
  }
  await lanes(p);
  const svg = await p.evaluate(() => build());
  assert.ok(!svg.includes("#F2B04A") && !svg.includes("#96590A"));
  assert.deepEqual([await labelColor(p, "Operations"), await labelColor(p, "Design")], ["#2F6178", "#3F6B4A"]);
  assert.equal(await p.locator("#cats input[type=color]").first().isVisible(), false);
  assert.deepEqual(await p.locator("#cats .cfill").evaluateAll(l => l.map(e => e.getAttribute("aria-label").split(" ")[0])), ["Solid", "Light", "Dashed"]);
  assert.ok(!/tabindex|role=/.test(svg), "downloads have no controls in them");
  assert.deepEqual(p.errors, []);
});

test("swimlanes: a picked lane color is saved, reopened and kept in keys", async () => {
  const p = await open();
  await lanes(p);
  await label(p, "Design").click();
  await p.locator(".lpop [aria-label=Plum]").click();
  assert.equal(await labelColor(p, "Design"), "#7A3B52");
  assert.equal(await labelColor(p, "Operations"), "#2F6178");
  await p.locator(".lpop input[type=color]").fill("#ffee00");
  assert.equal(await labelColor(p, "Design"), "#ffee00");
  assert.equal(await label(p, "Design").locator("g").getAttribute("fill"), "#1B2A4A", "dark text on a light color");
  await p.keyboard.press("Escape");
  assert.equal(await p.locator(".lpop").count(), 0);
  assert.equal(await p.evaluate(() => document.activeElement.dataset.lane), "Design");
  await p.keyboard.press("ArrowRight"); await label(p, "Legal").focus(); await p.keyboard.press("Enter");
  await p.getByRole("dialog", { name: "Legal lane" }).getByText("No color").click();
  await p.mouse.click(1400, 950);
  assert.equal(await p.locator(".lpop").count(), 0);
  await p.reload({ waitUntil: "domcontentloaded" });
  assert.equal(await labelColor(p, "Design"), "#ffee00");
  assert.equal(await labelColor(p, "Legal"), "#FFFFFF");
  const key = await p.evaluate(() => { const o = JSON.parse(JSON.stringify(ST)); load({ rows: o.rows }); const cleared = laneColor("Design"); load(o); return [cleared, laneColor("Design")]; });
  assert.deepEqual(key, ["#3F6B4A", "#ffee00"], "another timeline doesn't inherit colors");
  await p.evaluate(() => load({ rows: ST.rows, view: "lanes", wc: { design: '"><b>', legal: 5, constructor: "#123456" } }));
  assert.equal(await labelColor(p, "Design"), "#3F6B4A");
  assert.deepEqual(p.errors, []);
});

test("swimlanes: every status gets its own fill, up to five", async () => {
  const p = await open();
  await lanes(p);
  assert.deepEqual(await p.evaluate(() => { ST.cats = ["Done", "Planned", "At risk", "On hold", "Expected"].map((n, i) => ({ n, c: "#888888", d: i === 4 ? 1 : 0 })); ST.rows[4][3] = "At risk"; catUI(); draw(); return ST.cats.map((k, i) => fillOf(i)); }), ["solid", "light", "striped", "outline", "dashed"]);
  assert.ok(!(await p.locator("#stage").innerHTML()).includes("NaN"));
  assert.deepEqual(p.errors, []);
});

test("swimlanes: lanes keep their colors when events change", async () => {
  const p = await open();
  await lanes(p);
  assert.equal(await labelColor(p, "Legal"), "#7A3B52");
  await p.evaluate(() => { ST.rows[2][4] = []; ST.rows.reverse(); ST.rows[0][4] = ["Finance"]; rows(); draw(); });
  assert.deepEqual([await labelColor(p, "Legal"), await labelColor(p, "Operations"), await labelColor(p, "Finance")], ["#7A3B52", "#2F6178", "#A8483A"]);
  await p.evaluate(() => { ST.rows = Array.from({ length: 10 }, (_, i) => ["E" + i, "2026-05-0" + (i % 9 + 1), "", "", ["WS" + i]]); ST.rows[9][4] = ["__proto__"]; draw(); });
  assert.match(await labelColor(p, "__proto__"), /^#[0-9A-F]{6}$/);
  assert.equal(await p.evaluate(() => new Set(wsList().slice(0, 8).map(laneColor)).size), 8);
  assert.deepEqual(p.errors, []);
});

test("added categories take the team colors, each a different one", async () => {
  const p = await open();
  for (let i = 0; i < 8; i++) await p.evaluate(() => $("addcat").click());
  assert.deepEqual(await p.evaluate(() => ST.cats.slice(3).map(k => k.c)), await p.evaluate(() => LANE_COLORS.map(c => c[1])));
  const pasted = await p.evaluate(() => { ST.cats = ST.cats.slice(0, 4); return parseText("Event\tStart\tEnd\tStatus\nA\t2026-01-01\t\tBlocked\nB\t2026-01-02\t\tAt risk").cats.map(k => k.c); });
  assert.deepEqual(pasted, ["#3F6B4A", "#7A3B52"]);
  assert.deepEqual(p.errors, []);
});

const editList = p => p.getByRole("button", { name: "Rename or delete" }).click();
const field = (p, i) => p.locator(".fpop [data-nm]").nth(i);
const onEvents = p => p.evaluate(() => ST.rows.map(r => r[4].join("+")));

test("workstreams: renaming changes every event and keeps the color and filter", async () => {
  const p = await open();
  await lanes(p);
  const before = await onEvents(p), color = await labelColor(p, "Design");
  await p.locator('[data-view="gantt"]').click();
  await p.locator("#wf button", { hasText: "Design" }).click();
  await editList(p);
  await field(p, 1).fill("Brand"); await p.keyboard.press("Enter");
  assert.deepEqual(await onEvents(p), before.map(s => s.replace("Design", "Brand")));
  assert.equal(await p.evaluate(() => WF), "Brand");
  assert.ok((await p.locator("#rows .fbtn").allTextContents()).includes("Operations, Brand"));
  await field(p, 1).fill("brand");
  await lanes(p); // leaving the field by clicking elsewhere saves it, and the click still works
  assert.equal(await p.locator(".fpop").count(), 0);
  assert.equal(await labelColor(p, "brand"), color);
  await p.reload({ waitUntil: "domcontentloaded" });
  assert.equal(await labelColor(p, "brand"), color);
  assert.deepEqual(p.errors, []);
});

test("workstreams: a name in use, an empty one or one with a comma is refused", async () => {
  const p = await open(), before = await onEvents(p);
  await editList(p);
  for (const [v, why] of [["LEGAL", /already a workstream called LEGAL/], ["  ", /needs a name/], ["A, B", /Commas/]]) {
    await field(p, 1).fill(v); await p.keyboard.press("Enter");
    assert.match(await p.locator(".wer").textContent(), why);
    assert.equal(await field(p, 1).inputValue(), "Design");
  }
  await field(p, 1).fill("Half typed"); await p.keyboard.press("Escape");
  assert.equal(await p.locator(".fpop").count(), 0);
  assert.deepEqual(await onEvents(p), before);
  assert.deepEqual(p.errors, []);
});

test("workstreams: deleting asks first and keeps the events", async () => {
  const p = await open(), before = await onEvents(p), events = await names(p);
  await editList(p);
  await p.getByRole("button", { name: "Delete Design" }).click();
  assert.match(await p.locator("#rep_t").textContent(), /^The 2 events in it stay/);
  await p.locator("#rep button", { hasText: "Cancel" }).click();
  assert.deepEqual(await onEvents(p), before);
  await p.getByRole("button", { name: "Delete Design" }).click();
  await p.locator("#rep_y").click();
  await p.waitForFunction(() => !wsList().includes("Design"));
  assert.deepEqual(await names(p), events);
  assert.deepEqual(await onEvents(p), before.map(s => s.split("+").filter(n => n !== "Design").join("+")));
  for (let n = 3; n; n--) { await p.locator(".fpop .x").first().click(); await p.locator("#rep_y").click(); await p.waitForFunction(k => wsList().length === k, n - 1); }
  await p.waitForFunction(() => !document.querySelector(".fpop"));
  assert.equal(await p.locator("#wse").isHidden(), true);
  assert.deepEqual(await names(p), events);
  assert.deepEqual(p.errors, []);
});

test("workstreams: rename, recolor and delete from a lane label", async () => {
  const p = await open();
  await lanes(p);
  await label(p, "Design").click();
  await p.locator(".lpop [data-nm]").fill("Brand");
  await p.locator(".lpop [aria-label=Plum]").click();
  assert.equal(await labelColor(p, "Brand"), "#7A3B52");
  assert.equal(await label(p, "Design").count(), 0);
  await p.locator(".lpop .ldel").click();
  await p.locator("#rep_y").click();
  await p.waitForFunction(() => !wsList().includes("Brand"));
  assert.equal(await label(p, "Brand").count(), 0);
  await p.evaluate(() => { ST.rows[0][4] = []; rows(); draw(); });
  await label(p, "").click();
  assert.equal(await p.locator(".lpop [data-nm], .lpop .ldel").count(), 0, "events with no workstream have no name to edit");
  assert.deepEqual(p.errors, []);
});

test("filter: the title names the workstream, on screen and in every download", async () => {
  const p = await open(), title = p.locator("#stage svg > text").first(), pick = n => p.locator("#wf button", { hasText: n }).click();
  await p.evaluate(() => { ST.today = "0"; window.saved = []; save_ = async (n, b) => { saved.push(await b.text()); }; }); // the Today line moves with the clock, which would spoil the comparison below
  for (const view of ["line", "gantt"]) {
    await p.locator(`[data-view="${view}"]`).click();
    await pick("All workstreams");
    const plain = await p.locator("#stage").innerHTML();
    assert.equal(await title.textContent(), "Project timeline");
    await pick("Legal");
    assert.equal(await title.textContent(), "Project timeline: Legal");
    for (const name of ["Download SVG", "Download HTML"]) {
      await p.getByRole("button", { name: "More download formats" }).click();
      await p.getByRole("menuitem", { name }).click();
    }
    await p.waitForFunction(() => saved.length === 2);
    assert.deepEqual(await p.evaluate(() => saved.splice(0).map(t => t.includes(">Project timeline: Legal</text>"))), [true, true]);
    await p.evaluate(() => wsRename("Legal", "Contracts & legal"));
    assert.equal(await title.textContent(), "Project timeline: Contracts & legal");
    await p.evaluate(() => wsRename("Contracts & legal", "Legal"));
    await pick("All workstreams");
    assert.equal(await p.locator("#stage").innerHTML(), plain);
  }
  // Swimlanes labels the lane instead, and the title field itself never changes.
  await pick("Legal");
  await lanes(p);
  assert.equal(await title.textContent(), "Project timeline");
  assert.equal(await p.evaluate(() => ST.title), "Project timeline");
  assert.deepEqual(p.errors, []);
});

test("filter: a long title is shortened before the workstream's name", async () => {
  const p = await open();
  const got = await p.evaluate(() => {
    const long = "Regional distribution centre consolidation ".repeat(5).trim(), logo = { src: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", width: 200, height: 50 };
    const show = (title, w, l) => { Object.assign(ST, { view: "gantt", title, logo: l }); WF = w; draw(); const t = document.querySelector("#stage svg > text"), b = t.getBBox(); return [t.textContent, b.x + b.width <= (l ? 940 : 1165)]; };
    ST.rows[0][4] = [];
    const out = [show(long, "Legal", null), show(long, "Legal", logo), show("", "Legal", null), show("Plan", "", null)];
    wsRename("Legal", long);
    return [...out, show("Plan", long, logo), show(long, long, logo)];
  });
  for (const [t, fits] of got) assert.ok(fits, t);
  const t = got.map(g => g[0]);
  assert.match(t[0], /…: Legal$/);
  assert.match(t[1], /…: Legal$/);
  assert.equal(t[2], "Legal");
  assert.equal(t[3], "Plan: No workstream");
  assert.match(t[4], /^Plan: Regional.*…$/);
  assert.match(t[5], /^Regional.*…: Regional.*…$/);
  assert.deepEqual(p.errors, []);
});

test("the calendar has its Today and Clear buttons", async () => {
  const p = await open();
  await p.locator("#rng .cal").first().click();
  for (const n of ["Today", "Clear"]) assert.equal(await p.locator(".cal-pop").getByText(n, { exact: true }).isVisible(), true);
});

test("footer: one line, every link reachable, nothing covering it", async () => {
  const p = await open();
  for (const [width, height] of [[1500, 1000], [1024, 768], [768, 1024], [375, 812], [320, 640]]) {
    await p.setViewportSize({ width, height });
    // On a computer it's in view without scrolling; below 901px it ends the page.
    await p.evaluate(top => scrollTo(0, top ? 0 : document.documentElement.scrollHeight), width > 900);
    const links = await p.evaluate(() => [...document.querySelectorAll(".axfoot a")].map(a => {
      const r = a.getBoundingClientRect(), y = r.top + r.height / 2;
      return { name: a.textContent, y, hit: a.contains(document.elementFromPoint(r.left + r.width / 2, y)) };
    }));
    assert.equal(links.length, 6);
    for (const l of links) {
      assert.ok(l.hit, `${l.name} is covered or off screen at ${width}px`);
      assert.ok(Math.abs(l.y - links[0].y) < 4, `${l.name} is on another line at ${width}px`);
    }
  }
});

// A stand-in for the shared saving code, which has its own tests in the client-portal repo.
async function withAccount(query, saved) {
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 1000 } });
  if (saved) await ctx.addInitScript(v => { if (!localStorage.getItem("tl-v2")) localStorage.setItem("tl-v2", v); }, saved);
  const p = await ctx.newPage(), asked = [];
  await p.route("**/*", r => {
    const u = r.request().url();
    if (u.split("?")[0] === URL_) return r.fulfill({ body: HTML, contentType: "text/html" });
    if (!u.endsWith("/saving/save.js")) return r.abort();
    asked.push(u);
    return r.fulfill({ contentType: "text/javascript", body: "window.LOG=[];window.AxleSaving=t=>{window.TOOL=t;const f=n=>()=>{LOG.push(n+': '+ST.title)};return{changed:f('changed'),relink:f('relink'),keepMine:f('keepMine'),detach:async()=>f('detach')()}}" });
  });
  await p.goto(URL_ + query, { waitUntil: "load" });
  return { p, asked };
}

test("account saving: off until someone turns it on, and stays on after that", async () => {
  const { p, asked } = await withAccount("");
  await edit(p);
  assert.deepEqual(asked, []);
  assert.equal(await p.locator("#acct").textContent(), "");
  await p.goto(URL_ + "?account");
  await p.waitForFunction(() => window.TOOL);
  await p.goto(URL_);
  await p.waitForFunction(() => window.TOOL);
  await p.goto(URL_ + "?account=off");
  await p.goto(URL_);
  assert.equal(asked.length, 2);
});

test("account saving: hears about changes, and lets go before another project opens", async () => {
  const { p } = await withAccount("?account");
  await p.waitForFunction(() => window.TOOL);
  assert.equal(await p.evaluate(() => TOOL.untouched()), true);
  await edit(p);
  assert.equal(await p.evaluate(() => LOG.at(-1)), "changed: My own plan");
  assert.equal(await p.evaluate(() => TOOL.untouched()), false);
  await p.evaluate(() => { LOG.length = 0; });
  await p.locator("#fi").setInputFiles({ name: "b.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ title: "Other", rows: [["A", "2026-05-01", "", "Done", []]] })) });
  await p.locator("#rep_y").click();
  await p.waitForFunction(() => ST.title === "Other");
  assert.equal(await p.evaluate(() => LOG[0]), "detach: My own plan");
});

test("account saving: what it's given comes back the same after a reload", async () => {
  const { p } = await withAccount("?account");
  await p.waitForFunction(() => window.TOOL);
  await p.evaluate(() => TOOL.set(TOOL.rename(TOOL.get(), "Renamed")));
  const was = await p.evaluate(() => JSON.stringify(TOOL.get()));
  await p.reload();
  await p.waitForFunction(() => window.TOOL);
  assert.equal(await p.evaluate(() => JSON.stringify(TOOL.get())), was);
  assert.equal(await p.evaluate(() => TOOL.name(TOOL.get())), "Renamed");
  await p.evaluate(() => TOOL.set(TOOL.blank()));
  assert.deepEqual(await p.evaluate(() => [ST.title, ST.rows.length]), ["Untitled roadmap", 0]);
});

test("account saving: the browser's own note steps aside while the account has the work", async () => {
  const { p } = await withAccount("?account");
  await p.waitForFunction(() => window.TOOL);
  const note = p.locator("#auto"), linked = on => p.evaluate(v => TOOL.linked(v), on);
  await linked(false);
  assert.equal(await note.isVisible(), false, "nothing is saved yet");
  await edit(p);
  assert.match(await note.textContent(), /^Saved in this browser\./);
  assert.equal(await note.isVisible(), true);
  await linked(true);
  assert.equal(await note.isVisible(), false);
  await p.locator("#title").fill("Edited again");
  assert.equal(await note.isVisible(), false, "nor after another change");
  await linked(false);
  assert.equal(await note.isVisible(), true, "back after signing out");
  // A browser that can't save is still worth a warning, and signing in doesn't turn it into good news.
  await p.evaluate(() => { Storage.prototype.setItem = () => { throw new Error("full"); }; });
  await p.locator("#title").fill("No room");
  await linked(true);
  assert.equal(await note.isVisible(), true);
  assert.match(await note.textContent(), /isn't saving your work/);
});

test("File menu: works from the keyboard, saves a file, and leads to the spreadsheet and key boxes", async () => {
  const p = await open(), file = p.locator("#fm > button"), at = () => p.evaluate(() => document.activeElement.id);
  await file.focus();
  await p.keyboard.press("Enter");
  assert.equal(await file.getAttribute("aria-expanded"), "true");
  assert.equal(await at(), "op");
  await p.keyboard.press("ArrowDown");
  assert.equal(await at(), "sv");
  await p.keyboard.press("Escape");
  assert.equal(await p.locator("#fmm").isVisible(), false);
  assert.equal(await file.evaluate(b => b === document.activeElement), true);
  const saving = p.waitForEvent("download");
  await file.click();
  await p.locator("#sv").click();
  assert.match((await saving).suggestedFilename(), /project\.json$/);
  assert.equal(await p.locator("#key").isVisible(), false);
  for (const [item, box] of [["#imo", "paste"], ["#pko", "key"]]) {
    await file.click();
    await p.locator(item).click();
    assert.equal(await at(), box);
  }
  await file.click();
  await p.locator("main").click({ position: { x: 5, y: 5 } });
  assert.equal(await p.locator("#fmm").isVisible(), false);
  assert.deepEqual(p.errors, []);
});

const TIMED = { title: "Summit", view: "gantt", tm: "1", ws: "0", rows: [["Doors", "2027-03-11", "", "Planned", [], 0, ["08:00", ""]], ["Keynote", "2027-03-11", "", "Planned", [], 0, ["09:00", "10:15"]], ["Lunch", "2027-03-11", "", "Planned", [], 0, ["11:45", "13:00"]]] };

test("hours and minutes show on the chart when on, and come back after being off", async () => {
  const p = await open(JSON.stringify(TIMED)), chart = () => p.locator("#stage").textContent();
  assert.match(await chart(), /9:00 – 10:15 AM/);
  assert.match(await chart(), /11:45 AM – 1:00 PM/);
  assert.match(await chart(), /9 AM|9:00 AM/);
  await p.locator("#tmw").uncheck();
  assert.equal(await p.locator("#rows .tm").count(), 0);
  assert.doesNotMatch(await chart(), /AM|PM/);
  assert.match(await chart(), /Mar 11, 2027/);
  await p.locator('#rows [data-i="1"][data-j="1"]').fill("2027-03-12");
  await p.locator("#tmw").check();
  assert.match(await chart(), /Mar 12, 9:00 – 10:15 AM/);
  assert.deepEqual(p.errors, []);
});

test("times are typed in, saved, checked and cleared", async () => {
  const p = await open(JSON.stringify({ ...TIMED, tm: "0", rows: [["Bake", "2027-03-11", "", "", []]] }));
  await p.locator("#tmw").check();
  await p.locator('[data-t="0"]').fill("22:00"); await p.locator('[data-t="1"]').fill("23:30");
  assert.deepEqual(await p.evaluate(() => JSON.parse(localStorage.getItem("tl-v2")).rows[0].slice(5)), [0, ["22:00", "23:30"]]);
  await p.locator('[data-t="1"]').fill("01:00");
  assert.match(await p.locator("#rmsg").textContent(), /before the start/);
  await p.locator('[data-j="2"]').fill("2027-03-12");
  assert.equal(await p.locator("#rmsg").isHidden(), true);
  assert.match(await p.locator("#stage").textContent(), /Mar 11, 10:00 PM – Mar 12, 1:00 AM/);
  await p.locator('[data-t="0"]').fill(""); await p.locator('[data-t="1"]').fill("");
  assert.equal(await p.evaluate(() => ST.rows[0].length), 5);
});

test("times in pasted rows are read, and midnight on a plain date is ignored", async () => {
  const p = await open(JSON.stringify(TIMED));
  assert.deepEqual(await p.evaluate(() => ["1/12/2026 9:30 AM", "2026-01-12T14:05:00Z", "2026-01-12 00:00:00", "12:15 am", "2026-01-12", "Room 9:75"].map(pt)), ["09:30", "14:05", "", "00:15", "", ""]);
  assert.deepEqual(await p.evaluate(() => parseText("Event\tStart\tEnd\nTalk\t1/12/2026 9:30\t10:15\nTrip\t1/13/2026 0:00\t").rows.map(r => r.slice(1))), [["2026-01-12", "", "", [], 0, ["09:30", "10:15"]], ["2026-01-13", "", "", []]]);
  const csv = await p.evaluate(() => templateCsv());
  assert.match(csv, /Keynote,2027-03-11 09:00,2027-03-11 10:15/);
});

const ev = (p, name) => p.locator(`#stage [data-ev][aria-label^="Edit ${name},"]`).first();
const row = (p, name) => p.evaluate(n => ST.rows.find(r => r[0] === n), name);
const PLAN = JSON.stringify({ rows: [["Kickoff", "2026-01-12", "", "Done", ["Ops"]], ["Build", "2026-02-02", "2026-04-15", "Planned", ["Ops", "Legal"]], ["Review", "2026-05-01", "2026-05-20", "Planned", ["Legal"]]], view: "gantt", title: "Plan" });

test("chart editing: click a title or bar to change its name, dates and status", async () => {
  const p = await open(PLAN);
  for (const part of [0, 1]) { await ev(p, "Build").locator("rect").nth(part).click(); await p.getByRole("dialog", { name: "Edit Build" }).waitFor(); await p.keyboard.press("Escape"); assert.equal(await p.locator(".epop").count(), 0); }
  assert.match(await p.evaluate(() => document.activeElement.getAttribute("aria-label")), /^Edit Build,/);
  await p.keyboard.press("Enter");
  const box = p.getByRole("dialog");
  await box.getByLabel("Status").selectOption("Done");
  await box.getByLabel("End", { exact: true }).fill("May 4, 2026"); await p.keyboard.press("Enter");
  await box.getByLabel("Pick start date").click(); await p.locator('.cal-pop [data-d="2026-02-10"]').click();
  await box.getByLabel("Event").fill("Build it"); await p.keyboard.press("Tab");
  assert.deepEqual(await row(p, "Build it"), ["Build it", "2026-02-10", "2026-05-04", "Done", ["Ops", "Legal"]]);
  assert.deepEqual(await p.locator('#rows [data-i="1"]').evaluateAll(l => l.map(x => x.value)), ["Build it", "Done", "2026-02-10", "2026-05-04"], "the list follows");
  await p.reload({ waitUntil: "domcontentloaded" });
  assert.equal((await row(p, "Build it"))[2], "2026-05-04", "saved");
  assert.deepEqual(p.errors, []);
});

test("chart editing: a field that can't be used goes back, and Escape drops what was typed", async () => {
  const p = await open(PLAN), box = p.getByRole("dialog"), msg = box.locator(".wer");
  await ev(p, "Build").locator("rect").first().click();
  for (const [f, v, m] of [["Start", "", /needs a start date/], ["Start", "soon", /isn't readable/], ["End", "2026-02-31", /isn't readable/], ["Event", " ", /needs a name/]]) {
    await box.getByLabel(f, { exact: true }).fill(v); await p.keyboard.press("Enter"); assert.match(await msg.textContent(), m);
  }
  assert.deepEqual((await row(p, "Build")).slice(0, 3), ["Build", "2026-02-02", "2026-04-15"]);
  await box.getByLabel("Start", { exact: true }).fill("2026-06-01"); await p.keyboard.press("Enter");
  assert.match(await msg.textContent(), /end is before the start/);
  await box.getByLabel("End", { exact: true }).fill("2026-07-01"); await p.keyboard.press("Enter");
  assert.equal(await msg.textContent(), "");
  await box.getByLabel("Start", { exact: true }).fill("2026-01-01"); await p.keyboard.press("Escape");
  assert.equal((await row(p, "Build"))[1], "2026-06-01");
  await p.evaluate(() => { ST.rs = "2026-01-01"; ST.re = "2026-08-01"; draw(); });
  await ev(p, "Review").locator("rect").first().click();
  await box.getByLabel("End", { exact: true }).fill("2027-02-01"); await p.keyboard.press("Enter");
  await box.getByLabel("Start", { exact: true }).fill("2027-01-01"); await p.keyboard.press("Enter");
  assert.match(await msg.textContent(), /not on the chart/);
  assert.deepEqual(p.errors, []);
});

test("chart editing: moving from one field, event or lane label to another saves and never misses the click", async () => {
  const p = await open(PLAN), box = p.getByRole("dialog");
  await p.locator('#rows [data-i="0"][data-j="1"]').fill("Jan 19, 2026");
  await ev(p, "Build").locator("rect").last().click();
  assert.equal((await row(p, "Kickoff"))[1], "2026-01-19");
  await box.getByLabel("End", { exact: true }).fill("2026-04-20");
  await ev(p, "Review").locator("rect").first().click();
  await p.getByRole("dialog", { name: "Edit Review" }).waitFor();
  assert.equal((await row(p, "Build"))[2], "2026-04-20");
  await lanes(p);
  assert.equal(await p.locator('#stage [data-ev="1"]').count(), 2, "one in each of its lanes");
  await p.locator('#stage [data-ev="1"]').last().click();
  await box.getByLabel("Event").fill("Make");
  await label(p, "Ops").click();
  await p.getByRole("dialog", { name: "Ops lane" }).waitFor();
  assert.equal((await row(p, "Make"))[2], "2026-04-20");
  await p.getByLabel("Workstream name").fill("Operations");
  await ev(p, "Make").click();
  await p.getByRole("dialog", { name: "Edit Make" }).waitFor();
  assert.deepEqual((await row(p, "Make"))[4], ["Operations", "Legal"]);
  await p.mouse.click(1400, 950);
  assert.equal(await p.locator(".cal-pop").count(), 0);
  assert.deepEqual(p.errors, []);
});

test("chart editing: downloads have no click layer", async () => {
  const p = await open(PLAN);
  for (const v of ["gantt", "lanes", "line"]) {
    await p.locator(`[data-view="${v}"]`).click();
    assert.ok(await p.locator("#stage [data-ev]").count() >= 3);
    assert.ok(!/data-ev|transparent/.test(await p.evaluate(() => svgText() + build())), v);
  }
});

test("chart editing: times can be changed in the popup when hours and minutes are on", async () => {
  const p = await open(JSON.stringify(TIMED)), box = p.getByRole("dialog");
  await ev(p, "Keynote").locator("rect").last().click();
  await box.getByLabel("End time").fill("10:45");
  assert.deepEqual((await row(p, "Keynote"))[6], ["09:00", "10:45"]);
  assert.equal(await p.locator('#rows [data-i="1"][data-t="1"]').inputValue(), "10:45", "the list follows");
  assert.match(await p.locator("#stage").textContent(), /9:00 – 10:45 AM/);
  await box.getByLabel("End time").fill("08:00");
  assert.match(await box.locator(".wer").textContent(), /end is before the start/);
  await box.getByLabel("End time").fill("11:00");
  assert.equal(await box.locator(".wer").textContent(), "");
  await p.keyboard.press("Escape");
  assert.match(await p.evaluate(() => document.activeElement.getAttribute("aria-label")), /9:00 AM to Mar 11, 2027 11:00 AM/);
  await p.locator("#tmw").uncheck();
  await ev(p, "Keynote").locator("rect").first().click();
  assert.equal(await box.locator(".tm").count(), 0);
  assert.deepEqual(p.errors, []);
});

const said = p => p.locator("#msg").textContent();
const importRows = async (p, text, button = "#pbtn") => { await p.evaluate(([t, b]) => { $("paste").value = t; $(b.slice(1)).click(); }, [text, button]); };
const events = p => p.evaluate(() => ST.rows.map(r => r.slice(0, 4)));

test("import: common names for the end date are read, and a lone due date is the event's day", async () => {
  const p = await open(), parse = t => p.evaluate(t => parseText(t).rows.map(r => r.slice(0, 3)), t);
  for (const h of ["End", "Finish date", "Due", "Due date", "DEADLINE", "Until", "To", "End date (optional)"]) assert.deepEqual(await parse(`Task\tStart date\t${h}\nPlan\t2027-01-04\t2027-02-01`), [["Plan", "2027-01-04", "2027-02-01"]], h);
  for (const h of ["Begin date", "From", "Date"]) assert.deepEqual(await parse(`Task\t${h}\nPlan\t2027-01-04`), [["Plan", "2027-01-04", ""]], h);
  await importRows(p, "Task\tDue date\tOwner\nPlan\t2027-02-01\tPriya");
  assert.deepEqual(await events(p), [["Plan", "2027-02-01", "", ""]]);
  assert.equal(await said(p), "Loaded 1 row. Not used: Owner.");
});

test("import: says which columns weren't used", async () => {
  const p = await open();
  await importRows(p, "Task\tStart\tOwner\tCost\tNotes\tRisk\tEmpty\tStatus\nPlan\t2027-01-04\tPriya\t5\tx\tlow\t\tDone\nWaiting\tTBC");
  assert.equal(await said(p), "Loaded 1 row. Skipped 1 row without a name or a readable start date. Not used: Owner, Cost, Notes and 1 more.");
  assert.equal(await p.evaluate(() => ST.cats.length), 3);
});

test("import: without headings, says which column was read as a new status", async () => {
  const p = await open();
  await importRows(p, "Plan\t2027-01-04\t2027-02-01\tPriya\nBuild\t2027-02-02\t2027-04-01\tTom\nTest\t2027-04-02\t\tPriya");
  assert.equal(await said(p), "Loaded 3 rows. Read column 4 as Status: Priya, Tom. Add a heading row to change that.");
  const q = await open();
  await importRows(q, "Plan\t2027-01-04\t2027-02-01\tDone\tOps\tPriya\nBuild\t2027-02-02\t\tPlanned\tLegal");
  assert.equal(await said(q), "Loaded 2 rows. Not used: column 6.");
  const r = await open();
  await importRows(r, "Plan\t2027-01-04\t2027-02-01\tDone\tOps\nBuild\t2027-02-02\t\tPlanned");
  assert.equal(await said(r), "Loaded 2 rows.");
});

test("import: the example's title goes with its events, and a typed title stays", async () => {
  const titles = p => p.evaluate(() => [ST.title, ST.sub, $("title").value, $("sub").value]), row = "Plan\t2027-01-04";
  let p = await open();
  await importRows(p, row);
  assert.deepEqual(await titles(p), ["", "", "", ""]);
  assert.ok(!/Project timeline|Key milestones/.test(await p.evaluate(() => build())));
  p = await open();
  await p.locator('[data-view="gantt"]').click(); // the example is no longer untouched, so this one asks
  await importRows(p, row);
  await p.locator("#rep_y").click();
  await p.waitForFunction(() => ST.rows.length === 1);
  assert.deepEqual(await titles(p), ["", "", "", ""]);
  p = await open();
  const before = await titles(p);
  await importRows(p, row, "#pabtn");
  assert.deepEqual(await titles(p), before, "adding to the example keeps its title");
  p = await open();
  await edit(p);
  await importRows(p, row);
  await p.locator("#rep_y").click();
  await p.waitForFunction(() => ST.rows.length === 1);
  assert.deepEqual((await titles(p)).filter((_, i) => i % 2 === 0), ["My own plan", "My own plan"]);
  p = await open(JSON.stringify({ title: "Project timeline", sub: "Our year", rows: [["Mine", "2026-01-01", "", "", []]] }));
  await importRows(p, row);
  await p.locator("#rep_y").click();
  await p.waitForFunction(() => ST.rows[0][0] === "Plan");
  assert.deepEqual((await titles(p)).slice(0, 2), ["Project timeline", "Our year"]);
});

const state = p => p.evaluate(() => JSON.stringify([ST.rows, ST.cats]));
const undoBtn = p => p.locator("#msg button", { hasText: "Undo" });

test("undo: deleted events come back one at a time, in place, and later edits are kept", async () => {
  const p = await open(), before = await state(p), all = await names(p);
  await p.locator("#rows [data-del]").nth(1).click();
  assert.equal(await said(p), "Deleted “Discovery”. Undo");
  assert.equal(await p.evaluate(() => document.activeElement.dataset.del), "1", "the keyboard keeps its place");
  await p.locator("#rows [data-del]").nth(4).click();
  await p.keyboard.press("Control+z");
  assert.deepEqual(await names(p), all.filter(n => n !== "Discovery"));
  await p.keyboard.press("Meta+z");
  assert.equal(await state(p), before);
  await p.keyboard.press("Control+z");
  assert.equal(await state(p), before, "nothing more to undo");
  await p.locator("#rows [data-del]").first().click();
  await p.locator("#rows [data-j='0']").first().fill("Renamed");
  await undoBtn(p).click();
  assert.deepEqual((await names(p)).slice(0, 2), ["Kickoff", "Renamed"]);
  assert.equal(await undoBtn(p).count(), 0);
  assert.deepEqual(p.errors, []);
});

test("undo: Ctrl+Z in a text field is left to the typing there", async () => {
  const p = await open(), n = (await names(p)).length;
  await p.locator("#rows [data-del]").first().click();
  await p.locator("#title").click();
  await p.keyboard.press("End");
  await p.keyboard.type(" X");
  await p.keyboard.press("Control+z");
  assert.equal((await names(p)).length, n - 1);
  await undoBtn(p).click();
  assert.equal((await names(p)).length, n);
});

test("undo: categories, workstreams and Clear all", async () => {
  const p = await open(), before = await state(p);
  await p.locator("#cats [data-dk]").nth(1).click();
  assert.equal(await said(p), "Deleted the Planned category. 4 events changed to Auto. Undo");
  await undoBtn(p).click();
  assert.equal(await state(p), before);
  await editList(p);
  await p.getByRole("button", { name: "Delete Design" }).click();
  await p.locator("#rep_y").click();
  await p.waitForFunction(() => !wsList().includes("Design"));
  await undoBtn(p).click();
  assert.equal(await state(p), before);
  await p.locator("#clear").click();
  await p.locator("#rep_y").click();
  await p.waitForFunction(() => !ST.rows.length);
  assert.equal(await said(p), "Cleared 10 events. Undo");
  await undoBtn(p).click();
  assert.equal(await state(p), before);
  // An event comes back with its category's current name.
  await p.locator("#rows [data-del]").first().click();
  await p.locator("#cats [data-f=n]").first().fill("Finished");
  await undoBtn(p).click();
  assert.equal((await statuses(p))[0], "Finished");
  assert.deepEqual(p.errors, []);
});

test("undo: nothing from one timeline comes back in another", async () => {
  const p = await open();
  await p.locator("#rows [data-del]").first().click();
  await importRows(p, "Plan\t2027-01-04");
  await p.locator("#rep_y").click();
  await p.waitForFunction(() => ST.rows.length === 1);
  assert.equal(await undoBtn(p).count(), 0);
  await p.locator("h1").click();
  await p.keyboard.press("Control+z");
  assert.deepEqual(await names(p), ["Plan"]);
});

test("undo: the message is in sight on a phone and beside a tall chart", async () => {
  for (const [width, height] of [[390, 844], [1280, 720]]) {
    const p = await open();
    await p.setViewportSize({ width, height });
    await p.evaluate(() => { ST.view = "gantt"; for (let i = 0; i < 25; i++) ST.rows.push(["Extra " + i, "2026-05-01", "", "", []]); rows(); draw(); });
    await p.locator("#rows [data-del]").nth(3).click();
    const b = await undoBtn(p).boundingBox(), foot = await p.locator(".axfoot").boundingBox();
    assert.ok(b.y >= 0 && b.y + b.height <= height && b.x + b.width <= width, `${width}px: ${JSON.stringify(b)}`);
    if (width > 900) assert.ok(b.y + b.height <= foot.y, "clear of the footer");
    assert.ok(await p.evaluate(({ x, y, width: w, height: h }) => document.elementFromPoint(x + w / 2, y + h / 2).textContent === "Undo", b));
    await undoBtn(p).click();
    assert.equal((await names(p)).length, 35);
  }
});

test("dates can be picked with the keyboard, and the focus comes back", async () => {
  const p = await open(), focus = () => p.evaluate(() => document.activeElement.dataset.d || document.activeElement.getAttribute("aria-label"));
  await p.locator("#rows .cal").nth(1).focus();
  await p.keyboard.press("Enter");
  assert.equal(await focus(), await p.evaluate(() => ST.rows[0][1]), "an empty end opens on the start date");
  const start = await focus(), plus = n => p.evaluate(([d, n]) => iso(new Date(pd(d).getFullYear(), pd(d).getMonth(), pd(d).getDate() + n)), [start, n]);
  await p.keyboard.press("ArrowDown");
  await p.keyboard.press("ArrowRight");
  assert.equal(await focus(), await plus(8));
  await p.keyboard.press("Enter");
  assert.equal(await p.evaluate(() => ST.rows[0][2]), await plus(8));
  assert.equal(await focus(), "Pick end date, Kickoff");
  await p.keyboard.press("Enter");
  await p.keyboard.press("Escape");
  assert.equal(await p.locator(".cal-pop").count(), 0);
  assert.equal(await focus(), "Pick end date, Kickoff");
  assert.deepEqual(p.errors, []);
});

test("repeated controls name their event or category, and follow a rename", async () => {
  const p = await open(), labels = s => p.locator(s).evaluateAll(l => l.map(e => e.getAttribute("aria-label")));
  for (const s of ["#rows select", "#rows [data-del]", "#rows .cal", "#cats [data-dk]"]) { const l = await labels(s); assert.equal(new Set(l).size, l.length, s); }
  await p.locator("#rows [data-j='0']").first().fill("Launch");
  assert.equal((await labels("#rows [data-del]"))[0], "Delete event, Launch");
  assert.match(await p.locator("#stage svg").first().getAttribute("aria-label"), /^Project timeline, Milestone line, 10 events$/);
});

test("Add row goes to the new event's name, and an unreadable timeline date says so", async () => {
  const p = await open();
  await p.locator("#add").click();
  await p.keyboard.type("Retro");
  assert.equal((await names(p)).at(-1), "Retro");
  await p.locator("#tl_rs").fill("soon");
  assert.equal(await p.locator("#rngm").isVisible(), true);
  await p.locator("#tl_rs").fill("2026-09-01");
  assert.equal(await p.locator("#rngm").isVisible(), false);
});

test("the compact event list and the chart fit without cutting anything off", async () => {
  const p = await open();
  for (const ws of ["1", "0"]) {
    await p.evaluate(v => { ST.ws = v; rows(); draw(); }, ws);
    assert.deepEqual(await p.locator("#rows .dt input").evaluateAll(l => l.filter(e => e.value && e.scrollWidth > e.clientWidth + 1).map(e => e.value)), []);
  }
  await p.setViewportSize({ width: 1024, height: 768 });
  assert.equal(await p.evaluate(() => stage.scrollWidth - stage.clientWidth), 0);
});

test("phone: Edit and Preview take turns, keep their place, and messages show in both", async () => {
  // Clicks at a point, because locator.click() scrolls the page first.
  const p = await open(), pane = n => ({ click: async () => { const b = await p.locator(`[data-pane=${n}]`).boundingBox(); await p.mouse.click(b.x + b.width / 2, b.y + b.height / 2); }, getAttribute: a => p.locator(`[data-pane=${n}]`).getAttribute(a) }), shown = s => p.locator(s).isVisible();
  assert.equal(await shown(".pane"), false, "not on a computer");
  await p.setViewportSize({ width: 390, height: 844 });
  assert.deepEqual([await shown("aside"), await shown("#stage")], [true, false]);
  await p.locator("#rows [data-del]").nth(6).scrollIntoViewIfNeeded();
  await p.locator("#rows [data-del]").nth(6).click();
  assert.equal(await undoBtn(p).isVisible(), true);
  const y = await p.evaluate(() => scrollY);
  assert.ok(y > 300);
  await pane("preview").click();
  assert.deepEqual([await shown("aside"), await shown("#stage"), await shown("#e_png"), await undoBtn(p).isVisible()], [false, true, true, true]);
  const box = await p.locator("#stage").boundingBox();
  assert.ok(box.y > 0 && box.y + box.height < 844, "the picture is in sight");
  assert.equal(await pane("preview").getAttribute("aria-pressed"), "true");
  await pane("edit").click();
  assert.equal(await p.evaluate(() => scrollY), y);
  await pane("preview").click();
  await p.setViewportSize({ width: 1280, height: 800 });
  assert.deepEqual([await shown("aside"), await shown("#stage")], [true, true]);
  assert.deepEqual(p.errors, []);
});

test("line thickness: thin for new timelines, thick for ones saved before the setting", async () => {
  const p = await open(), bar = q => q.evaluate(() => Math.max(...[...document.querySelectorAll("#stage svg > rect")].filter(r => +r.getAttribute("width") > 1050 && +r.getAttribute("width") < 1200).map(r => +r.getAttribute("height"))));
  assert.equal(await p.locator("#ln").inputValue(), "thin");
  assert.equal(await bar(p), 3);
  await p.locator("#ln").selectOption("thick");
  assert.equal(await bar(p), 20);
  assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem("tl-v2")).ln), "thick");
  // Gantt and Swimlanes have no such line, so the menu goes away there.
  for (const [view, shown] of [["gantt", false], ["lanes", false], ["line", true]]) {
    await p.locator(`[data-view="${view}"]`).click();
    assert.equal(await p.locator("#ln").isVisible(), shown, view);
  }
  const old = { title: "Mine", font: "Arial", font2: "Georgia", rows: [["A", "2026-01-05", "", "Done", []], ["B", "2026-03-05", "2026-04-05", "Done", []]] };
  const q = await open(JSON.stringify(old));
  assert.equal(await q.locator("#ln").inputValue(), "thick");
  assert.equal(await bar(q), 20);
  assert.equal(await q.evaluate(() => ST.font2), "Georgia", "a saved font is kept");
  const r = await open(JSON.stringify({ ...old, ln: "thin" }));
  assert.equal(await bar(r), 3);
  assert.deepEqual([...p.errors, ...q.errors, ...r.errors], []);
});

test("Milestone line: the dashed Today line, the years, and labels that stay apart", async () => {
  const p = await open();
  const got = await p.evaluate(() => {
    const svg = () => document.querySelector("#stage svg"), dashed = () => svg().querySelectorAll('path[stroke-dasharray="6 5"]').length, texts = () => [...svg().querySelectorAll("text")].filter(t => !t.closest("[aria-hidden]"));
    const labels = () => [...svg().querySelectorAll("g[text-anchor]:not([aria-hidden])")].map(g => g.getBBox());
    const clash = b => b.some((r, i) => b.some((s, j) => j < i && Math.min(r.x + r.width, s.x + s.width) - Math.max(r.x, s.x) > 1 && Math.min(r.y + r.height, s.y + s.height) - Math.max(r.y, s.y) > 1));
    const out = { labels: labels().length, clash: clash(labels()), on: [dashed(), texts().some(t => t.textContent === "Today")] };
    ST.today = "0"; draw(); out.off = [dashed(), texts().some(t => t.textContent === "Today")];
    // Within a year the years are on the month row only. Over a longer time every date has its own.
    ST.rows = [["A", "2026-11-05", "", "", []], ["B", "2027-02-05", "2027-03-01", "", []]]; draw();
    out.short = texts().map(t => t.textContent).filter(t => /\d/.test(t) && !/^Key/.test(t));
    ST.rows[1][2] = "2028-03-01"; draw();
    out.long = texts().map(t => t.textContent).filter(t => /^(Nov 5|Feb 5)/.test(t));
    return out;
  });
  assert.equal(got.labels, 10);
  assert.equal(got.clash, false);
  assert.deepEqual(got.on, [1, true]);
  assert.deepEqual(got.off, [0, false]);
  assert.deepEqual(got.short.sort(), ["2026", "2027", "Feb 5 – Mar 1", "Nov 5"]);
  assert.deepEqual(got.long.sort(), ["Feb 5, 2027 – Mar 1, 2028", "Nov 5, 2026"]);
  assert.deepEqual(p.errors, []);
});

test("chart editing: events on the Milestone line open from their name or marker", async () => {
  const p = await open(PLAN), box = p.getByRole("dialog");
  await p.locator('[data-view="line"]').click();
  for (const part of [0, 1]) { await ev(p, "Build").locator("rect").nth(part).click(); await p.getByRole("dialog", { name: "Edit Build" }).waitFor(); await p.keyboard.press("Escape"); }
  await p.keyboard.press("Enter");
  await box.getByLabel("End", { exact: true }).fill("May 4"); await p.keyboard.press("Enter");
  assert.equal((await row(p, "Build"))[2], "2026-05-04", "an end without a year follows the start");
  assert.equal(await box.count(), 1, "stays open after a change");
  await p.keyboard.press("Escape");
  // A short event inside a longer one can still be clicked on the line itself.
  await p.evaluate(() => { ST.rows = [["Long", "2026-01-01", "2026-12-01", "", []], ["Short", "2026-05-01", "2026-06-15", "", []]]; rows(); draw(); });
  await ev(p, "Short").locator("rect").last().click();
  await p.getByRole("dialog", { name: "Edit Short" }).waitFor();
  assert.deepEqual(p.errors, []);
});

test("dates: a missing year and quarters are filled in", async () => {
  const p = await open(), got = await p.evaluate(() => {
    const d = (s, o) => { const r = pdl(s, o); return r && iso(r); }, ref = new Date(2026, 11, 26), from = new Date(2026, 10, 20);
    return [d("Jan 5", { ref }), d("5 Jan", { ref }), d("Mon, Nov 9th", { ref }), d("Feb 3", { from }), d("Dec 1", { from, end: true }), d("Nov 20", { from }), d("Dec 1", { to: new Date(2027, 1, 1) }), d("Feb 29", { ref }),
      d("Q2 2027"), d("Q2 2027", { end: true }), d("2027 Q4", { end: true }), d("q1 '28"), d("Q1", { ref }), d("Phase 1"), d("Room 101"), d("Feb 31", { ref }), d("Q5 2027"), d("May"), d("")];
  });
  assert.deepEqual(got, ["2027-01-05", "2027-01-05", "2026-11-09", "2027-02-03", "2026-12-01", "2026-11-20", "2026-12-01", "2028-02-29", "2027-04-01", "2027-06-30", "2027-12-31", "2028-01-01", "2027-01-01", null, null, null, null, null, null]);
});

test("import: rows without years stay in order, and quarters work with or without headings", async () => {
  const p = await open(), rows = t => p.evaluate(t => { const r = parseText(t); return [r.rows.map(x => x.slice(0, 3).join(" ")), r.first]; }, t);
  assert.deepEqual(await rows("Event\tStart\tEnd\nA\tNov 1, 2026\tJan 5\nB\tFeb 3\t\nC\tOct 1\t\nD\tJan 9\t"), [["A 2026-11-01 2027-01-05", "B 2027-02-03 ", "C 2027-10-01 ", "D 2028-01-09 "], "Jan 5 as Jan 5, 2027"]);
  assert.deepEqual(await rows("Q2 2027\tQ2 2027\tQ3 2027"), [["Q2 2027 2027-04-01 2027-09-30"], "Q2 2027 as Apr 1, 2027"]);
  assert.deepEqual(await rows("Plan\t2027-01-01\t2027-02-01"), [["Plan 2027-01-01 2027-02-01"], ""]);
  assert.deepEqual(p.errors, []);
});

test("import: 5/6/2027 says how it was read and can be read the other way", async () => {
  const p = await open(), said = () => p.locator("#msg").textContent(), dates = () => p.evaluate(() => ST.rows.map(r => r[1]));
  const load = t => p.evaluate(t => { ST.rows = []; $("paste").value = t; $("pbtn").click(); }, t);
  await load("Event\tStart\nA\t5/6/2027\nB\t7/8/2027\nC\t2027-09-01");
  assert.match(await said(), /^Loaded 3 rows\. Read 5\/6\/2027 as May 6\. Read day first$/);
  await p.evaluate(() => { ST.rows[1][1] = "2027-12-12"; });
  await p.getByRole("button", { name: "Read day first" }).click();
  assert.deepEqual(await dates(), ["2027-06-05", "2027-12-12", "2027-09-01"], "a date changed since then is kept");
  assert.match(await said(), /^Read 5\/6\/2027 as Jun 5\./);
  await p.getByRole("button", { name: "Read month first" }).click();
  assert.deepEqual(await dates(), ["2027-05-06", "2027-12-12", "2027-09-01"]);
  // Another date settles it, or there is nothing to settle.
  for (const t of ["Event\tStart\nA\t5/6/2027\nB\t25/6/2027", "Event\tStart\nA\t5/6/2027\nB\t6/25/2027", "Event\tStart\nA\t5/5/2027"]) { await load(t); assert.ok(!/Read/.test(await said()), t); }
  assert.deepEqual(p.errors, []);
});
