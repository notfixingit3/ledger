import { mkdir, writeFile } from "node:fs/promises";
import { basename, isAbsolute, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Plugin } from "@opencode/plugin";
import {
  asRecord,
  buildReportFromEntries,
  collectSessionMessageUsage,
  firstString,
  formatMarkdownReport,
  formatSavedSummary,
  resolvePricingConfig,
  type AgentLedgerOptions,
  type LedgerMode,
  type LedgerReport,
  type SavedReport,
  type UsageEntry,
} from "./core.js";

const modeInputSchema = {
  type: "object",
  properties: {
    mode: {
      type: "string",
      enum: ["summary", "detail"],
      description: "Report mode. Use summary for compact totals or detail for per-session breakdowns.",
    },
  },
  additionalProperties: false,
} as const;

export default Plugin.define({
  id: "opencode-ledger",

  async setup(ctx) {
    const sessionParents = new Map<string, string | undefined>();
    const pluginOptions = asRecord(ctx.options) as AgentLedgerOptions | undefined;
    const pricingConfig = resolvePricingConfig(pluginOptions);

    async function getSessionInfo(sessionID: string) {
      try {
        return await ctx.session.get({ sessionID });
      } catch {
        return undefined;
      }
    }

    async function getParentSessionID(sessionID: string) {
      if (sessionParents.has(sessionID)) return sessionParents.get(sessionID);

      const info = await getSessionInfo(sessionID);
      if (!info) return undefined;

      const parentID = firstString(info.parentID);
      sessionParents.set(sessionID, parentID);
      return parentID;
    }

    async function resolveReportRootSessionID(sessionID?: string) {
      if (!sessionID) return undefined;

      let rootSessionID = sessionID;
      const seen = new Set<string>();

      while (!seen.has(rootSessionID)) {
        seen.add(rootSessionID);

        const parentID = await getParentSessionID(rootSessionID);
        if (!parentID) break;
        rootSessionID = parentID;
      }

      return rootSessionID;
    }

    async function getSessionChildren(sessionID: string) {
      const children: Array<{ id: string; parentID?: string }> = [];
      let cursor: string | undefined;

      try {
        do {
          const response = await ctx.session.list({
            parentID: sessionID,
            ...(cursor ? { cursor } : {}),
          });
          for (const item of response.data) {
            children.push({ id: item.id, parentID: item.parentID });
          }
          cursor = response.cursor.next ?? undefined;
        } while (cursor);
      } catch {
        return children;
      }

      return children;
    }

    async function getSessionTreeIDs(sessionID: string) {
      const sessionIDs = new Set<string>([sessionID]);
      const queue = [sessionID];

      while (queue.length > 0) {
        const current = queue.shift()!;
        const children = await getSessionChildren(current);

        for (const child of children) {
          if (!child.id || sessionIDs.has(child.id)) continue;

          sessionIDs.add(child.id);
          queue.push(child.id);
          sessionParents.set(child.id, firstString(child.parentID, current));
        }
      }

      let changed = true;
      while (changed) {
        changed = false;

        for (const [childID, parentID] of sessionParents) {
          if (parentID && sessionIDs.has(parentID) && !sessionIDs.has(childID)) {
            sessionIDs.add(childID);
            changed = true;
          }
        }
      }

      return sessionIDs;
    }

    async function getSessionMessages(sessionID: string) {
      try {
        return await ctx.session.context({ sessionID });
      } catch {
        return [];
      }
    }

    async function buildUsageEntries(rootSessionID?: string) {
      const entries = new Map<string, UsageEntry>();
      const warnings = new Set<string>();
      if (!rootSessionID) return { entries: [], sessionIDs: [], warnings: [] };

      const sessionIDs = await getSessionTreeIDs(rootSessionID);

      for (const sessionID of sessionIDs) {
        const messages = await getSessionMessages(sessionID);
        collectSessionMessageUsage(sessionID, messages, entries, warnings, pricingConfig);
      }

      return { entries: [...entries.values()], sessionIDs: [...sessionIDs], warnings: [...warnings] };
    }

    async function buildReport(rootSessionID: string | undefined, mode: LedgerMode): Promise<LedgerReport> {
      const resolvedRootSessionID = await resolveReportRootSessionID(rootSessionID);
      const { entries, sessionIDs, warnings } = await buildUsageEntries(resolvedRootSessionID);
      return buildReportFromEntries(resolvedRootSessionID, mode, entries, sessionIDs, warnings);
    }

    function timestampForFilename() {
      return new Date().toISOString()
        .replace(/[-:]/g, "")
        .replace("T", "-")
        .replace("Z", "")
        .replace(".", "-");
    }

    function baseDirectory() {
      return ctx.location.directory || ctx.location.project.directory || ".";
    }

    function resolveExportDirectory() {
      const configured = firstString(pluginOptions?.exportDirectory);
      const baseDir = baseDirectory();
      if (!configured) return resolve(baseDir, "ledger-reports");
      return isAbsolute(configured) ? configured : resolve(baseDir, configured);
    }

    async function saveReport(extension: "md" | "json", contents: string): Promise<SavedReport> {
      const exportDirectory = resolveExportDirectory();
      const filename = `ledger-${timestampForFilename()}.${extension}`;
      const filePath = resolve(exportDirectory, filename);
      const mime = extension === "json" ? "application/json" : "text/markdown";

      await mkdir(exportDirectory, { recursive: true });
      await writeFile(filePath, contents, "utf8");

      return {
        format: extension === "json" ? "json" : "markdown",
        filePath,
        fileURL: pathToFileURL(filePath).href,
        filename,
        relativePath: relative(baseDirectory() || exportDirectory, filePath) || basename(filePath),
        mime,
      };
    }

    function savedReportResult(report: LedgerReport, saved: SavedReport) {
      const summary = formatSavedSummary(report, saved);
      return {
        content: [
          { type: "text" as const, text: summary },
          { type: "file" as const, uri: saved.fileURL, mime: saved.mime, name: saved.filename },
        ],
        metadata: {
          title: `Ledger ${saved.format} saved`,
          path: saved.filePath,
          url: saved.fileURL,
          format: saved.format,
          mode: report.mode,
          totalTokens: report.totals.totalTokens,
          estimatedCost: report.totals.estimatedCost,
        },
      };
    }

    async function runLedgerMarkdown(sessionID: string, mode: LedgerMode) {
      const report = await buildReport(sessionID, mode);
      const saved = await saveReport("md", formatMarkdownReport(report));
      return { report, saved };
    }

    async function runLedgerJSON(sessionID: string, mode: LedgerMode) {
      const report = await buildReport(sessionID, mode);
      const saved = await saveReport("json", JSON.stringify(report, null, 2) + "\n");
      return { report, saved };
    }

    await ctx.tool.transform((tools) => {
      tools.add({
        name: "ledger",
        description: "Save a multi-agent usage ledger Markdown report for the active OpenCode session tree",
        input: modeInputSchema,
        async execute(input, context) {
          const parsed = asRecord(input);
          const mode: LedgerMode = parsed?.mode === "summary" ? "summary" : "detail";
          const { report, saved } = await runLedgerMarkdown(context.sessionID, mode);

          await context.progress({
            title: "Ledger report saved",
            path: saved.filePath,
            format: saved.format,
          });

          return savedReportResult(report, saved);
        },
      });

      tools.add({
        name: "ledger_json",
        description: "Save a machine-readable multi-agent usage ledger JSON report for the active OpenCode session tree",
        input: modeInputSchema,
        async execute(input, context) {
          const parsed = asRecord(input);
          const mode: LedgerMode = parsed?.mode === "summary" ? "summary" : "detail";
          const { report, saved } = await runLedgerJSON(context.sessionID, mode);

          await context.progress({
            title: "Ledger JSON saved",
            path: saved.filePath,
            format: saved.format,
          });

          return savedReportResult(report, saved);
        },
      });
    });

    await ctx.command.transform((commands) => {
      commands.add({
        name: "ledger",
        description: "Save multi-agent token and cost ledger",
        async execute({ sessionID, prompt }) {
          const mode: LedgerMode = prompt.text.toLowerCase().includes("summary") ? "summary" : "detail";
          const { report, saved } = await runLedgerMarkdown(sessionID, mode);
          await ctx.session.synthetic({
            sessionID,
            text: formatSavedSummary(report, saved),
            resume: false,
          });
        },
      });

      commands.add({
        name: "ledger-json",
        description: "Save multi-agent token and cost ledger as JSON",
        async execute({ sessionID, prompt }) {
          const mode: LedgerMode = prompt.text.toLowerCase().includes("summary") ? "summary" : "detail";
          const { report, saved } = await runLedgerJSON(sessionID, mode);
          await ctx.session.synthetic({
            sessionID,
            text: formatSavedSummary(report, saved),
            resume: false,
          });
        },
      });
    });
  },
});
