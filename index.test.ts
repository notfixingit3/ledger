import { afterEach, describe, expect, mock, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildReportFromEntries,
  collectSessionMessageUsage,
  formatCompactToast,
  formatMarkdownReport,
  formatReport,
  resolvePricingConfig,
  type UsageEntry,
} from "./core.js";
import serverPlugin from "./index.js";

mock.module("solid-js", () => ({
  createComponent: () => undefined,
  createContext: () => ({ Provider: () => undefined }),
  useContext: () => undefined,
}));
const { default: tuiPlugin } = await import("./tui.js");

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

describe("core usage collection and formatting", () => {
  test("collects OpenCode 2.x SessionMessageAssistant usage with cache and reasoning", () => {
    const entries = new Map<string, UsageEntry>();
    const warnings = new Set<string>();
    const pricing = resolvePricingConfig();

    collectSessionMessageUsage(
      "ses_root",
      [
        {
          id: "msg_u1",
          type: "user",
          time: { created: 1 },
          text: "hello",
        },
        {
          id: "msg_a1",
          type: "assistant",
          time: { created: 2 },
          agent: "build",
          model: { providerID: "anthropic", id: "claude-4-sonnet" },
          content: [],
          tokens: {
            input: 1000,
            output: 200,
            reasoning: 50,
            cache: { read: 500, write: 100 },
          },
          cost: 0.0123,
        },
      ],
      entries,
      warnings,
      pricing,
    );

    expect(entries.size).toBe(1);
    const entry = [...entries.values()][0]!;
    expect(entry.agent).toBe("build");
    expect(entry.provider).toBe("anthropic");
    expect(entry.model).toBe("claude-4-sonnet");
    expect(entry.promptTokens).toBe(1600);
    expect(entry.completionTokens).toBe(250);
    expect(entry.totalTokens).toBe(1850);
    expect(entry.estimatedCost).toBeCloseTo(0.0123, 6);
    expect(entry.calls).toBe(1);
    expect(warnings.size).toBe(0);
  });

  test("builds report, markdown, and compact toast", () => {
    const entries: UsageEntry[] = [
      {
        sessionID: "ses_root_123456",
        agent: "orchestrator",
        provider: "anthropic",
        model: "claude-4-opus",
        promptTokens: 10_000,
        completionTokens: 2_000,
        totalTokens: 12_000,
        estimatedCost: 0.3,
        calls: 2,
      },
      {
        sessionID: "ses_child_789012",
        agent: "explorer",
        provider: "openai",
        model: "gpt-4.5",
        promptTokens: 4_000,
        completionTokens: 1_000,
        totalTokens: 5_000,
        estimatedCost: 0.02,
        calls: 1,
      },
    ];

    const report = buildReportFromEntries("ses_root_123456", "detail", entries, ["ses_root_123456", "ses_child_789012"], []);
    expect(report.totals.agents).toBe(2);
    expect(report.totals.calls).toBe(3);
    expect(report.totals.totalTokens).toBe(17_000);
    expect(report.agents[0]?.agent).toBe("orchestrator");

    const text = formatReport(report);
    expect(text).toContain("Usage by Agent:");
    expect(text).toContain("orchestrator: 12,000 (12k) tokens");

    const md = formatMarkdownReport(report);
    expect(md).toContain("# Agent Ledger");
    expect(md).toContain("## Detail");

    const toast = formatCompactToast(report);
    expect(toast).toBe("Ledger: 2 agents • 17k tokens • $0.320 • orchestrator 70.6%");
  });
});

