import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import DashboardPage from "@/app/page";
import MyBidsPage from "@/app/my-bids/page";
import TeamPage from "@/app/team/page";
import WorkManagementPage from "@/app/work-management/page";
import Sidebar from "@/components/Sidebar";
import { getStoredUser, type AuthUser } from "@/lib/auth";
import OpportunitiesPage from "@/app/opportunities/page";
import NicheDirectoryPage from "@/app/niche-directory/page";
import BidDetailPage from "@/app/bids/[id]/page";
import { BID_STATUSES } from "@/lib/pipeline";
import { easternReportingRange, formatUtcDateRange } from "@/lib/eastern-date";

const replace = jest.fn();
const router = { replace, push: jest.fn(), back: jest.fn() };

jest.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ id: "9" }),
}));

jest.mock("next/dynamic", () => () => {
  function DynamicComponent() {
    return <div data-testid="dynamic-dashboard-widget" />;
  }
  return DynamicComponent;
});

jest.mock("@/lib/auth", () => {
  const actual = jest.requireActual("@/lib/auth");
  return {
    ...actual,
    clearStoredUser: jest.fn(),
    getStoredUser: jest.fn(),
  };
});

jest.mock("@/components/pipeline/PipelineTable", () => ({
  PipelineTable: ({ items }: { items: Array<{ id: number }> }) => (
    <div data-testid="pipeline-table">{items.length} pipeline rows</div>
  ),
}));

const mockedGetStoredUser = jest.mocked(getStoredUser);

const admin: AuthUser = {
  id: 1,
  email: "manager@example.com",
  full_name: "Manager",
  role: "admin",
  company_id: 10,
  is_active: true,
};

const agent: AuthUser = {
  id: 2,
  email: "agent@example.com",
  full_name: "Agent One",
  role: "agent",
  company_id: 10,
  is_active: true,
};

function response(data: unknown, status = 200): Promise<Response> {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
  } as Response);
}

function urlOf(input: RequestInfo | URL) {
  return typeof input === "string" ? input : input.toString();
}

beforeEach(() => {
  replace.mockReset();
  mockedGetStoredUser.mockReset();
  jest.restoreAllMocks();
});

