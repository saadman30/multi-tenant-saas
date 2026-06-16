/**
 * Tenant-aware Redis key builder.
 *
 * Standard format: {tenantId}:{resource}:{identifier}
 *
 * All application Redis keys MUST go through this helper (or buildRateLimitKey
 * for the rate-limiter namespace). Never construct raw key strings inline.
 */
export function buildRedisKey(
  tenantId: string,
  type: string,
  id?: string,
): string {
  return id !== undefined ? `${tenantId}:${type}:${id}` : `${tenantId}:${type}`;
}

/**
 * Rate limit keys use a dedicated namespace for operational visibility:
 * rate_limit:{tenantId}
 */
export function buildRateLimitKey(tenantId: string): string {
  return `rate_limit:${tenantId}`;
}
