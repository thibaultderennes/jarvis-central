// Report emails (lib/reportMail.ts): which reports are mailed, the safe markdown converter, and the rendered email for
// three realistic reports (a project review, a security audit, a recap). The rendered HTML and text are compared with
// the snapshots in test/snapshots/; after a deliberate change to the email, refresh them with
// `UPDATE_SNAPSHOTS=1 npm test` and look at the diff.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { cleanMailSettings, effectiveMailKinds, renderTestMail, DEFAULT_MAIL_KINDS, HTML_BUDGET, mailKind, mailKinds, mailSubject, mdToHtml, inline, renderReportMail, reportStats, shouldMail, safeHref, withoutTop } from "../lib/reportMail.ts";

const ORIGIN = "https://jarvis.example.test";
const fixture = (f) => JSON.parse(fs.readFileSync(new URL(`./fixtures/${f}`, import.meta.url), "utf8"));
const render = (f) => { const { review, project } = fixture(f); return renderReportMail(review, { origin: ORIGIN, project }); };
function snapshot(name, actual) {
  const file = new URL(`./snapshots/${name}`, import.meta.url);
  if (process.env.UPDATE_SNAPSHOTS || !fs.existsSync(file)) { fs.mkdirSync(new URL("./snapshots/", import.meta.url), { recursive: true }); fs.writeFileSync(file, actual); return; }
  assert.equal(actual, fs.readFileSync(file, "utf8"), `${name} changed: run UPDATE_SNAPSHOTS=1 npm test if that was meant`);
}

test("mailKind: every report row has a kind, docs split by meta", () => {
  assert.equal(mailKind({ type: "project", title: "x", meta: {} }), "project");
  assert.equal(mailKind({ type: "security", title: "x", meta: {} }), "security");
  assert.equal(mailKind({ type: "doc", title: "x", meta: { kind: "analysis" } }), "analysis");
  assert.equal(mailKind({ type: "doc", title: "Routine trial · Shop", meta: { file: "routine-trial/2026-12-14" } }), "routine-trial");
  assert.equal(mailKind({ type: "doc", title: "Project setup · 2026-12-01", meta: { kind: "project-setup" } }), "setup");
  assert.equal(mailKind({ type: "doc", title: "Checklist refresh · 2026-12-01", meta: { kind: "checklist-refresh" } }), "plan");
  assert.equal(mailKind({ type: "doc", title: "Pricing strategy", meta: {} }), "strategy");
});

test("mailKinds: unset = defaults, off = none, a list keeps only known kinds", () => {
  assert.deepEqual([...mailKinds(undefined)].sort(), [...DEFAULT_MAIL_KINDS].sort());
  assert.ok(!mailKinds("").has("plan"));
  assert.equal(mailKinds("off").size, 0);
  assert.deepEqual([...mailKinds("project, security,nonsense")], ["project", "security"]);
});

test("shouldMail: kind switched off, and an old mirrored file seen for the first time, are not mailed", () => {
  const now = new Date("2026-12-21T12:00:00Z"), kinds = mailKinds(undefined);
  assert.equal(shouldMail({ type: "security", title: "x", meta: { file: "docs/audits/2026-12-19-audit.md", date: "2026-12-19" } }, kinds, now), true);
  assert.equal(shouldMail({ type: "security", title: "x", meta: { file: "docs/audits/2026-10-01-audit.md", date: "2026-10-01" } }, kinds, now), false);
  assert.equal(shouldMail({ type: "doc", title: "Project plan · 2026-12-20", meta: { kind: "project-plan" } }, kinds, now), false);
  assert.equal(shouldMail({ type: "recap", title: "x", meta: {} }, mailKinds("project"), now), false);
});

