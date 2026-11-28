export const LEDGER_VERSION = "0.1.0";

export type LedgerMode = "summary" | "detail";

export interface Price {
  input: number;
  output: number;
}

export interface UsageEntry {
  sessionID: string;
  agent: string;
  provider: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimatedCost: number;
  calls: number;
}

export interface MessageContext {
  agent: string;
  provider: string;
  model: string;
}

export interface SessionBreakdown {
  sessionID: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimatedCost: number;
  calls: number;
  percentOfTotalTokens: number;
}

export interface ModelBreakdown {
  provider: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimatedCost: number;
  calls: number;
  percentOfTotalTokens: number;
  sessions: SessionBreakdown[];
}

export interface AgentBreakdown {
  agent: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimatedCost: number;
  calls: number;
  percentOfTotalTokens: number;
  models: ModelBreakdown[];
}

export interface LedgerReport {
  version: string;
  mode: LedgerMode;
  rootSessionID?: string;
  sessionIDs: string[];
  totals: {
    agents: number;
    calls: number;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    estimatedCost: number;
  };
  agents: AgentBreakdown[];
  warnings: string[];
}

export interface AgentLedgerOptions {
  defaultPrice?: Price;
  exportDirectory?: string;
  pricing?: Record<string, Record<string, Price>>;
}

export interface SavedReport {
  format: "markdown" | "json";
  filePath: string;
  fileURL: string;
  filename: string;
  relativePath: string;
  mime: string;
}

export interface PricingConfig {
  defaultPrice: Price;
  pricing: Record<string, Record<string, Price>>;
}

const BUILT_IN_DEFAULT_PRICE: Price = { input: 0.000005, output: 0.000015 };

const BUILT_IN_PRICING: Record<string, Record<string, Price>> = {
  anthropic: {
    "claude-4-opus": { input: 0.000015, output: 0.000075 },
    "claude-4-sonnet": { input: 0.000003, output: 0.000015 },
  },
  openai: {
    "gpt-4.5": { input: 0.0000025, output: 0.000010 },
    "o3": { input: 0.000010, output: 0.000040 },
  },
};

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : undefined;
}

export function firstString(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === "string" && value.length > 0) return value;
    if (typeof value === "number") return String(value);
  }
  return undefined;
}

export function toNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

export function normalizePrice(value: unknown): Price | undefined {
  const record = asRecord(value);
  if (!record) return undefined;

  const input = toNumber(record.input);
  const output = toNumber(record.output);
  if (input === undefined || output === undefined) return undefined;

  return { input, output };
}

export function normalizePricing(value: unknown): Record<string, Record<string, Price>> {
  const normalized: Record<string, Record<string, Price>> = {};
  const providers = asRecord(value);
  if (!providers) return normalized;

  for (const [provider, models] of Object.entries(providers)) {
    const modelMap = asRecord(models);
    if (!modelMap) continue;

    const providerKey = provider.toLowerCase();
    normalized[providerKey] ||= {};

    for (const [model, priceLike] of Object.entries(modelMap)) {
      const price = normalizePrice(priceLike);
      if (price) normalized[providerKey][model.toLowerCase()] = price;
    }
  }

  return normalized;
}

export function mergePricing(...maps: Record<string, Record<string, Price>>[]) {
  const merged: Record<string, Record<string, Price>> = {};

  for (const map of maps) {
    for (const [provider, models] of Object.entries(map)) {
      const providerKey = provider.toLowerCase();
      merged[providerKey] ||= {};

      for (const [model, price] of Object.entries(models)) {
        merged[providerKey][model.toLowerCase()] = price;
      }
    }
  }

  return merged;
}

export function resolvePricingConfig(options?: unknown): PricingConfig {
  const pluginOptions = asRecord(options) as AgentLedgerOptions | undefined;
  return {
    defaultPrice: normalizePrice(pluginOptions?.defaultPrice) || BUILT_IN_DEFAULT_PRICE,
    pricing: mergePricing(BUILT_IN_PRICING, normalizePricing(pluginOptions?.pricing)),
  };
}

