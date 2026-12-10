export interface AppConfig {
  port: number;
  nodeEnv: string;
  version: string;
  corsOrigins: string[] | true;
  redisUrl: string | null;
  redisTtlSeconds: number;
  apiKey: string | null;
  powerAutomateUrl: string | null;
  powerAutomateEnabled: boolean;
  auditGoalPct: number;
  rateLimitPerMinute: number;
  shareTtlDays: number;
  publicAppUrl: string | null;
}

export default (): AppConfig => {
  const origins = process.env.CORS_ORIGINS?.split(',').map((s) => s.trim()).filter(Boolean);
  return {
    port: parseInt(process.env.PORT ?? '3000', 10),
    nodeEnv: process.env.NODE_ENV ?? 'development',
    version: process.env.APP_VERSION ?? '1.0.0',
    corsOrigins: origins?.length ? origins : true,
    redisUrl: process.env.REDIS_URL ?? null,
    redisTtlSeconds: parseInt(process.env.REDIS_TTL_SECONDS ?? '3600', 10),
    apiKey: process.env.API_KEY?.trim() || null,
    powerAutomateUrl: process.env.POWER_AUTOMATE_WEBHOOK_URL?.trim() || null,
    powerAutomateEnabled: (process.env.POWER_AUTOMATE_ENABLED ?? 'true') !== 'false',
    auditGoalPct: parseInt(process.env.AUDIT_GOAL_PCT ?? '95', 10),
    rateLimitPerMinute: parseInt(process.env.RATE_LIMIT_PER_MINUTE ?? '240', 10),
    shareTtlDays: parseInt(process.env.SHARE_TTL_DAYS ?? '30', 10),
    publicAppUrl: process.env.PUBLIC_APP_URL?.trim() || null,
  };
};