describe("KAN-18 and KAN-19 role-specific navigation", () => {
  test("KAN-18 exposes company management navigation only to managers", async () => {
    mockedGetStoredUser.mockReturnValue(admin);
    render(<Sidebar />);

    expect(await screen.findByRole("link", { name: "Work management" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Dashboard" })).toHaveAttribute("href", "/");
    expect(screen.getByRole("link", { name: "Sam.Gov" })).toHaveAttribute("href", "/sam-gov");
    expect(screen.getByRole("link", { name: "Contract Awards" })).toHaveAttribute("href", "/contract-awards");
    expect(screen.getByRole("link", { name: "Negotiations" })).toHaveAttribute("href", "/negotiations");
    expect(screen.getByRole("link", { name: "Pipeline" })).toHaveAttribute("href", "/pipeline");
    expect(screen.getByRole("link", { name: "Agent Bid Data" })).toHaveAttribute("href", "/agent-bid-data");
    expect(screen.getByRole("link", { name: "Niche directory" })).toHaveAttribute("href", "/niche-directory");
    expect(screen.getByRole("link", { name: "Weekly submissions" })).toHaveAttribute("href", "/weekly-submissions");
    expect(screen.getByRole("link", { name: "$100k+" })).toHaveAttribute("href", "/hundred-k");
    expect(screen.getByRole("link", { name: "Approvals" })).toHaveAttribute("href", "/approvals");
    expect(screen.getByRole("link", { name: "Stats" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Team" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "My bids" })).not.toBeInTheDocument();
  });

  test("KAN-19 exposes personal bid navigation without manager controls", async () => {
    mockedGetStoredUser.mockReturnValue(agent);
    render(<Sidebar />);

    expect(await screen.findByRole("link", { name: "My bids" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Niche directory" })).toHaveAttribute("href", "/niche-directory");
    expect(screen.queryByRole("link", { name: "Work management" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Team" })).not.toBeInTheDocument();
  });
});

describe("KAN-18, KAN-19, and KAN-22 dashboard views", () => {
  test("manager dashboard renders company duplicate flags and pickup rules", async () => {
    mockedGetStoredUser.mockReturnValue(admin);
    global.fetch = jest.fn((input: RequestInfo | URL) => {
      const url = urlOf(input);
      if (url.includes("dashboard-stats")) return response({ stats: {} });
      if (url.includes("stats/leaderboard")) return response({ leaderboard: [] });
      if (url.includes("/api/backend/stats?")) return response({});
      if (url.includes("opportunities/duplicates")) {
        return response({
          incidents: [{
            id: 7,
            solicitation_number: "SOL-100",
            attempted_by: { full_name: "Agent Two" },
            existing_agent: { full_name: "Agent One" },
            detected_at: "2026-09-26T12:00:00Z",
          }],
        });
      }
      if (url.includes("opportunities/stale")) {
        return response({
          bids: [{
            claim_id: 4,
            solicitation_number: "SOL-STALE",
            title: "Idle bid",
            assignee: { full_name: "Agent One" },
            last_status_at: "2026-09-20T12:00:00Z",
          }],
        });
      }
      if (url.includes("auth/team")) {
        return response({
          members: [{
            id: 2,
            full_name: "Agent One",
            role: "agent",
            is_active: true,
            active_bid_limit: 3,
            dollar_ceiling: 250000,
          }],
        });
      }
      if (url.includes("pipeline/activity")) return response({ items: [] });
      if (url.includes("dashboard-pulse")) {
        return response({
          periods: [
            { key: "today", label: "Today", date_from: "2026-10-13", date_to: "2026-10-13", picked_up: 2, submitted: 1 },
            { key: "week", label: "This week", date_from: "2026-10-12", date_to: "2026-10-13", picked_up: 4, submitted: 3 },
            { key: "month", label: "This month", date_from: "2026-10-01", date_to: "2026-10-13", picked_up: 9, submitted: 6 },
          ],
        });
      }
      throw new Error(`Unexpected request: ${url}`);
    }) as jest.Mock;

    render(<DashboardPage />);

    expect(await screen.findByRole("heading", { name: "Bid performance" })).toBeInTheDocument();
    expect(await screen.findByText("SOL-100")).toBeInTheDocument();
    expect(screen.getAllByText("Today").length).toBeGreaterThan(0);
    expect(screen.getAllByText("This week").length).toBeGreaterThan(0);
    expect(screen.getAllByText("This month").length).toBeGreaterThan(0);
    expect(screen.getByRole("heading", { name: "Agent leaderboard" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Bids vs. goal" })).toBeInTheDocument();
    expect(screen.getByText("No submitted agent bids for this period.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /SOL-100/ })).toHaveAttribute("href", "/work-management#duplicate-7");
    expect(screen.getByRole("link", { name: /SOL-STALE/ })).toHaveAttribute("href", "/work-management#stale-4");
    const reviewLinks = screen.getAllByRole("link", { name: "Review all" });
    expect(reviewLinks.map((link) => link.getAttribute("href"))).toEqual([
        "/work-management#duplicates",
        "/work-management#stale-bids",
      ]);
    expect(screen.getByRole("heading", { name: "Pipeline by stage" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Latest submissions" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Financial summary" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Company pulse" })).toBeInTheDocument();
    expect(await screen.findByText("SOL-STALE")).toBeInTheDocument();
  });

  test("agent dashboard stays personal and does not request or render admin rules", async () => {
    mockedGetStoredUser.mockReturnValue(agent);
    const fetchMock = jest.fn((input: RequestInfo | URL) => {
      const url = urlOf(input);
      if (url.includes("dashboard-stats")) return response({ stats: {} });
      if (url.includes("stats/my-goal")) return response({ achieved: 1, monthly: 5, left: 4 });
      if (url.includes("opportunities/mine")) return response({ opportunities: [] });
      if (url.includes("pipeline/my-bids")) return response({ items: [] });
      if (url.includes("award-tracking")) return response({ items: [], summary: null });
      if (url.includes("stats/leaderboard")) return response({ by_amount: [], by_count: [] });
      if (url.includes("/api/sam-gov")) return response([]);
      throw new Error(`Admin endpoint requested by agent dashboard: ${url}`);
    });
    global.fetch = fetchMock as jest.Mock;

    render(<DashboardPage />);

    expect(await screen.findByRole("heading", { name: /Good (morning|afternoon|evening),/ })).toBeInTheDocument();
    expect(screen.queryByText("Duplicate flags")).not.toBeInTheDocument();
    expect(screen.queryByText("Pickup rules")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Agent leaderboard" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Team leaderboard" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Suggested for you" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Find opportunities" })).toBeInTheDocument();
    const urls = fetchMock.mock.calls.map((call) => urlOf(call[0] as RequestInfo | URL));
    expect(urls.some((url) => /duplicates|auth\/team|dashboard-pulse|stats\/leaderboard/.test(url))).toBe(false);
  });
});

describe("KAN-19 active personal work", () => {
  test("renders an imported active bid without waiting for claims or award tracking", async () => {
    mockedGetStoredUser.mockReturnValue(agent);
    let finishClaims!: (value: Response) => void;
    let finishAwards!: (value: Response) => void;
    const claims = new Promise<Response>((resolve) => { finishClaims = resolve; });
    const awards = new Promise<Response>((resolve) => { finishAwards = resolve; });
    global.fetch = jest.fn((input: RequestInfo | URL) => {
      const url = urlOf(input);
      if (url.includes("pipeline/my-bids")) return response({ items: [{ id: 10282, bid_id: "SOL-10282", title: "Imported active bid", internal_status: "Finding Supplier", session_id: null, tracked_opportunity_id: 10266 }] });
      if (url.includes("stats/my-goal")) return response({ achieved: 0, monthly: 5, left: 5 });
      if (url.includes("opportunities/mine")) return claims;
      if (url.includes("award-tracking")) return awards;
      throw new Error(`Unexpected request: ${url}`);
    }) as jest.Mock;
    render(<MyBidsPage />);
    try {
      expect(await screen.findByRole("link", { name: /Imported active bid.*Continue bid/ })).toHaveAttribute("href", "/bids/10282");
    } finally {
      await act(async () => {
        finishClaims(await response({ opportunities: [] }));
        finishAwards(await response({ items: [] }));
      });
    }
  });

  test("My Bids displays picked-up work before a pipeline negotiation exists", async () => {
    mockedGetStoredUser.mockReturnValue(agent);
    global.fetch = jest.fn((input: RequestInfo | URL) => {
      const url = urlOf(input);
      if (url.includes("pipeline/my-bids")) return response({ items: [] });
      if (url.includes("stats/my-goal")) return response({ achieved: 1, monthly: 5, left: 4 });
      if (url.includes("award-tracking")) return response({ items: [], summary: null });
      if (url.includes("opportunities/mine")) {
        return response({
          opportunities: [{
            id: 8,
            external_notice_id: "NOTICE-8",
            solicitation_number: "SOL-8",
            title: "Picked-up opportunity",
            expected_bid_value: 90000,
            response_deadline: "2026-10-01T00:00:00Z",
            state: "assigned",
          }],
        });
      }
      throw new Error(`Unexpected request: ${url}`);
    }) as jest.Mock;

    render(<MyBidsPage />);

    expect(await screen.findByText("Picked-up opportunity")).toBeInTheDocument();
    expect(screen.getByText("$90,000")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Picked-up opportunity/ })).toHaveAttribute(
      "href",
      "/sam-gov/NOTICE-8"
    );
    expect(screen.getByRole("heading", { name: "All my bids" })).toBeInTheDocument();
    expect(screen.getByText("No bids assigned to you yet.")).toBeInTheDocument();
  });
});

describe("KAN-20 through KAN-23 roster controls", () => {
  test("manager invitation submits both employee limits and identity fields", async () => {
    mockedGetStoredUser.mockReturnValue(admin);
    const team = {
      slots_remaining: 3,
      max_team_members: 5,
      default_active_bid_limit: 17,
      company_monthly_goal: 50,
      members: [],
      pending_invites: [],
    };
    const fetchMock = jest.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = urlOf(input);
      if (url.includes("auth/team") && init?.method === "POST") return response({ created: [{}], errors: [] });
      if (url.includes("auth/team")) return response(team);
      throw new Error(`Unexpected request: ${url}`);
    });
    global.fetch = fetchMock as jest.Mock;
    const user = userEvent.setup();

    render(<TeamPage />);
    await screen.findByRole("heading", { name: "Team & access" });
    expect(screen.getByLabelText("Active-bid limit")).toHaveValue(17);
    await user.type(screen.getByLabelText("Full name"), "New Agent");
    await user.type(screen.getByLabelText("Email"), "new@example.com");
    await user.clear(screen.getByLabelText("Active-bid limit"));
    await user.type(screen.getByLabelText("Active-bid limit"), "4");
    await user.clear(screen.getByLabelText("Dollar ceiling"));
    await user.type(screen.getByLabelText("Dollar ceiling"), "275000");
    await user.click(screen.getByRole("button", { name: "Send invite" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST");
    expect(post).toBeDefined();
    expect(JSON.parse(String(post?.[1]?.body))).toMatchObject({
      full_name: "New Agent",
      emails: ["new@example.com"],
      active_bid_limit: 4,
      dollar_ceiling: 275000,
    });
    expect(await screen.findByLabelText("Active-bid limit")).toHaveValue(17);
  });

  test("manager edits limits on the employee record and deactivates through audited PATCH calls", async () => {
    mockedGetStoredUser.mockReturnValue(admin);
    const member = {
      id: 2,
      email: "agent@example.com",
      full_name: "Agent One",
      job_title: "Capture Specialist",
      role: "agent",
      is_active: true,
      employment_start_date: "2026-09-01",
      monthly_goal: 5,
      active_bid_limit: 3,
      dollar_ceiling: 250000,
    };
    const team = {
      slots_remaining: 2,
      max_team_members: 5,
      company_monthly_goal: 50,
      members: [member],
      pending_invites: [],
    };
    const patchBodies: Array<Record<string, unknown>> = [];
    const fetchMock = jest.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = urlOf(input);
      if (url.includes("auth/team/members/2") && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body));
        patchBodies.push(body);
        return response({ member: { ...member, ...body }, released_opportunities: body.is_active ? 0 : 2 });
      }
      if (url.includes("auth/team")) return response(team);
      throw new Error(`Unexpected request: ${url}`);
    });
    global.fetch = fetchMock as jest.Mock;
    const user = userEvent.setup();

    render(<TeamPage />);
    await screen.findByRole("heading", { name: "Team & access" });

    await user.clear(screen.getByLabelText("Active-bid limit for Agent One"));
    await user.type(screen.getByLabelText("Active-bid limit for Agent One"), "4");
    await user.clear(screen.getByLabelText("Dollar ceiling for Agent One"));
    await user.type(screen.getByLabelText("Dollar ceiling for Agent One"), "300000");
    await user.click(screen.getByRole("button", { name: "Save Agent One" }));
    await waitFor(() => expect(patchBodies).toHaveLength(1));
    expect(patchBodies[0]).toMatchObject({
      active_bid_limit: 4,
      dollar_ceiling: 300000,
      is_active: true,
    });

    await user.click(screen.getByRole("button", { name: "Deactivate Agent One" }));
    await waitFor(() => expect(patchBodies).toHaveLength(2));
    expect(patchBodies[1]).toMatchObject({ is_active: false });
    expect(await screen.findByText("Member updated; 2 active bid(s) returned to the pool.")).toBeInTheDocument();
  });
});

describe("KAN-40 manager duplicate resolution", () => {
  test("requires a resolution note and posts it to the exact incident", async () => {
    mockedGetStoredUser.mockReturnValue(admin);
    let resolved = false;
    const fetchMock = jest.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = urlOf(input);
      if (url.includes("duplicates/44/resolve") && init?.method === "PATCH") {
        resolved = true;
        return response({ id: 44, status: "resolved" });
      }
      if (url.includes("opportunities/duplicates")) {
        return response({
          incidents: resolved ? [] : [{
            id: 44,
            solicitation_number: "SOL-44",
            attempted_by: { id: 3, full_name: "Agent Two" },
            existing_agent: { id: 2, full_name: "Agent One" },
            status: "open",
            detected_at: "2026-09-26T12:00:00Z",
            created_at: "2026-09-26T12:00:00Z",
          }],
        });
      }
      if (url.includes("opportunities/stale")) {
        return response({
          bids: [{
            claim_id: 9,
            solicitation_number: "SOL-STALE",
            title: "Idle bid",
            assignee: { id: 2, full_name: "Agent One" },
            last_status_at: "2026-09-20T12:00:00Z",
          }],
        });
      }
      if (url.includes("opportunities/company")) return response({ opportunities: [] });
      if (url.includes("auth/team")) return response({ members: [] });
      throw new Error(`Unexpected request: ${url}`);
    });
    global.fetch = fetchMock as jest.Mock;
    const user = userEvent.setup();

    render(<WorkManagementPage />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
    await waitFor(() => expect(document.body.innerHTML).toContain("SOL-44"));
    expect(screen.getByText("SOL-STALE")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Resolve" }));
    expect(await screen.findByText("Enter a resolution note.")).toBeInTheDocument();

    await user.type(screen.getByPlaceholderText("Resolution note"), "Original owner retains work");
    await user.click(screen.getByRole("button", { name: "Resolve" }));

    await waitFor(() => expect(screen.getByText("No unresolved duplicate flags.")).toBeInTheDocument());
    const patchCall = fetchMock.mock.calls.find(([, init]) => init?.method === "PATCH");
    expect(urlOf(patchCall?.[0] as RequestInfo)).toContain("duplicates/44/resolve");
    expect(JSON.parse(String(patchCall?.[1]?.body))).toEqual({
      resolution_note: "Original owner retains work",
    });
  });
});

describe("KAN-26 unclaimed SAM.gov pool", () => {
  test("shows fresh notices without allowing unverified pickup if availability fails", async () => {
    mockedGetStoredUser.mockReturnValue(agent);
    global.fetch = jest.fn((input: RequestInfo | URL) => {
      const url = urlOf(input);
      if (url === "/api/sam-gov") return response([{ id: "FRESH-1", title: "Fresh SAM notice", solicitationNumber: "FRESH-1", postedDate: "2026-12-17", closingDate: "2099-01-01" }]);
      if (url.includes("opportunities/availability")) return response({ error: "Timed out" }, 504);
      throw new Error(`Unexpected request: ${url}`);
    }) as jest.Mock;
    render(<OpportunitiesPage />);
    expect(await screen.findByText("Fresh SAM notice")).toBeInTheDocument();
    expect(screen.getByText(/some availability checks failed/)).toBeInTheDocument();
    expect(screen.getByText("Availability unknown")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Pick up" })).not.toBeInTheDocument();
  });

  test("renders only opportunities confirmed available by the batched ownership overlay", async () => {
    mockedGetStoredUser.mockReturnValue(agent);
    const availabilityBody: { include_niche?: boolean; opportunities: Array<{ external_notice_id: string; ncode?: string }> } = { opportunities: [] };
    global.fetch = jest.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = urlOf(input);
      if (url === "/api/sam-gov") return response([
        { id: "OPEN-1", title: "Available SAM bid", closingDate: new Date(Date.now() + 86400000).toISOString(), solicitationNumber: "SOL-OPEN", ncode: "541519", naicsDescription: "Other Computer Related Services" },
        { id: "TAKEN-1", title: "Claimed SAM bid", closingDate: new Date(Date.now() + 86400000).toISOString(), solicitationNumber: "SOL-TAKEN", ncode: "339112" },
        { id: "EXPIRED-1", title: "Expired SAM bid", closingDate: "2000-01-01", solicitationNumber: "SOL-EXPIRED", ncode: "541512" },
      ]);
      if (url.includes("opportunities/availability")) {
        Object.assign(availabilityBody, JSON.parse(String(init?.body)));
        return response({ opportunities: [
          { external_notice_id: "OPEN-1", available: true },
          { external_notice_id: "TAKEN-1", available: false },
          { external_notice_id: "EXPIRED-1", available: true },
        ] });
      }
      throw new Error(`Unexpected request: ${url}`);
    }) as jest.Mock;

    render(<OpportunitiesPage />);
    expect(await screen.findByText("Available SAM bid")).toBeInTheDocument();
    expect(screen.getByText(/541519 .* Other Computer Related Services/)).toBeInTheDocument();
    expect(screen.queryByText("Claimed SAM bid")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Pick up" })).toHaveAttribute("href", "/sam-gov/OPEN-1");
    expect(screen.queryByText("Expired SAM bid")).not.toBeInTheDocument();
    expect(availabilityBody.include_niche).toBe(false);
    expect(availabilityBody.opportunities.map((item) => item.external_notice_id)).toEqual(["OPEN-1", "TAKEN-1", "EXPIRED-1"]);
    expect(availabilityBody.opportunities.every((item) => item.ncode === undefined)).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "All SAM.gov" }));
    expect(await screen.findByText("Expired SAM bid")).toBeInTheDocument();
    expect(screen.getByText("Deadline passed")).toBeInTheDocument();
  });

  test("checks the full SAM.gov catalog in API-sized chunks", async () => {
    mockedGetStoredUser.mockReturnValue(agent);
    const catalog = Array.from({ length: 1001 }, (_, index) => ({
      id: `NOTICE-${index}`,
      title: `SAM bid ${index}`,
      closingDate: new Date(Date.now() + 86400000).toISOString(),
      solicitationNumber: `SOL-${index}`,
    }));
    const chunkSizes: number[] = [];
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = urlOf(input);
      if (url === "/api/sam-gov") return response(catalog);
      if (url.includes("opportunities/availability")) {
        const body = JSON.parse(String(init?.body));
        chunkSizes.push(body.opportunities.length);
        return response({ opportunities: body.opportunities.map((item: { external_notice_id: string }) => ({ ...item, available: item.external_notice_id === "NOTICE-1000" })) });
      }
      throw new Error(`Unexpected request: ${url}`);
    }) as jest.Mock;

    render(<OpportunitiesPage />);
    expect(await screen.findByText("SAM bid 1000")).toBeInTheDocument();
    expect(chunkSizes).toEqual([80, 921]);
  });
});

describe("KAN-83 niche directory", () => {
  const nichePerformance = {
    date_from: "2026-11-01",
    date_to: "2026-11-30",
    baseline_label: "Non-niche allocated bids in the same date range",
    niche: { submitted_bid_count: 3, won: 1, lost: 1, pending: 1, unknown: 0, terminal_outcome_count: 2, win_rate: 0.5 },
    baseline: { submitted_bid_count: 2, won: 1, lost: 0, pending: 0, unknown: 1, terminal_outcome_count: 1, win_rate: 1 },
    niches: [{ naics_code: "541519", naics_description: "Other Computer Related Services", submitted_bid_count: 3, won: 1, lost: 1, pending: 1, unknown: 0, terminal_outcome_count: 2, win_rate: 0.5 }],
  };

  test("renders NAICS ownership grouped by niche", async () => {
    mockedGetStoredUser.mockReturnValue(agent);
    global.fetch = jest.fn((input: RequestInfo | URL) => {
      const url = urlOf(input);
      if (url.includes("pipeline/niche-performance")) return response(nichePerformance);
      if (url.includes("opportunities/niches")) return response({ niches: [{
        naics_code: "541519",
        naics_description: "Other Computer Related Services",
        active_bid_count: 2,
        total_bid_count: 3,
        owners: [{ id: 2, full_name: "Agent One" }, { id: 3, full_name: "Agent Two" }],
        opportunities: [{
          id: 7,
          external_notice_id: "NOTICE-7",
          solicitation_number: "SOL-7",
          title: "IT support",
          state: "assigned",
          assignee: { id: 2, full_name: "Agent One" },
        }],
      }] });
      throw new Error(`Unexpected request: ${url}`);
    }) as jest.Mock;

    render(<NicheDirectoryPage />);
    expect(await screen.findByRole("heading", { name: "541519 · Other Computer Related Services" })).toBeInTheDocument();
    expect(screen.getAllByText("50%").length).toBeGreaterThan(0);
    expect(screen.getByText("Agent One, Agent Two")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /SOL-7/i })).toHaveAttribute("href", "/sam-gov/NOTICE-7");
  });

  test("KAN-85 lets admins approve pending niches", async () => {
    mockedGetStoredUser.mockReturnValue(admin);
    const user = userEvent.setup();
    const requests: Array<{ url: string; body?: unknown }> = [];
    global.fetch = jest.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = urlOf(input);
      requests.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.includes("opportunities/niches/approve")) return response({ approval: { status: "approved" } });
      if (url.includes("pipeline/niche-performance")) return response(nichePerformance);
      if (url.includes("opportunities/niches")) return response({ niches: [{
        naics_code: "541519",
        naics_description: "Other Computer Related Services",
        active_bid_count: 0,
        total_bid_count: 1,
        owners: [],
        qualified_owners: [],
        approval: { status: "pending" },
        opportunities: [],
      }] });
      throw new Error(`Unexpected request: ${url}`);
    }) as jest.Mock;

    render(<NicheDirectoryPage />);
    await user.click(await screen.findByRole("button", { name: "Approve niche" }));
    await waitFor(() => expect(requests.some((request) => request.url.includes("niches/approve"))).toBe(true));
    expect(requests.find((request) => request.url.includes("niches/approve"))?.body).toMatchObject({
      naics_code: "541519",
      naics_description: "Other Computer Related Services",
    });
  });
});

describe("KAN-48 Eastern reporting periods", () => {
  test("uses the Eastern calendar even while UTC is on the next day", () => {
    const instant = new Date("2026-03-01T04:30:00Z"); // February 28 at 11:30 PM Eastern.
    expect(easternReportingRange("today", instant)).toEqual({ from: "2026-02-28", to: "2026-02-28" });
    expect(easternReportingRange("month", instant)).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(easternReportingRange("week", instant)).toEqual({ from: "2026-02-23", to: "2026-02-28" });
  });
});

describe("KAN-50 weekly labels", () => {
  test("keeps Monday-Sunday labels on UTC calendar dates for viewers west of UTC", () => {
    const previousTimezone = process.env.TZ;
    process.env.TZ = "America/Los_Angeles";
    try {
      expect(formatUtcDateRange(
        new Date("2026-10-05T00:00:00.000Z"),
        new Date("2026-10-11T00:00:00.000Z"),
      )).toBe("10/5/2026 – 10/11/2026");
    } finally {
      if (previousTimezone === undefined) delete process.env.TZ;
      else process.env.TZ = previousTimezone;
    }
  });
});

describe("KAN-30 and KAN-31 shared statuses and submission", () => {
  test("keeps exact labels/colors and sends supplier cost separately from submitted price", async () => {
    expect(Object.keys(BID_STATUSES)).toEqual([
      "Finding Supplier", "Bid submitted", "Waiting Approval", "Bid No Approved",
      "Approved for Submission", "Bid got removed", "Couldnt get quote",
    ]);
    expect(BID_STATUSES["Finding Supplier"]).toEqual({ color: "#8B0000", classification: "active" });
    mockedGetStoredUser.mockReturnValue(agent);
    const patchBodies: Array<Record<string, unknown>> = [];
    const bid = {
      id: 9, bid_id: "SAM-9", title: "Status bid", solicitation_number: "SOL-9",
      internal_status: "Finding Supplier", current_owner_user_id: agent.id,
      expected_submitted_price: 60000, supplier_cost: null, submitted_price: null,
      gross_profit: null, markup_percent: null, negative_profit_warning: false,
      award_outcome: "unknown", awarded_to: null, awarded_amount: null,
      outcome_notes: null, status_history: [], ownership_history: [],
    };
    global.fetch = jest.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = urlOf(input);
      if (init?.method === "PATCH") {
        patchBodies.push(JSON.parse(String(init.body)));
        return response({ bid: { ...bid, internal_status: "Bid submitted" }, changed: true });
      }
      if (url.includes("pipeline/bids/9")) return response({ bid });
      // KAN-74 Emails card on the bid page.
      if (url.includes("emails/bids/9/threads")) {
        return response({ bid: { id: 9, solicitation_number: "SOL-9", title: "Status bid", contact_email: null, co_name: null },
          threads: [], outbox: [], account: { status: "not_connected", connected: false }, current_user_id: agent.id });
      }
      if (url.includes("emails/unlinked")) return response({ threads: [], bids: {} });
      throw new Error(`Unexpected request: ${url}`);
    }) as jest.Mock;
    const user = userEvent.setup();

    render(<BidDetailPage />);
    await screen.findByRole("heading", { name: "Status bid" });
    await user.selectOptions(screen.getByLabelText("New status"), "Bid submitted");
    await user.type(screen.getByLabelText("Supplier cost"), "40000");
    await user.type(screen.getByLabelText("Submitted price"), "55000");
    await user.click(screen.getByRole("button", { name: "Update status" }));
    await waitFor(() => expect(patchBodies).toHaveLength(1));
    expect(patchBodies[0]).toMatchObject({ status: "Bid submitted", supplier_cost: "40000", submitted_price: "55000" });
  });
});