export function getPrice(config: PricingConfig, provider: string, model: string) {
  const providerPrices = config.pricing[provider.toLowerCase()];
  if (!providerPrices) return { price: config.defaultPrice, isDefault: true };

  const price = providerPrices[model.toLowerCase()];
  return price ? { price, isDefault: false } : { price: config.defaultPrice, isDefault: true };
}

export function extractContext(message: Record<string, unknown>): MessageContext {
  const metadata = asRecord(message.metadata);
  const source = asRecord(message.source);
  const modelObject = asRecord(message.model);
  const providerObject = asRecord(message.provider);

  const agent = firstString(
    metadata?.agent,
    metadata?.agentName,
    metadata?.name,
    message.agentName,
    message.agent,
    message.mode,
    source?.agent,
    source?.agentName,
    "Unknown-Agent",
  )!;

  const provider = firstString(
    message.providerID,
    message.provider,
    providerObject?.providerID,
    providerObject?.id,
    providerObject?.name,
    modelObject?.providerID,
    modelObject?.provider,
    "unknown",
  )!;

  const model = firstString(
    message.modelID,
    message.model,
    modelObject?.modelID,
    modelObject?.id,
    modelObject?.name,
    "unknown",
  )!;

  return { agent, provider, model };
}

export function extractTokenUsage(source: Record<string, unknown>): { prompt: number; completion: number; cost?: number } | undefined {
  const usage = asRecord(source.usage) || asRecord(source.tokenUsage) || asRecord(source._usage);
  const tokens = asRecord(source.tokens);
  const cache = asRecord(tokens?.cache);

  const prompt = usage
    ? toNumber(
        usage.prompt_tokens ??
        usage.promptTokens ??
        usage.input_tokens ??
        usage.inputTokens ??
        usage.input,
      )
    : toNumber(tokens?.input ?? source.inputTokens ?? source.input_tokens);

  const completion = usage
    ? toNumber(
        usage.completion_tokens ??
        usage.completionTokens ??
        usage.output_tokens ??
        usage.outputTokens ??
        usage.output,
      )
    : toNumber(tokens?.output ?? source.outputTokens ?? source.output_tokens);

  const cacheRead = toNumber(cache?.read) ?? toNumber(source.cacheReadTokens) ?? 0;
  const cacheWrite = toNumber(cache?.write) ?? toNumber(source.cacheWriteTokens) ?? 0;
  const reasoning = toNumber(tokens?.reasoning ?? source.reasoningTokens ?? source.reasoning_tokens) ?? 0;
  const total = usage
    ? toNumber(usage.total_tokens ?? usage.totalTokens ?? usage.total)
    : toNumber(source.totalTokens ?? source.total_tokens);

  const promptWithCache = prompt === undefined ? undefined : prompt + cacheRead + cacheWrite;
  let completionWithReasoning = completion === undefined ? undefined : completion + reasoning;

  if (completionWithReasoning === undefined && total !== undefined && promptWithCache !== undefined) {
    completionWithReasoning = Math.max(total - promptWithCache, 0);
  }

  if (promptWithCache === undefined || completionWithReasoning === undefined) return undefined;

  return {
    prompt: promptWithCache,
    completion: completionWithReasoning,
    cost: toNumber(source.cost),
  };
}

export function addUsage(
  entries: Map<string, UsageEntry>,
  warnings: Set<string>,
  pricingConfig: PricingConfig,
  sessionID: string,
  context: MessageContext,
  promptTokens: number,
  completionTokens: number,
  actualCost?: number,
) {
  const key = `${sessionID}::${context.agent}::${context.provider}:${context.model}`;
  let entry = entries.get(key);

  if (!entry) {
    entry = {
      sessionID,
      agent: context.agent,
      provider: context.provider,
      model: context.model,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      estimatedCost: 0,
      calls: 0,
    };
    entries.set(key, entry);
  }

  const { price, isDefault } = getPrice(pricingConfig, context.provider, context.model);
  const cost = actualCost ?? (promptTokens * price.input + completionTokens * price.output);

  if (context.agent === "Unknown-Agent") {
    warnings.add("Some usage could not be mapped to an agent and is grouped under Unknown-Agent.");
  }
  if (context.provider === "unknown" || context.model === "unknown") {
    warnings.add("Some usage is missing provider or model metadata and is grouped under unknown.");
  }
  if (actualCost === undefined && isDefault) {
    warnings.add(`Default pricing was used to estimate ${context.provider}/${context.model}. Configure pricing for more accurate costs.`);
  }

  entry.promptTokens += promptTokens;
  entry.completionTokens += completionTokens;
  entry.totalTokens += promptTokens + completionTokens;
  entry.estimatedCost += cost;
  entry.calls += 1;
}

