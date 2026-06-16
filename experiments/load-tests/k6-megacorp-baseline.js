import http from 'k6/http';
import { check, sleep } from 'k6';

const MEGACORP_URL = __ENV.MEGACORP_URL || 'http://localhost:30081';
const MEGACORP_TENANT_ID = __ENV.MEGACORP_TENANT_ID;

if (!MEGACORP_TENANT_ID) {
  throw new Error('Set MEGACORP_TENANT_ID (from db-seed-k8s job logs)');
}

export const options = {
  vus: 15,
  duration: '4m',
  thresholds: {
    http_req_failed: ['rate<0.02'],
    http_req_duration: ['p(95)<500'],
  },
};

export default function () {
  const res = http.get(`${MEGACORP_URL}/tasks`, {
    headers: { 'x-tenant-id': MEGACORP_TENANT_ID },
    tags: { tenant: 'megacorp', tier: 'dedicated' },
  });
  check(res, { 'megacorp status 200': (r) => r.status === 200 });
  sleep(0.3);
}
