import express from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockIssueService = vi.hoisted(() => ({
  getById: vi.fn(),
  assertCheckoutOwner: vi.fn(),
  update: vi.fn(),
  addComment: vi.fn(),
  findMentionedAgents: vi.fn(),
  listComments: vi.fn(),
  listWakeableBlockedDependents: vi.fn(),
  getWakeableParentAfterChildCompletion: vi.fn(),
  getRelationSummaries: vi.fn(),
}));

const mockAccessService = vi.hoisted(() => ({
  canUser: vi.fn(),
  hasPermission: vi.fn(),
}));

const mockHeartbeatService = vi.hoisted(() => ({
  wakeup: vi.fn(async () => undefined),
  reportRunActivity: vi.fn(async () => undefined),
  getRun: vi.fn(async () => null),
  getActiveRunForAgent: vi.fn(async () => null),
  cancelRun: vi.fn(async () => null),
}));

const mockAgentService = vi.hoisted(() => ({
  getById: vi.fn(),
  resolveByReference: vi.fn(),
}));

const mockLogActivity = vi.hoisted(() => vi.fn(async () => undefined));
const mockTxInsertValues = vi.hoisted(() => vi.fn(async () => undefined));
const mockTxInsert = vi.hoisted(() => ({ values: mockTxInsertValues }));
const mockTx = vi.hoisted(() => ({
  insert: mockTxInsert,
}));
const mockDb = vi.hoisted(() => ({
  transaction: vi.fn(async (fn: (tx: typeof mockTx) => Promise<unknown>) => fn(mockTx)),
}));
const mockFeedbackService = vi.hoisted(() => ({
  listIssueVotesForUser: vi.fn(async () => []),
  saveIssueVote: vi.fn(async () => ({ vote: null, consentEnabledNow: false, sharingEnabledNow: false })),
}));
const mockInstanceSettingsService = vi.hoisted(() => ({
  get: vi.fn(async () => ({
    id: "instance-settings-1",
    general: {
      censorUsernameInLogs: false,
      feedbackDataSharingPreference: "prompt",
    },
  })),
  listCompanyIds: vi.fn(async () => ["company-1"]),
  getExperimental: vi.fn(async () => ({})),
}));
const mockRoutineService = vi.hoisted(() => ({
  syncRunStatusForIssue: vi.fn(async () => undefined),
}));

function registerModuleMocks() {
  vi.mock("@paperclipai/shared/telemetry", () => ({
    trackAgentTaskCompleted: vi.fn(),
    trackErrorHandlerCrash: vi.fn(),
  }));
  vi.mock("../telemetry.js", () => ({
    getTelemetryClient: vi.fn(() => ({ track: vi.fn() })),
  }));
  vi.mock("../services/index.js", () => ({
    accessService: () => mockAccessService,
    agentService: () => mockAgentService,
    documentService: () => ({}),
    executionWorkspaceService: () => ({}),
    feedbackService: () => mockFeedbackService,
    goalService: () => ({}),
    heartbeatService: () => mockHeartbeatService,
    instanceSettingsService: () => mockInstanceSettingsService,
    issueApprovalService: () => ({}),
    issueService: () => mockIssueService,
    logActivity: mockLogActivity,
    projectService: () => ({}),
    routineService: () => mockRoutineService,
    workProductService: () => ({}),
  }));
  vi.mock("../middleware/logger.js", () => ({
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  }));
  vi.mock("../middleware/validate.js", () => ({
    validate: () => (req: express.Request, _res: express.Response, next: express.NextFunction) => next(),
  }));
  vi.mock("@paperclipai/db", () => ({
    db: mockDb,
  }));
  vi.mock("../services/issue-assignment-wakeup.js", () => ({
    queueIssueAssignmentWakeup: vi.fn(async () => undefined),
  }));
  vi.mock("../routes/issues-checkout-wakeup.js", () => ({
    shouldWakeAssigneeOnCheckout: vi.fn(() => false),
  }));
  vi.mock("../routes/authz.js", () => ({
    assertCompanyAccess: vi.fn(),
    getActorInfo: vi.fn(() => ({
      actorType: "board",
      actorId: "user-1",
      agentId: null,
      runId: null,
    })),
  }));
  vi.mock("../services/issues-checkout-authz.js", () => ({
    assertAgentRunCheckoutOwnership: vi.fn(async () => true),
  }));
}

