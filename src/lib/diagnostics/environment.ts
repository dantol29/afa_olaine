// The environment variables the site reads, for the manifest of the diagnostics bundle. Only names go out, with
// "set" or "not set": a value never reaches the file. One list here, so a new variable is added in one place.

export type EnvironmentVariable = { name: string; kind: "setting" | "secret" };

export const ENVIRONMENT_VARIABLES: readonly EnvironmentVariable[] = [
  { name: "SITE_ADMIN_ONLY", kind: "setting" },
  { name: "TURSO_DATABASE_URL", kind: "setting" },
  { name: "UPLOADS_DIR", kind: "setting" },
  { name: "SITE_URL", kind: "setting" },
  { name: "TZ", kind: "setting" },
  { name: "NODE_ENV", kind: "setting" },
  { name: "ADMIN_PASSWORD", kind: "secret" },
  { name: "SESSION_SECRET", kind: "secret" },
  { name: "CRON_SECRET", kind: "secret" },
  { name: "TURSO_AUTH_TOKEN", kind: "secret" },
  { name: "YOUTUBE_API_KEY", kind: "secret" },
  { name: "SMTP_HOST", kind: "secret" },
  { name: "SMTP_PORT", kind: "secret" },
  { name: "SMTP_USER", kind: "secret" },
  { name: "SMTP_PASSWORD", kind: "secret" },
  { name: "NOTIFY_EMAIL", kind: "secret" },
];

export type EnvironmentReport = { name: string; kind: EnvironmentVariable["kind"]; set: boolean };

/** Which of the variables are set (a non-empty value). Never returns a value. */
export function describeEnvironment(env: Record<string, string | undefined> = process.env): EnvironmentReport[] {
  return ENVIRONMENT_VARIABLES.map(({ name, kind }) => ({ name, kind, set: (env[name] ?? "") !== "" }));
}
