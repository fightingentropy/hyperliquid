import { parseProtocolRevenue } from "../lib/usdcRevenue";
import { requestJson } from "./request";

// The combined protocol feed includes perps, spot and outcomes. dailyRevenue
// is the protocol's share after rebates and distributions to third parties.
const REVENUE_URL = "https://api.llama.fi/v2/chart/fees/protocol/hyperliquid/label-breakdown?dataType=dailyRevenue";

export async function fetchProtocolRevenue() {
  return parseProtocolRevenue(await requestJson(REVENUE_URL));
}