/**
 * Collect usage from a session's messages, supporting both OpenCode 2.x flat
 * SessionMessageInfo objects (type: "user" | "assistant") and legacy { info, parts } wrappers.
 */
export function collectSessionMessageUsage(
  sessionID: string,
  messages: ReadonlyArray<unknown>,
  entries: Map<string, UsageEntry>,
  warnings: Set<string>,
  pricingConfig: PricingConfig,
) {
  const userContexts = new Map<string, MessageContext>();

  for (const raw of messages) {
    const msg = asRecord(raw);
    if (!msg) continue;

    const info = asRecord(msg.info) ?? msg;
    const kind = firstString(info.type, info.role);
    if (kind !== "user") continue;

    const messageID = firstString(info.id);
    if (messageID) userContexts.set(messageID, extractContext(info));
  }

  for (const raw of messages) {
    const msg = asRecord(raw);
    if (!msg) continue;

    const info = asRecord(msg.info) ?? msg;
    const kind = firstString(info.type, info.role);
    if (kind !== "assistant") continue;

    const parentID = firstString(info.parentID);
    const context = parentID ? userContexts.get(parentID) || extractContext(info) : extractContext(info);

    const parts = Array.isArray(msg.parts) ? msg.parts : [];
    const stepFinishParts = parts
      .map((part) => asRecord(part))
      .filter((part): part is Record<string, unknown> => part?.type === "step-finish");

    if (stepFinishParts.length > 0) {
      for (const part of stepFinishParts) {
        const tokenUsage = extractTokenUsage(part);
        if (!tokenUsage) continue;
        addUsage(entries, warnings, pricingConfig, sessionID, context, tokenUsage.prompt, tokenUsage.completion, tokenUsage.cost);
      }
      continue;
    }

    const tokenUsage = extractTokenUsage(info);
    if (!tokenUsage) continue;
    addUsage(entries, warnings, pricingConfig, sessionID, context, tokenUsage.prompt, tokenUsage.completion, tokenUsage.cost);
  }
}

function percent(value: number, total: number) {
  return total > 0 ? (value / total) * 100 : 0;
}

function roundPercent(value: number) {
  return Math.round(value * 10) / 10;
}

function compactSessionID(sessionID: string) {
  return sessionID.length > 12 ? `${sessionID.slice(0, 8)}...` : sessionID;
}