test("markdown: HTML in the report is text, links only to safe places", () => {
  const ctx = { origin: ORIGIN };
  const html = mdToHtml("Hi <img src=x onerror=alert(1)> **bold**\n\n[bad](javascript:alert(1)) [ok](https://x.test/a?b=1&c=2) [site](/p/a)", ctx);
  assert.ok(!html.includes("<img"));
  assert.ok(html.includes("&lt;img src=x onerror=alert(1)&gt;"));
  assert.ok(!/href="javascript/i.test(html));
  assert.ok(html.includes(`href="https://x.test/a?b=1&amp;c=2"`));
  assert.ok(html.includes(`href="${ORIGIN}/p/a"`));
  assert.equal(safeHref("//evil.test/x", ctx), null);
  assert.equal(safeHref("data:text/html,x", ctx), null);
  assert.equal(inline("a `<b>` c", ctx).includes("&lt;b&gt;"), true);
  assert.ok(inline("snake_case_name stays", ctx).includes("snake_case_name"));
});

test("markdown: headings, nested lists, tables, quotes, code", () => {
  const html = mdToHtml("# T\n## S\n- a\n  - b\n1. one\n\n| x | y |\n|---|---|\n| 1 | 2 |\n\n> q\n\n```\n<raw>\n```", { origin: ORIGIN });
  for (const tag of ["<h1", "<h2", "<ul", "<ol", "<table", "<th", "<td", "<pre"]) assert.ok(html.includes(tag), tag);
  assert.equal((html.match(/<ul/g) || []).length, 2, "the nested list is its own list");
  assert.ok(html.includes("&lt;raw&gt;"));
});

test("project review: subject, verdict, numbers, Top 3, advisor notes, links", () => {
  const m = render("mail-project-review.json");
  assert.equal(m.subject, "[At risk] Example Shop · Project review · Checkout shipped, but the launch date now depends on two unanswered vendor emails");
  assert.equal(m.url, `${ORIGIN}/reviews?id=6f1c2a8e-3b4d-4e5f-8a9b-0c1d2e3f4a5b`);
  for (const s of ["At risk", "Items done", "PRs merged", "5 / 6", "9h 05m", "Product numbers", "Conversion pct", "Last week&#39;s Top 3", "Top 3 for this week", "Product owner", "Discuss or adjust with Claude", "#thread-6f1c2a8e", "stopReports"]) assert.ok(m.html.includes(s), s);
  assert.ok(!m.html.includes("<script>"), "report text is escaped");
  assert.ok(m.html.includes("&lt;script&gt;"));
  assert.ok(m.html.length < HTML_BUDGET);
  assert.ok(m.text.includes("TOP 3 FOR THIS WEEK\n1. Email both packaging vendors"));
  assert.ok(m.text.includes("checklist (https://jarvis.example.test/p/example-shop)"));
  snapshot("mail-project-review.html", m.html);
  snapshot("mail-project-review.txt", m.text);
});

test("security audit: findings by severity, no Top 3 block, dated by the file", () => {
  const m = render("mail-audit.json");
  assert.ok(m.subject.startsWith("[At risk] Example API · Security audit · 0 critical, 2 high"));
  assert.deepEqual(reportStats(fixture("mail-audit.json").review)[0].stats.map((s) => `${s.label} ${s.value}`), ["Critical 0", "High 2", "Medium 3", "Low 1"]);
  assert.ok(m.html.includes("December 19, 2026"));
  assert.ok(!m.html.includes("Top 3 for this week"));
  snapshot("mail-audit.html", m.html);
  snapshot("mail-audit.txt", m.text);
});

test("recap: no verdict, cross-project header, failed reviews counted", () => {
  const m = render("mail-recap.json");
  assert.equal(mailSubject(fixture("mail-recap.json").review, null).startsWith("All projects · Week recap · "), true);
  assert.ok(m.html.includes("Reviews that failed"));
  assert.ok(m.html.includes("Top 3 for this week"));
  assert.ok(m.html.includes("Week of December 14, 2026"));
  snapshot("mail-recap.html", m.html);
  snapshot("mail-recap.txt", m.text);
});

test("a report too long for Gmail drops the advisor notes, then cuts the body, and says so", () => {
  const { review, project } = fixture("mail-project-review.json");
  const long = "Lorem ipsum dolor sit amet, a sentence about the week. ".repeat(40);
  const big = { ...review, body_md: Array.from({ length: 60 }, (_, i) => `## Part ${i}\n${long}`).join("\n\n") };
  const m = renderReportMail(big, { origin: ORIGIN, project });
  assert.ok(m.html.length <= HTML_BUDGET + 20_000, `html is ${m.html.length}`);
  assert.ok(m.html.includes("The rest of this report is on the site."));
  assert.ok(m.html.includes("Also on the site: the full notes from CEO, Product owner"));
  assert.ok(m.text.includes("Part 59"), "the text part keeps everything");
});

test("withoutTop: the Top 3 section leaves the body (it has its own block), the rest stays", () => {
  const md = withoutTop(fixture("mail-project-review.json").review.body_md);
  assert.ok(!/Top 3 for this week/.test(md));
  assert.ok(md.includes("## Summary") && md.includes("## What happened") && md.includes("## Risks"));
  assert.equal(withoutTop("# R\n## Top 3\n- a\n### detail\n- b\n## Next\nkeep"), "# R\n## Next\nkeep");
  const m = render("mail-project-review.json");
  assert.equal((m.html.match(/Top 3 for this week/g) || []).length, 1, "shown once, in its own block");
});

test("effectiveMailKinds: the setting stored by setup wins, then JARVIS_MAIL_TYPES, then the defaults", () => {
  assert.deepEqual([...effectiveMailKinds({ value: "security" }, "project")], ["security"]);
  assert.equal(effectiveMailKinds({ value: "off" }, "project").size, 0);
  assert.deepEqual([...effectiveMailKinds(null, "project")], ["project"]);
  assert.deepEqual([...effectiveMailKinds(undefined, undefined)].sort(), [...DEFAULT_MAIL_KINDS].sort());
  assert.deepEqual([...effectiveMailKinds({ value: 3 }, "recap")], ["recap"], "a malformed stored value is ignored");
});

test("cleanMailSettings: a 64-hex hash, known kinds, off or null; anything else refused", () => {
  const h = "a".repeat(64);
  assert.deepEqual(cleanMailSettings({ token_hash: h }), { token_hash: h });
  assert.deepEqual(cleanMailSettings({ types: ["project", "security", "project"] }), { types: "project,security" });
  assert.deepEqual(cleanMailSettings({ types: [] }), { types: "off" });
  assert.deepEqual(cleanMailSettings({ types: "off" }), { types: "off" });
  assert.deepEqual(cleanMailSettings({ types: null }), { types: null });
  for (const b of [{}, { token_hash: "A".repeat(64) }, { token_hash: "a".repeat(63) }, { token_hash: 1 }, { types: ["nonsense"] }, { types: "project" }, { types: [1] }])
    assert.ok("error" in cleanMailSettings(b), JSON.stringify(b));
  assert.match(cleanMailSettings({ types: ["project", "nope"] }).error, /Unknown report kinds: nope/);
});

test("renderTestMail: the newest report marked [Test], or a short note when the site has none", () => {
  const { review, project } = fixture("mail-audit.json");
  const m = renderTestMail(review, { origin: ORIGIN, project });
  assert.match(m.subject, /^\[Test\] /);
  assert.equal(m.id, review.id);
  const none = renderTestMail(null, { origin: ORIGIN });
  assert.equal(none.id, "test");
  assert.match(none.subject, /^\[Test\] /);
  assert.match(none.text, /no report on your Jarvis Central yet/);
  assert.ok(none.html.includes(ORIGIN));
});
