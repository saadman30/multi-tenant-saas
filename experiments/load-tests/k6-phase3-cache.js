import http from 'k6/http';
import { check, sleep } from 'k6';

/**
 * k6 — Phase 3 cache benchmark.
 *
 * Run twice: once with CACHE_TASKS_ENABLED=false, once with true.
 *   k6 run -e TENANT_ID=<uuid> -e API_URL=http://localhost:3000 experiments/load-tests/k6-phase3-cache.js
 */
const API_URL = __ENV.API_URL || 'http://localhost:3000';
const TENANT_ID = __ENV.TENANT_ID;

if (!TENANT_ID) {
  throw new Error('Set TENANT_ID env var');
}

export const options = {
  vus: 50,
  duration: '30s',
};

export default function () {
  const res = http.get(`${API_URL}/tasks`, {
    headers: { 'x-tenant-id': TENANT_ID },
  });

  check(res, {
    'status is 200': (r) => r.status === 200,
  });

  sleep(0.1);
}
