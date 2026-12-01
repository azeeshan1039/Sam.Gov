import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import availability from "./fixtures/v1/availability.json";
import catalog from "./fixtures/v1/sam-catalog.json";

const manager = {
  id: 1,
  email: "manager@example.test",
  full_name: "QA Manager",
  role: "admin",
  company_id: 10,
  is_active: true,
};

async function authenticate(page: Page, currentUser = manager) {
  await page.addInitScript((user) => {
    localStorage.setItem("samgov-auth-user", JSON.stringify(user));
  }, currentUser);
  await page.route("**/api/backend/notifications/agent**", (route) => route.fulfill({
    contentType: "application/json",
    body: JSON.stringify({ notifications: [], unread_count: 0 }),
  }));
  await page.route("**/api/backend/health", (route) => route.fulfill({ json: { status: "ok" } }));
  await page.route("**/api/backend/opportunities/stale", (route) => route.fulfill({ json: { bids: [] } }));
}

test("@critical page headers use one blue tint without a grid and the shared sans-serif font", async ({ page, browserName }, testInfo) => {
  test.setTimeout(120_000);
  const longTitle = "Replacement drive assembly for industrial equipment and onsite integration " + "QA".repeat(45);
  const notice = { id: "NOTICE-VISUAL", solicitationNumber: "QA-VISUAL", title: longTitle, description: "Test procurement" };
  await page.context().route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/sam-gov") return route.fulfill({ json: catalog });
    if (path === "/api/backend/auth/team") return route.fulfill({ json: {
      slots_remaining: 2, max_team_members: 5, default_active_bid_limit: 15,
      company_monthly_goal: 50, members: [], pending_invites: [],
    } });
    if (path === "/api/backend/pipeline/agent-bid-data") return route.fulfill({ json: {
      date_from: "2026-11-01", date_to: "2026-11-30",
    } });
    if (path === "/api/backend/emails/deliverability-settings") return route.fulfill({ json: { rules: [] } });
    if (path === "/api/backend/emails/bids/96/threads") return route.fulfill({ json: {
      bid: { solicitation_number: notice.solicitationNumber }, current_user_id: manager.id,
      account: null, threads: [], outbox: [], vendors: [],
    } });
    if (path === "/api/sam-gov/sessions") return route.fulfill({ json: { sessions: [
      { id: 42, opportunity_id: notice.id, opportunity_title: longTitle, target_price: 15000,
        status: "active", created_at: "2026-11-01T12:00:00Z", supplier_count: 0 },
    ] } });
    if (path === "/api/sam-gov/negotiate/42") return route.fulfill({ json: {
      id: 42, opportunity_id: notice.id, status: "active", suppliers: [],
    } });
    if (path.startsWith("/api/sam-gov/opportunity/")) return route.fulfill({ json: notice });
    if (path === "/api/backend/pipeline/bids/96") return route.fulfill({ json: {
      bid: { id: 96, bid_id: notice.id, title: longTitle, solicitation_number: notice.solicitationNumber,
        portal: "SAM.GOV", external_notice_id: notice.id, internal_status: "Finding Supplier" },
    } });
    return route.fulfill({ json: {} });
  });
  await authenticate(page);

  const geist = /^"?Geist"?,/;
  const checkHeader = async (path: string, tab = page) => {
    await tab.goto(path, { waitUntil: "domcontentloaded" });
    const band = tab.locator(".cf-band");
    await expect(band).toHaveCSS("background-image", /^radial-gradient\((?!.*gradient\()/);
    await expect(band).toHaveCSS("background-color", "rgb(255, 255, 255)");
    await expect(band.getByRole("heading", { level: 1 })).toHaveCSS("font-family", geist);
    await expect(tab.locator("body")).toHaveCSS("font-family", geist);
    await expect.poll(() => tab.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  };

  await page.setViewportSize({ width: 1440, height: 900 });
  await checkHeader("/");
  await expect(page.locator(".cf-band .cf-eyebrow")).toHaveCSS("font-family", geist);
  await expect(page.locator(".highcharts-axis-labels text").first()).toHaveCSS("font-family", geist);
  if (browserName === "chromium") {
    await page.screenshot({ path: testInfo.outputPath("manager-desktop.png") });
    for (const path of ["/award-tracking", "/agent-bid-data", "/negotiations", "/bid-history", "/settings"]) {
      await checkHeader(path);
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await checkHeader("/team");
  await expect(page.getByLabel("Active-bid limit", { exact: true })).toHaveValue("15");
  await checkHeader("/opportunities");
  const search = page.getByRole("button", { name: "Search", exact: true });
  await expect(search).toBeVisible();
  await search.focus();
  await expect(search).toBeFocused();
  if (browserName === "chromium") {
    await checkHeader("/sam-gov/NOTICE-VISUAL");
    await checkHeader("/bids/96");
    await page.screenshot({ path: testInfo.outputPath("bid-mobile.png") });
    const agentPage = await page.context().newPage();
    await agentPage.setViewportSize({ width: 1440, height: 900 });
    await authenticate(agentPage, { ...manager, full_name: "QA Agent", id: 2, role: "agent" });
    await checkHeader("/", agentPage);
    await expect(agentPage.getByRole("heading", { level: 1 })).toContainText("QA");
    await checkHeader("/my-bids", agentPage);
    await checkHeader("/sam-gov/NOTICE-VISUAL/bid-summary", agentPage);
    await checkHeader("/sam-gov/NOTICE-VISUAL/quotenegotiation", agentPage);
    await agentPage.close();
  }
});

test("an assigned agent can find attachments and start the original solicitation analysis", async ({ page }) => {
  test.setTimeout(75_000);
  const owner = { ...manager, id: 2, role: "agent" };
  await authenticate(page, owner);
  const noticeId = "NOTICE-ANALYSIS-TEST";
  const url = "https://sam.gov/example/statement-of-work.pdf";
  await page.route(`**/api/sam-gov/opportunity/${noticeId}`, (route) => route.fulfill({ json: {
    id: noticeId, solicitationNumber: "QA-SOL-1", title: "QA solicitation", type: "Solicitation",
    description: "Test procurement", resourceLinks: [url, { name: "Statement of work", link: url }],
  } }));
  await page.route("**/api/backend/opportunities/availability", (route) => route.fulfill({ json: {
    opportunities: [{ available: false, availability_state: "claimed", assignee: owner, bid_id: 96 }],
  } }));
  await page.route("**/api/backend/analyze-solicitations/start", (route) =>
    route.fulfill({ status: 503, json: { error: "Test stops before any provider call" } }));

  await page.goto(`/sam-gov/${noticeId}`);
  const attachments = page.getByRole("region", { name: "Attachments" });
  await expect(attachments.getByRole("link")).toHaveCount(1);
  await expect(attachments.getByRole("link", { name: /Statement of work/ })).toHaveAttribute("href", url);
  await expect(page.getByRole("link", { name: "Open bid workspace" })).toHaveAttribute("href", "/bids/96");
  const analysisRequest = page.waitForRequest((request) => request.url().endsWith("/api/backend/analyze-solicitations/start"));
  await page.getByRole("link", { name: "Start bidding process" }).click();
  expect((await analysisRequest).postDataJSON()).toMatchObject({ urls: [url], opportunity_id: noticeId });
  await expect(page).toHaveURL(new RegExp(`/sam-gov/${noticeId}/bid-summary$`));
});

test("a description-only solicitation remains readable and refreshes on revisit", async ({ page }) => {
  const noticeId = "NOTICE-DESCRIPTION-ONLY";
  await authenticate(page, { ...manager, id: 2, role: "agent" });
  let description = "Initial procurement description";
  await page.route(`**/api/sam-gov/opportunity/${noticeId}`, (route) => route.fulfill({ json: {
    id: noticeId, title: "QA description-only solicitation", description, resourceLinks: [],
  } }));

  await page.goto(`/sam-gov/${noticeId}/bid-summary`);
  await expect(page.getByText(description, { exact: true })).toBeVisible();
  description = "Updated procurement description";
  await page.reload();
  await expect(page.getByText(description, { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Quote Negotiation" })).toHaveAttribute(
    "href", `/sam-gov/${noticeId}/quotenegotiation`,
  );
});

test("an RFQ draft survives reconnect and Gmail replies appear without manual polling", async ({ page }) => {
  test.setTimeout(75_000);
  const noticeId = "PIPELINE-96";
  const draft = "Please quote five calibration kits.";
  const reply = "We can supply them for USD 39,000.";
  let connected = false;
  let sent = false;
  let synced = false;
  await authenticate(page, { ...manager, id: 2, role: "agent" });
  await page.route("**/api/sam-gov/sessions?**", (route) => route.fulfill({ json: {
    sessions: [{ id: 42, opportunity_id: noticeId, opportunity_title: "Calibration kits", target_price: 38000 }],
  } }));
  await page.route("**/api/sam-gov/negotiate/42?**", (route) => route.fulfill({ json: {
    id: 42, opportunity_id: noticeId, status: "active", suppliers: [{
      id: 12, company_name: "QA Vendor", email: "quotes@example.test", status: synced ? "negotiating" : "pending",
      email_sent: sent, email_channel: sent ? "gmail" : null, bid_id: 96, initial_rfq_draft: sent ? null : draft,
      negotiation_round: synced ? 1 : 0,
      messages: sent ? [{ sender: "buyer", content: draft }, ...(synced ? [{ sender: "supplier", content: reply }] : [])] : [],
    }],
  } }));
  await page.route("**/api/sam-gov/negotiate/42/send-initial/12", (route) => {
    expect(route.request().postDataJSON().content).toBe(draft);
    sent = connected;
    return route.fulfill({ json: connected ? { email_sent: true } : {
      email_sent: false, email_error: "Connect Gmail in Settings before sending.",
    } });
  });
  await page.route("**/api/backend/gmail/sync", (route) => {
    expect(route.request().postDataJSON()).toEqual({ automatic: true });
    synced = true;
    return route.fulfill({ json: { summary: { stored: 1 } } });
  });

  await page.goto(`/sam-gov/${noticeId}/quotenegotiation`);
  const send = page.getByRole("button", { name: "Send & Start Negotiations" });
  await send.click();
  await expect(page.getByRole("link", { name: "Open Gmail settings" })).toHaveAttribute("href", "/settings");
  await page.reload();
  await expect(page.getByPlaceholder("Edit your message here...")).toHaveValue(draft);
  connected = true;
  await send.click();
  await expect(page.getByText(reply, { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open bid email conversation" })).toHaveAttribute("href", "/bids/96#bid-emails");
});

function monitorRuntime(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  return errors;
}

test("@critical catalog distinguishes active claims from submitted work", async ({ page }) => {
  test.setTimeout(60_000);
  const runtimeErrors = monitorRuntime(page);
  await authenticate(page);
  await page.route("**/api/sam-gov", (route) => route.fulfill({ json: catalog }));
  await page.route("**/api/backend/opportunities/availability", (route) => route.fulfill({ json: availability }));

  await page.goto("/sam-gov");
  await expect(page).toHaveURL(/\/opportunities\?view=all$/, { timeout: 30_000 });
  await expect(page.getByText("Taken by Agent One")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Submitted by Agent Two")).toBeVisible();
  await expect(page.getByText(/Taken by Agent Two/)).toHaveCount(0);

  const accessibility = await new AxeBuilder({ page }).analyze();
  expect(accessibility.violations.filter((violation) => ["critical", "serious"].includes(violation.impact || ""))).toEqual([]);
  expect(runtimeErrors).toEqual([]);
});

test("legacy catalog opens the revamp with the full AI suggestions workflow", async ({ page }) => {
  await authenticate(page);
  await page.route("**/api/sam-gov", (route) => route.fulfill({ json: catalog }));
  await page.route("**/api/backend/opportunities/availability", (route) => route.fulfill({ json: availability }));
  const notice = catalog[0];
  let requests = 0;
  await page.route("**/api/sam-gov/ai-suggestions", (route) => {
    requests += 1;
    if (requests === 1) return route.fulfill({ status: 503, json: { error: "Provider unavailable" } });
    if (requests === 2) return route.fulfill({ status: 202, json: { job_id: "qa-job", status: "queued" } });
    return route.fulfill({ json: { suggestions: [], total_analyzed: 2, threshold: 60 } });
  });
  await page.route(/\/api\/sam-gov\/ai-suggestions\?job=/, (route) => {
    return route.fulfill({
      json: {
        status: "completed",
        suggestions: [{ ...notice, fitScore: 94, fitReason: "Matches the requested equipment." }],
        total_analyzed: 2,
        threshold: 60,
      },
    });
  });

  await page.goto("/sam-gov");
  await expect(page).toHaveURL(/\/opportunities\?view=all$/);
  await expect(page.getByRole("button", { name: "All SAM.gov" })).toHaveAttribute("aria-current", "page");
  await page.getByRole("button", { name: /^AI suggestions/ }).click();
  const results = page.getByRole("region", { name: "Results" });
  await expect(results.getByRole("alert")).toHaveText("Provider unavailable");
  await results.getByRole("button", { name: "Retry AI suggestions" }).click();
  await expect(results.getByText("94% AI fit")).toBeVisible();
  await expect(results.getByText("1 match from 2 sent for screening.")).toBeVisible();
  await results.getByText("Why this matches", { exact: true }).click();
  await expect(results.getByText("Matches the requested equipment.")).toBeVisible();
  await expect(results.getByRole("link", { name: notice.title })).toHaveAttribute("href", `/sam-gov/${notice.id}`);
  await results.getByRole("button", { name: "Refresh suggestions" }).click();
  await expect(results.getByText("No recommendations met the 60% fit threshold.")).toBeVisible();
  expect(requests).toBe(3);
});

test("manager sees ownership reason and successful action clears controls", async ({ page }) => {
  await authenticate(page);
  const opportunity = {
    id: 7,
    source: "SAM.GOV",
    external_notice_id: "NOTICE-ACTIVE",
    solicitation_number: "SOL-ACTIVE",
    title: "Claimed equipment opportunity",
    expected_bid_value: 50000,
    state: "assigned",
    assignee: { id: 2, full_name: "Agent One" },
    assignment_history: [{
      id: 71,
      agent: { id: 2, full_name: "Agent One" },
      actor: { id: 1, full_name: "QA Manager" },
      action: "assigned",
      reason: "Relevant medical sourcing experience",
      limit_override: false,
      started_at: "2026-10-02T12:00:00Z",
    }],
  };
  await page.route("**/api/backend/opportunities/company", (route) => route.fulfill({ json: { opportunities: [opportunity] } }));
  await page.route("**/api/backend/opportunities/duplicates", (route) => route.fulfill({ json: { incidents: [] } }));
  await page.route("**/api/backend/auth/team", (route) => route.fulfill({ json: { members: [
    { id: 2, full_name: "Agent One", role: "agent", is_active: true },
    { id: 3, full_name: "Agent Two", role: "agent", is_active: true },
  ] } }));
  await page.route("**/api/backend/opportunities/7/reassign", (route) => route.fulfill({ json: { opportunity } }));

  await page.goto("/work-management");
  await page.getByText("Assignment history (1)").click();
  await expect(page.getByText(/Relevant medical sourcing experience/)).toBeVisible();
  await page.getByLabel("Agent").selectOption("3");
  await page.getByLabel("Reason for next action").fill("Coverage handoff");
  await page.getByRole("button", { name: "Reassign" }).click();
  await expect(page.getByLabel("Agent")).toHaveValue("");
  await expect(page.getByLabel("Reason for next action")).toHaveValue("");
});

test("catalog layout does not overflow common viewport widths", async ({ page }) => {
  await authenticate(page);
  await page.route("**/api/sam-gov", (route) => route.fulfill({ json: catalog }));
  await page.route("**/api/backend/opportunities/availability", (route) => route.fulfill({ json: availability }));
  for (const width of [360, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/sam-gov");
    await expect(page.getByText("Submitted by Agent Two")).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    expect(overflow, `unexpected document overflow at ${width}px`).toBe(false);
  }
});
