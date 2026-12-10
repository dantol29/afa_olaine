// Starts a sync run on the running local dev server through the schedule's address, as the production cron does.
// Run through scripts/local/run.mjs for CRON_SECRET (npm run local:sync).
const MAX_BODY_SHOWN = 500;
const response = await fetch(`${process.env.SITE_URL}/api/cron/sync-fixtures`, {
  method: "POST",
  headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
});
const text = await response.text();
let body = text;
try {
  body = JSON.stringify(JSON.parse(text), null, 2);
} catch {
  // not JSON (a maintenance page, a proxy error): print the first part as it is
  body = text.slice(0, MAX_BODY_SHOWN);
}
console.log(`sync-fixtures: HTTP ${response.status}`, body);
if (response.status !== 202) process.exitCode = 1;