async function installActor(app: express.Express, actor?: Record<string, unknown>) {
  const [{ issueRoutes }, { errorHandler }] = await Promise.all([
    vi.importActual<typeof import("../routes/issues.js")>("../routes/issues.js"),
    vi.importActual<typeof import("../middleware/index.js")>("../middleware/index.js"),
  ]);
  app.use((req, _res, next) => {
    (req as any).actor = actor ?? {
      type: "board",
      userId: "local-board",
      companyIds: ["company-1"],
      source: "local_implicit",
      isInstanceAdmin: false,
    };
    next();
  });
  app.use("/api", issueRoutes(mockDb as any, {} as any));
  app.use(errorHandler);
  return app;
}

const baseIssue = {
  id: "11111111-1111-4111-8111-111111111111",
  companyId: "company-1",
  status: "in_progress",
  assigneeAgentId: "22222222-2222-4222-8222-222222222222",
  assigneeUserId: null,
  startedAt: new Date("2026-04-21T10:00:00Z"),
  identifier: "TEST-1",
  projectId: "project-1",
  projectWorkspaceId: null,
  executionWorkspaceId: null,
  executionPolicy: null,
  executionState: null,
  checkoutRunId: null,
  executionRunId: null,
  executionAgentNameKey: null,
  executionLockedAt: null,
  createdByUserId: "local-board",
  title: "Done gate test issue",
};

describe("Done gate — PATCH /issues/:id with status=done", () => {
  let app: express.Express;

  beforeEach(async () => {
    vi.resetModules();
    vi.doUnmock("../routes/issues.js");
    vi.doUnmock("../routes/authz.js");
    vi.doUnmock("../middleware/index.js");
    registerModuleMocks();
    vi.resetAllMocks();

    mockIssueService.getById.mockResolvedValue(baseIssue);
    mockIssueService.listComments.mockResolvedValue([]);
    mockIssueService.update.mockResolvedValue({ ...baseIssue, status: "done" });
    mockIssueService.getRelationSummaries.mockResolvedValue([]);
    mockIssueService.listWakeableBlockedDependents.mockResolvedValue([]);
    mockIssueService.getWakeableParentAfterChildCompletion.mockResolvedValue(null);
    mockIssueService.findMentionedAgents.mockResolvedValue([]);
    mockAccessService.canUser.mockResolvedValue(true);
    mockAccessService.hasPermission.mockResolvedValue(true);

    app = express();
    app.use(express.json());
    await installActor(app);
  });

  it("rejects status=done with no comments (422)", async () => {
    const { default: request } = await import("supertest");
    const res = await request(app)
      .patch("/api/issues/11111111-1111-4111-8111-111111111111")
      .send({ status: "done" });

    expect(res.status).toBe(422);
    expect(res.body.error).toContain("deliverable comment");
  });

  it("rejects status=done when latest comment is older than startedAt (stale comment)", async () => {
    mockIssueService.listComments.mockResolvedValue([
      { id: "comment-1", createdAt: new Date("2026-04-20T08:00:00Z") },
    ]);

    const { default: request } = await import("supertest");
    const res = await request(app)
      .patch("/api/issues/11111111-1111-4111-8111-111111111111")
      .send({ status: "done" });

    expect(res.status).toBe(422);
    expect(res.body.error).toContain("newer than the last status change");
  });

  it("allows status=done when a fresh comment exists after startedAt", async () => {
    mockIssueService.listComments.mockResolvedValue([
      { id: "comment-2", createdAt: new Date("2026-04-21T12:00:00Z") },
    ]);

    const { default: request } = await import("supertest");
    const res = await request(app)
      .patch("/api/issues/11111111-1111-4111-8111-111111111111")
      .send({ status: "done" });

    expect(res.status).not.toBe(422);
  });

  it("allows status=done when request includes commentBody", async () => {
    mockIssueService.addComment.mockResolvedValue({ id: "comment-3" });

    const { default: request } = await import("supertest");
    const res = await request(app)
      .patch("/api/issues/11111111-1111-4111-8111-111111111111")
      .send({ status: "done", comment: "Work completed successfully" });

    expect(res.status).not.toBe(422);
  });

  it("allows status=done with skip header for board users even without comments", async () => {
    const { default: request } = await import("supertest");
    const res = await request(app)
      .patch("/api/issues/11111111-1111-4111-8111-111111111111")
      .set("x-paperclip-skip-done-gate", "true")
      .send({ status: "done" });

    expect(res.status).not.toBe(422);
  });

  it("allows status=done when startedAt is null (no prior in_progress)", async () => {
    mockIssueService.getById.mockResolvedValue({ ...baseIssue, startedAt: null });
    mockIssueService.listComments.mockResolvedValue([
      { id: "comment-1", createdAt: new Date("2026-04-20T08:00:00Z") },
    ]);

    const { default: request } = await import("supertest");
    const res = await request(app)
      .patch("/api/issues/11111111-1111-4111-8111-111111111111")
      .send({ status: "done" });

    expect(res.status).not.toBe(422);
  });
});
