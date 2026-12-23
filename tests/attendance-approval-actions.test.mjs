import test from 'node:test';
import assert from 'node:assert/strict';
import { API, APIRequestError } from '../lib/api.ts';

function mockApprovalResponse(t, response) {
  const originalFetch = globalThis.fetch;
  const originalWindow = globalThis.window;
  const originalStorage = globalThis.localStorage;
  const requests = [];
  Object.defineProperty(globalThis, 'window', { value: {}, configurable: true });
  Object.defineProperty(globalThis, 'localStorage', {
    value: { getItem: (key) => key === 'authToken' ? 'approval-token' : null },
    configurable: true,
  });
  globalThis.fetch = async (url, options) => {
    requests.push({ url: new URL(url), options });
    return response;
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
    if (originalWindow === undefined) delete globalThis.window;
    else Object.defineProperty(globalThis, 'window', { value: originalWindow, configurable: true });
    if (originalStorage === undefined) delete globalThis.localStorage;
    else Object.defineProperty(globalThis, 'localStorage', { value: originalStorage, configurable: true });
  });
  return requests;
}

for (const action of ['approved', 'rejected']) {
  test(`${action} attendance accepts the backend plain-text success without reporting an error`, async (t) => {
    const requests = mockApprovalResponse(t, new Response('Attendance log updated!', {
      status: 200, headers: { 'content-type': 'text/plain;charset=UTF-8' },
    }));
    const result = await API.updateAttendanceRequestStatus(429, action, 'half day');
    assert.deepEqual(result, { success: true, message: 'Attendance log updated!' });
    assert.equal(requests.length, 1);
    const { url, options } = requests[0];
    assert.equal(url.pathname, '/request/updateStatus');
    assert.equal(url.searchParams.get('id'), '429');
    assert.equal(url.searchParams.get('status'), action);
    assert.equal(url.searchParams.get('attendance'), 'half day');
    assert.equal(options.method, 'PUT');
    assert.equal(options.headers.requestId, '429');
    assert.equal(options.headers.Authorization, 'Bearer approval-token');
  });
}

test('attendance status updates still accept JSON success responses', async (t) => {
  const result = { message: 'Attendance log updated!' };
  mockApprovalResponse(t, new Response(JSON.stringify(result), {
    status: 200, headers: { 'content-type': 'application/json' },
  }));
  assert.deepEqual(await API.updateAttendanceRequestStatus(429, 'approved', 'full day'), result);
});

test('attendance status updates still accept successful empty 204 responses', async (t) => {
  mockApprovalResponse(t, new Response(null, { status: 204 }));
  assert.equal(await API.updateAttendanceRequestStatus(429, 'rejected', 'full day'), undefined);
});

for (const action of ['approved', 'rejected']) {
  test(`${action} attendance preserves real backend failures`, async (t) => {
    mockApprovalResponse(t, new Response('Attendance log not found', {
      status: 404, headers: { 'content-type': 'text/plain' },
    }));
    await assert.rejects(API.updateAttendanceRequestStatus(429, action, 'full day'), (error) => {
      assert.ok(error instanceof APIRequestError);
      assert.equal(error.status, 404);
      assert.match(error.message, /Attendance log not found/);
      return true;
    });
  });
}

test('plain-text success support does not hide unexpected responses from JSON list endpoints', async (t) => {
  mockApprovalResponse(t, new Response('Unexpected response', {
    status: 200, headers: { 'content-type': 'text/plain' },
  }));
  await assert.rejects(API.getAttendanceRequestsByStatus('pending', '2026-12-01', '2026-12-23'), /unexpected response/i);
});