describe("OpenCode 2.x server plugin", () => {
  test("registers tools and commands and exports report from root session tree", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "ledger-test-"));
    tempDirs.push(tempDir);

    const addedTools: Array<{ name: string; execute: (input: unknown, ctx: any) => Promise<any> }> = [];
    const addedCommands: Array<{ name: string; execute: (input: any) => Promise<void> }> = [];
    const syntheticCalls: Array<{ sessionID: string; text: string; resume?: boolean | null }> = [];
    const progressCalls: Array<Record<string, unknown>> = [];

    const mockContext = {
      location: {
        directory: tempDir,
        project: { id: "proj_1", directory: tempDir, canonical: tempDir },
      },
      options: { exportDirectory: "reports" },
      session: {
        async get({ sessionID }: { sessionID: string }) {
          if (sessionID === "ses_child") return { id: "ses_child", parentID: "ses_root" };
          return { id: "ses_root" };
        },
        async list({ parentID }: { parentID?: string | null }) {
          if (parentID === "ses_root") {
            return { data: [{ id: "ses_child", parentID: "ses_root" }], cursor: {} };
          }
          return { data: [], cursor: {} };
        },
        async context({ sessionID }: { sessionID: string }) {
          if (sessionID === "ses_root") {
            return [
              {
                id: "m1",
                type: "assistant",
                time: { created: 1 },
                agent: "orchestrator",
                model: { providerID: "anthropic", id: "claude-4-sonnet" },
                content: [],
                tokens: { input: 1000, output: 500, reasoning: 0, cache: { read: 0, write: 0 } },
              },
            ];
          }
          return [
            {
              id: "m2",
              type: "assistant",
              time: { created: 2 },
              agent: "worker",
              model: { providerID: "openai", id: "gpt-4.5" },
              content: [],
              tokens: { input: 500, output: 100, reasoning: 0, cache: { read: 0, write: 0 } },
            },
          ];
        },
        async synthetic(input: { sessionID: string; text: string; resume?: boolean | null }) {
          syntheticCalls.push(input);
          return {} as any;
        },
      },
      tool: {
        async transform(fn: (editor: any) => void) {
          fn({
            add(tool: any) {
              addedTools.push(tool);
            },
          });
          return {} as any;
        },
      },
      command: {
        async transform(fn: (editor: any) => void) {
          fn({
            add(cmd: any) {
              addedCommands.push(cmd);
            },
          });
          return {} as any;
        },
      },
    };

    expect(serverPlugin.id).toBe("opencode-ledger");
    await serverPlugin.setup(mockContext as any);

    expect(addedTools.map((t) => t.name)).toEqual(["ledger", "ledger_json"]);
    expect(addedCommands.map((c) => c.name)).toEqual(["ledger", "ledger-json"]);

    const ledgerTool = addedTools[0]!;
    const toolResult = await ledgerTool.execute(
      { mode: "detail" },
      {
        sessionID: "ses_child",
        agent: "build",
        messageID: "m_call",
        id: "call_1",
        signal: new AbortController().signal,
        async progress(meta: Record<string, unknown>) {
          progressCalls.push(meta);
        },
      },
    );

    expect(progressCalls.length).toBe(1);
    expect(toolResult.metadata.totalTokens).toBe(2100);
    const savedText = await readFile(toolResult.metadata.path, "utf8");
    expect(savedText).toContain("orchestrator");
    expect(savedText).toContain("worker");

    const ledgerCommand = addedCommands[0]!;
    await ledgerCommand.execute({
      sessionID: "ses_child",
      prompt: { text: "summary" },
      delivery: "steer",
    });

    expect(syntheticCalls.length).toBe(1);
    expect(syntheticCalls[0]?.resume).toBe(false);
    expect(syntheticCalls[0]?.text).toContain("Ledger markdown saved:");
  });
});

describe("OpenCode 2.x TUI plugin", () => {
  test("shows toast only when root session goes idle", () => {
    const handlers = new Map<string, (event: any) => void>();
    const toasts: Array<{ message: string; variant?: string }> = [];

    const mockTuiContext = {
      data: {
        on(type: string, handler: (event: any) => void) {
          handlers.set(type, handler);
          return () => handlers.delete(type);
        },
        session: {
          root(sessionID: string) {
            return sessionID === "ses_child" ? "ses_root" : sessionID;
          },
          family() {
            return ["ses_root", "ses_child"];
          },
          message: {
            list(sessionID: string) {
              if (sessionID === "ses_root") {
                return [
                  {
                    id: "m1",
                    type: "assistant",
                    agent: "orchestrator",
                    model: { providerID: "anthropic", id: "claude-4-sonnet" },
                    tokens: { input: 1000, output: 500, reasoning: 0, cache: { read: 0, write: 0 } },
                    cost: 0.01,
                  },
                ];
              }
              return [];
            },
          },
        },
      },
      ui: {
        toast: {
          show(toast: { message: string; variant?: string }) {
            toasts.push(toast);
          },
        },
      },
    };

    const cleanup = tuiPlugin.setup(mockTuiContext as any);
    const onIdle = handlers.get("session.idle")!;
    expect(onIdle).toBeDefined();

    onIdle({ data: { sessionID: "ses_child" } });
    expect(toasts.length).toBe(0);

    onIdle({ data: { sessionID: "ses_root" } });
    expect(toasts.length).toBe(1);
    expect(toasts[0]?.message).toContain("Ledger: 1 agents • 1.5k tokens • $0.010");

    if (typeof cleanup === "function") cleanup();
    expect(handlers.has("session.idle")).toBe(false);
  });
});
