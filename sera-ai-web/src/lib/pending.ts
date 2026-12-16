import type { Pending } from "./account";
import { shortAddress } from "./cards";

/** One line for a pending action, e.g. "10 USDT → Mum as MYRT". */
export function pendingSummary(p: Pending): string {
  const d = p.details as Record<string, string | undefined>;
  const who = d.label ?? (d.to ? shortAddress(d.to) : "");
  switch (p.kind) {
    case "send":
      return `${d.amount} ${d.token} → ${who}${d.receive_as && d.receive_as !== d.token ? ` as ${d.receive_as}` : ""}`;
    case "contact_add":
      return `Save ${d.label ?? "contact"}${d.address ? ` (${shortAddress(d.address)})` : ""}`;
    case "contact_remove":
      return `Remove ${d.label ?? (d.address ? shortAddress(d.address) : "contact")}`;
    case "schedule":
      return `${d.amount} ${d.token} → ${who} every ${d.every ?? "month"}`;
    case "set_rate":
      return `Rate order ${d.amount ?? ""} ${d.from ?? ""} → ${d.to ?? ""}`.trim();
    case "cancel_rate":
      return "Cancel a rate order";
    case "withdraw_vault":
      return `Withdraw ${d.amount ?? ""} ${d.token ?? ""} from the vault`.trim();
    case "admin":
      return "Change your AI payment settings";
    default:
      return p.kind.replace(/_/g, " ");
  }
}