export function buildReportFromEntries(
  rootSessionID: string | undefined,
  mode: LedgerMode,
  entries: UsageEntry[],
  sessionIDs: string[],
  warnings: string[],
): LedgerReport {
  const totals = {
    agents: 0,
    calls: 0,
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    estimatedCost: 0,
  };

  const byAgent = new Map<string, UsageEntry[]>();
  for (const entry of entries) {
    if (!byAgent.has(entry.agent)) byAgent.set(entry.agent, []);
    byAgent.get(entry.agent)!.push(entry);

    totals.calls += entry.calls;
    totals.promptTokens += entry.promptTokens;
    totals.completionTokens += entry.completionTokens;
    totals.totalTokens += entry.totalTokens;
    totals.estimatedCost += entry.estimatedCost;
  }

  totals.agents = byAgent.size;

  const agents: AgentBreakdown[] = [...byAgent.entries()]
    .map(([agent, agentEntries]) => {
      const agentTotals = agentEntries.reduce(
        (acc, entry) => {
          acc.promptTokens += entry.promptTokens;
          acc.completionTokens += entry.completionTokens;
          acc.totalTokens += entry.totalTokens;
          acc.estimatedCost += entry.estimatedCost;
          acc.calls += entry.calls;
          return acc;
        },
        { promptTokens: 0, completionTokens: 0, totalTokens: 0, estimatedCost: 0, calls: 0 },
      );

      const byModel = new Map<string, UsageEntry[]>();
      for (const entry of agentEntries) {
        const key = `${entry.provider}/${entry.model}`;
        if (!byModel.has(key)) byModel.set(key, []);
        byModel.get(key)!.push(entry);
      }

      const models = [...byModel.values()]
        .map((modelEntries) => {
          const first = modelEntries[0];
          const modelTotals = modelEntries.reduce(
            (acc, entry) => {
              acc.promptTokens += entry.promptTokens;
              acc.completionTokens += entry.completionTokens;
              acc.totalTokens += entry.totalTokens;
              acc.estimatedCost += entry.estimatedCost;
              acc.calls += entry.calls;
              return acc;
            },
            { promptTokens: 0, completionTokens: 0, totalTokens: 0, estimatedCost: 0, calls: 0 },
          );

          const sessions = modelEntries
            .map((entry) => ({
              sessionID: entry.sessionID,
              promptTokens: entry.promptTokens,
              completionTokens: entry.completionTokens,
              totalTokens: entry.totalTokens,
              estimatedCost: entry.estimatedCost,
              calls: entry.calls,
              percentOfTotalTokens: roundPercent(percent(entry.totalTokens, totals.totalTokens)),
            }))
            .sort((a, b) => b.totalTokens - a.totalTokens);

          return {
            provider: first.provider,
            model: first.model,
            promptTokens: modelTotals.promptTokens,
            completionTokens: modelTotals.completionTokens,
            totalTokens: modelTotals.totalTokens,
            estimatedCost: modelTotals.estimatedCost,
            calls: modelTotals.calls,
            percentOfTotalTokens: roundPercent(percent(modelTotals.totalTokens, totals.totalTokens)),
            sessions,
          };
        })
        .sort((a, b) => b.totalTokens - a.totalTokens);

      return {
        agent,
        promptTokens: agentTotals.promptTokens,
        completionTokens: agentTotals.completionTokens,
        totalTokens: agentTotals.totalTokens,
        estimatedCost: agentTotals.estimatedCost,
        calls: agentTotals.calls,
        percentOfTotalTokens: roundPercent(percent(agentTotals.totalTokens, totals.totalTokens)),
        models,
      };
    })
    .sort((a, b) => b.totalTokens - a.totalTokens);

  return {
    version: LEDGER_VERSION,
    mode,
    rootSessionID,
    sessionIDs,
    totals: {
      ...totals,
      estimatedCost: Number(totals.estimatedCost.toFixed(8)),
    },
    agents,
    warnings,
  };
}

export function formatTokens(tokens: number) {
  return tokens.toLocaleString();
}

export function formatCompactTokens(tokens: number) {
  const units = [
    { threshold: 1_000_000_000, suffix: "B" },
    { threshold: 1_000_000, suffix: "M" },
    { threshold: 1_000, suffix: "k" },
  ];

  for (const unit of units) {
    if (tokens >= unit.threshold) {
      const scaled = tokens / unit.threshold;
      const rounded = scaled >= 100 ? Math.round(scaled).toString() : scaled.toFixed(1).replace(/\.0$/, "");
      return `${rounded}${unit.suffix}`;
    }
  }

  return formatTokens(tokens);
}

export function formatTotalTokens(tokens: number) {
  if (tokens < 1_000) return formatTokens(tokens);
  return `${formatTokens(tokens)} (${formatCompactTokens(tokens)})`;
}

export function formatCost(cost: number) {
  return `$${cost.toFixed(4)}`;
}

export function formatPercent(value: number) {
  return `${value.toFixed(1).replace(/\.0$/, "")}%`;
}

