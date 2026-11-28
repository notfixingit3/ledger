import { Plugin } from "@opencode/plugin/tui";
import {
  buildReportFromEntries,
  collectSessionMessageUsage,
  formatCompactToast,
  resolvePricingConfig,
  type UsageEntry,
} from "./core.js";

export default Plugin.define({
  id: "opencode-ledger",

  setup(context) {
    const pricingConfig = resolvePricingConfig();

    const stop = context.data.on("session.idle", (event) => {
      const sessionID = event.data.sessionID;
      const rootSessionID = context.data.session.root(sessionID) || sessionID;
      if (rootSessionID !== sessionID) return;

      const familyIDs = context.data.session.family(rootSessionID);
      const sessionIDs = familyIDs.length > 0 ? familyIDs : [rootSessionID];

      const entries = new Map<string, UsageEntry>();
      const warnings = new Set<string>();

      for (const id of sessionIDs) {
        const messages = context.data.session.message.list(id);
        collectSessionMessageUsage(id, messages, entries, warnings, pricingConfig);
      }

      const report = buildReportFromEntries(
        rootSessionID,
        "summary",
        [...entries.values()],
        sessionIDs,
        [...warnings],
      );

      const message = formatCompactToast(report);
      if (!message) return;

      context.ui.toast.show({
        message,
        variant: "info",
      });
    });

    return () => stop();
  },
});
