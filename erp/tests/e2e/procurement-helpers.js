/** Shared browser helpers for the procurement e2e suites (stage 5 onwards). */
const { E, q, toast } = require("../lib");

async function ask(p, href, query, hitText, metres) {
  await p.goto(E + href);
  await p.waitForSelector("[data-testid=metres]");
  await p.fill("[data-testid=cat-search]", query);
  await p.waitForSelector("[data-testid=cat-hit]");
  await p.locator("[data-testid=cat-hit]", { hasText: hitText }).first().click();
  await p.waitForSelector("[data-testid=picked]");
  await p.fill("[data-testid=metres]", String(metres));
  await p.click("[data-testid=create-request]");
  await p.waitForURL(/\/procurement\/\d+$/);
  await p.waitForSelector("[data-testid=request-head]");
  return Number(p.url().match(/procurement\/(\d+)/)[1]);
}
async function answer(p, id, kind, mtr = 500, rate = "100") {
  await p.goto(`${E}/procurement/${id}`);
  await p.waitForSelector("[data-testid=answer-box]");
  await p.click(`[data-testid=ans-${kind}]`);
  if (kind !== "not_available" && kind !== "pending") { await p.fill("[data-testid=ans-mtr]", String(mtr)); if (await p.locator("[data-testid=ans-rate]").count()) await p.fill("[data-testid=ans-rate]", String(rate)); await p.fill("[data-testid=ans-lead]", "2"); }
  await p.click("[data-testid=save-answer]");
  await p.waitForTimeout(1600);
  return await toast(p);
}
async function approve(p, id, sell = 150, metres = null) {
  await p.goto(`${E}/procurement/${id}`);
  await p.waitForSelector("[data-testid=customer-box]");
  await p.fill("[data-testid=sell-rate]", String(sell));
  if (metres != null) await p.fill("[data-testid=approve-metres]", String(metres));
  await p.click("[data-testid=cust-approve]");
  await p.waitForTimeout(1600);
  return await toast(p);
}
async function together(p, ids, instr = []) {
  await p.goto(E + "/procurement?stage=approved");
  await p.waitForSelector("[data-testid=order-together]");
  for (const id of ids) await p.locator(`[data-testid=tick-${q(`select req_no from procurement_requests where id=${id}`)}]`).check();
  for (const i of instr) await p.check(`[data-testid=ins-${i}]`);
  await p.click("[data-testid=together-place]");
  await p.waitForTimeout(2200);
  return /\/procurement\/pos\/(\d+)/.test(p.url()) ? Number(p.url().match(/pos\/(\d+)/)[1]) : null;
}
/** capture the server-action request a click makes, so another user can REPLAY it (proves the server — not the hidden button — enforces the rule) */
async function capture(page, click) {
  let got = null;
  const h = (rq) => { if (rq.method() === "POST" && rq.headers()["next-action"]) got = { url: rq.url(), id: rq.headers()["next-action"], ct: rq.headers()["content-type"], body: rq.postData() }; };
  page.on("request", h); await click(); await page.waitForTimeout(1900); page.off("request", h);
  return got;
}
const replay = async (ctx, cap, body = cap.body) => (await (await ctx.request.post(cap.url, { headers: { "next-action": cap.id, "content-type": cap.ct || "text/plain;charset=UTF-8", accept: "text/x-component" }, data: body })).text());
const withBody = (cap, fn) => { const a = JSON.parse(cap.body); fn(a[0]); return JSON.stringify(a); };
const okOf = (t) => /"ok":true/.test(t);
const errOf = (t) => (t.match(/"error":"([^"]*)"/) || [])[1] || "";
module.exports = { ask, answer, approve, together, capture, replay, withBody, okOf, errOf };
