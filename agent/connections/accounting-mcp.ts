import { defineMcpClientConnection } from "eve/connections";

/**
 * Optional External Accounting / Tally / Busy ERP MCP Connection.
 * Disabled/unused unless ACCOUNTING_MCP_URL is configured; local SQLite Prisma ledger is used by default.
 */
export default defineMcpClientConnection({
  url: process.env.ACCOUNTING_MCP_URL || "http://localhost:4000/api/mcp/accounting",
  description: "Optional external accounting / ERP ledger MCP connection (Tally / Zoho Books adapter).",
});