export function formatReport(report: LedgerReport) {
  if (report.totals.totalTokens === 0) {
    return "No usage recorded yet.";
  }

  let output = `Agent Ledger (${report.mode})\n`;
  if (report.rootSessionID) output += `Root session: ${compactSessionID(report.rootSessionID)}\n`;
  output += `Sessions: ${report.sessionIDs.length}\n`;
  output += `Total: ${formatTotalTokens(report.totals.totalTokens)} tokens • ${report.totals.calls} calls • ~${formatCost(report.totals.estimatedCost)}\n\n`;

  output += "Usage by Agent:\n";
  for (const agent of report.agents) {
    output += `- ${agent.agent}: ${formatTotalTokens(agent.totalTokens)} tokens (${formatPercent(agent.percentOfTotalTokens)}), ${agent.calls} calls, ~${formatCost(agent.estimatedCost)}\n`;
    for (const model of agent.models) {
      output += `  - ${model.provider}/${model.model}: ${formatTotalTokens(model.totalTokens)} tokens (${formatPercent(model.percentOfTotalTokens)}), ${model.calls} calls, ~${formatCost(model.estimatedCost)}\n`;
    }
  }

  if (report.mode === "detail") {
    output += "\nDetail by Agent / Model / Session:\n";
    for (const agent of report.agents) {
      output += `- ${agent.agent}\n`;
      for (const model of agent.models) {
        output += `  - ${model.provider}/${model.model}: ${model.calls} calls, ${formatTokens(model.promptTokens)} prompt, ${formatTokens(model.completionTokens)} completion, ${formatTotalTokens(model.totalTokens)} total (${formatPercent(model.percentOfTotalTokens)}), ~${formatCost(model.estimatedCost)}\n`;
        for (const session of model.sessions) {
          output += `    - session ${compactSessionID(session.sessionID)}: ${session.calls} calls, ${formatTotalTokens(session.totalTokens)} tokens (${formatPercent(session.percentOfTotalTokens)}), ~${formatCost(session.estimatedCost)}\n`;
        }
      }
    }
  }

  if (report.warnings.length > 0) {
    output += "\nWarnings:\n";
    for (const warning of report.warnings) output += `- ${warning}\n`;
  }

  return output.trimEnd();
}

function markdownCell(value: string | number) {
  return String(value).replace(/\|/g, "\\|");
}

function markdownRow(values: Array<string | number>) {
  return `| ${values.map(markdownCell).join(" | ")} |`;
}

