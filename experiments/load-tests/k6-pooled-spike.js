import http from 'k6/http';
import { check, sleep } from 'k6';

const POOLED_URL = __ENV.POOLED_URL || 'http://localhost:30080';
const TENANT_A_ID = __ENV.TENANT_A_ID;
const TENANT_B_ID = __ENV.TENANT_B_ID;
const TENANT_C_ID = __ENV.TENANT_C_ID;

if (!TENANT_A_ID) {
  throw new Error('Set TENANT_A_ID (from db-seed-k8s job logs)');
}

export const options = {
  scenarios: {
    tenant_a_spike: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '30s', target: 5 },
        { duration: '2m', target: 80 },
        { duration: '1m', target: 80 },
        { duration: '30s', target: 0 },
      ],
      gracefulRampDown: '15s',
      exec: 'tenantA',
    },
    background_traffic: {
      executor: 'constant-vus',
      vus: 10,
      duration: '4m',
      exec: 'backgroundTenants',
      startTime: '0s',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.15'],
    http_req_duration: ['p(95)<3000'],
  },
};

export function tenantA() {
  const res = http.get(`${POOLED_URL}/tasks`, {
    headers: { 'x-tenant-id': TENANT_A_ID },
    tags: { tenant: 'A', tier: 'pooled' },
  });
  check(res, { 'tenant A status 200': (r) => r.status === 200 });
  sleep(0.1);
}

export function backgroundTenants() {
  const tenantId = Math.random() > 0.5 ? TENANT_B_ID : TENANT_C_ID;
  if (!tenantId) return;
  http.get(`${POOLED_URL}/tasks`, {
    headers: { 'x-tenant-id': tenantId },
    tags: { tenant: 'background', tier: 'pooled' },
  });
  sleep(0.5);
}
