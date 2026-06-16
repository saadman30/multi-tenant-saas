import http from 'k6/http';
import { check } from 'k6';
import { Counter } from 'k6/metrics';

/**
 * k6 — Phase 3 rate limit burst test.
 *
 *   k6 run -e TENANT_ID=<uuid> experiments/load-tests/k6-phase3-rate-limit.js
 */
const API_URL = __ENV.API_URL || 'http://localhost:3000';
const TENANT_ID = __ENV.TENANT_ID;

if (!TENANT_ID) {
  throw new Error('Set TENANT_ID env var');
}

const rateLimited = new Counter('rate_limited');

export const options = {
  vus: 120,
  duration: '10s',
};

export default function () {
  const res = http.get(`${API_URL}/tasks`, {
    headers: { 'x-tenant-id': TENANT_ID },
  });

  if (res.status === 429) {
    rateLimited.add(1);
    check(res, {
      'rate limit body': (r) =>
        JSON.parse(r.body as string).error === 'RATE_LIMIT_EXCEEDED',
    });
    return;
  }

  check(res, { 'status is 200': (r) => r.status === 200 });
}