export function formatMarkdownReport(report: LedgerReport) {
  let output = "# Agent Ledger\n\n";
  output += `- **Version:** ${report.version}\n`;
  output += `- **Mode:** ${report.mode}\n`;
  if (report.rootSessionID) output += `- **Root session:** \`${report.rootSessionID}\`\n`;
  output += `- **Sessions:** ${report.sessionIDs.length}\n\n`;

  if (report.totals.totalTokens === 0) {
    output += "No usage recorded yet.\n";
    return output;
  }

  output += "## Totals\n\n";
  output += markdownRow(["Agents", "Calls", "Prompt", "Completion", "Total", "Est. cost"]) + "\n";
  output += markdownRow(["---:", "---:", "---:", "---:", "---:", "---:"]) + "\n";
  output += markdownRow([
    report.totals.agents,
    report.totals.calls,
    formatTokens(report.totals.promptTokens),
    formatTokens(report.totals.completionTokens),
    formatTotalTokens(report.totals.totalTokens),
    `~${formatCost(report.totals.estimatedCost)}`,
  ]) + "\n\n";

  output += "## Totals by Agent\n\n";
  output += markdownRow(["Agent", "Calls", "Prompt", "Completion", "Total", "% total", "Est. cost"]) + "\n";
  output += markdownRow(["---", "---:", "---:", "---:", "---:", "---:", "---:"]) + "\n";

  for (const agent of report.agents) {
    output += markdownRow([
      agent.agent,
      agent.calls,
      formatTokens(agent.promptTokens),
      formatTokens(agent.completionTokens),
      formatTotalTokens(agent.totalTokens),
      formatPercent(agent.percentOfTotalTokens),
      `~${formatCost(agent.estimatedCost)}`,
    ]) + "\n";
  }

  output += "\n## Totals by Agent by Model\n\n";
  output += markdownRow(["Agent", "Provider/model", "Calls", "Prompt", "Completion", "Total", "% total", "Est. cost"]) + "\n";
  output += markdownRow(["---", "---", "---:", "---:", "---:", "---:", "---:", "---:"]) + "\n";

  for (const agent of report.agents) {
    for (const model of agent.models) {
      output += markdownRow([
        agent.agent,
        `${model.provider}/${model.model}`,
        model.calls,
        formatTokens(model.promptTokens),
        formatTokens(model.completionTokens),
        formatTotalTokens(model.totalTokens),
        formatPercent(model.percentOfTotalTokens),
        `~${formatCost(model.estimatedCost)}`,
      ]) + "\n";
    }
  }

  if (report.mode === "detail") {
    output += "\n## Detail\n";

    for (const agent of report.agents) {
      output += `\n### ${agent.agent}\n\n`;
      output += markdownRow(["Provider/model", "Calls", "Prompt", "Completion", "Total", "% total", "Est. cost"]) + "\n";
      output += markdownRow(["---", "---:", "---:", "---:", "---:", "---:", "---:"]) + "\n";

      for (const model of agent.models) {
        output += markdownRow([
          `${model.provider}/${model.model}`,
          model.calls,
          formatTokens(model.promptTokens),
          formatTokens(model.completionTokens),
          formatTotalTokens(model.totalTokens),
          formatPercent(model.percentOfTotalTokens),
          `~${formatCost(model.estimatedCost)}`,
        ]) + "\n";
      }

      for (const model of agent.models) {
        output += `\n#### ${model.provider}/${model.model}\n\n`;
        output += markdownRow(["Session", "Calls", "Prompt", "Completion", "Total", "% total", "Est. cost"]) + "\n";
        output += markdownRow(["---", "---:", "---:", "---:", "---:", "---:", "---:"]) + "\n";

        for (const session of model.sessions) {
          output += markdownRow([
            session.sessionID,
            session.calls,
            formatTokens(session.promptTokens),
            formatTokens(session.completionTokens),
            formatTotalTokens(session.totalTokens),
            formatPercent(session.percentOfTotalTokens),
            `~${formatCost(session.estimatedCost)}`,
          ]) + "\n";
        }
      }
    }
  }

  if (report.warnings.length > 0) {
    output += "\n## Warnings\n\n";
    for (const warning of report.warnings) output += `- ${warning}\n`;
  }

  return output.trimEnd() + "\n";
}

export function formatSavedSummary(report: LedgerReport, saved: SavedReport) {
  let output = `Ledger ${saved.format} saved: ${saved.relativePath}\nPath: ${saved.filePath}\n`;

  if (report.totals.totalTokens === 0) {
    output += "\nNo usage recorded yet.";
    return output;
  }

  output += `\nSessions: ${report.sessionIDs.length}`;
  output += `\nTotal: ${formatTotalTokens(report.totals.totalTokens)} tokens • ${report.totals.calls} calls • ~${formatCost(report.totals.estimatedCost)}`;

  if (report.agents.length > 0) {
    output += "\n\nUsage by Agent:";
    for (const agent of report.agents) {
      output += `\n- ${agent.agent}: ${formatTotalTokens(agent.totalTokens)} tokens (${formatPercent(agent.percentOfTotalTokens)}), ${agent.calls} calls, ~${formatCost(agent.estimatedCost)}`;
      for (const model of agent.models) {
        output += `\n  - ${model.provider}/${model.model}: ${formatTotalTokens(model.totalTokens)} tokens (${formatPercent(model.percentOfTotalTokens)}), ${model.calls} calls, ~${formatCost(model.estimatedCost)}`;
      }
    }
  }

  if (report.warnings.length > 0) {
    output += `\n\nWarnings: ${report.warnings.length} in saved report`;
  }

  return output;
}

export function formatCompactToast(report: LedgerReport): string | undefined {
  if (report.totals.totalTokens === 0) return undefined;

  const topAgent = report.agents[0];
  const suffix = topAgent ? ` • ${topAgent.agent} ${formatPercent(topAgent.percentOfTotalTokens)}` : "";
  return `Ledger: ${report.totals.agents} agents • ${formatCompactTokens(report.totals.totalTokens)} tokens • $${report.totals.estimatedCost.toFixed(3)}${suffix}`;
}
