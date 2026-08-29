import "server-only";
import { z } from "zod";

/**
 * Environment schema. Validated lazily (on first access) rather than at import
 * time, so `next build` never fails just because runtime secrets aren't present
 * in the build environment.
 */
const schema = z.object({
  DATABASE_URL: z.string().min(1, "required"),

  GOOGLE_CLIENT_ID: z.string().min(1, "required"),
  GOOGLE_CLIENT_SECRET: z.string().min(1, "required"),
  GOOGLE_REDIRECT_URI: z.string().url("must be a full URL including the path"),

  SESSION_SECRET: z
    .string()
    .min(32, "must be at least 32 chars — generate with: openssl rand -base64 32"),

  // Blank = allow any Google account to sign in.
  ALLOWED_EMAIL: z.string().optional().default(""),

  AI_PROVIDER: z.enum(["gemini", "openai-compatible"]).optional().default("gemini"),
  AI_API_KEY: z.string().optional().default(""),
  AI_BASE_URL: z.string().optional().default(""),
  AI_MODEL: z.string().optional().default("gemini-3.5-flash"),

  /**
   * Optional overrides, all blank by default.
   *
   * Signing in creates the journal document, and health comes from the Fitness
   * and Google Health APIs, so none of these need setting. They exist for two
   * cases: you already keep a journal in a particular Doc, or you're still
   * feeding a spreadsheet from the Apps Script collector.
   */
  GOOGLE_JOURNAL_DOCUMENT_ID: z.string().optional().default(""),
  GOOGLE_HEALTH_SHEET_ID: z.string().optional().default(""),
  GOOGLE_HEALTH_SHEET_RANGE: z.string().optional().default("Sheet1!A:E"),

  DEFAULT_TIMEZONE: z.string().optional().default("Asia/Kolkata"),
});

export type Env = z.infer<typeof schema>;

let cached: Env | null = null;

export function env(): Env {
  if (cached) return cached;

  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `  ${i.path.join(".")}: ${i.message}`)
      .join("\n");
    throw new Error(
      `Invalid environment configuration:\n${details}\n\nCopy .env.example to .env and fill it in.`,
    );
  }

  cached = parsed.data;
  return cached;
}
