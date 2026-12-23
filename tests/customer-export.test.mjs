import test from 'node:test';
import assert from 'node:assert/strict';
import { API } from '../lib/api.ts';
import { buildCustomerExportCsv, collectCustomerExportStores } from '../lib/customer-export.ts';

const store = (storeId, employeeId = 25) => ({ storeId, employeeId, storeName: `Store ${storeId}` });
const page = (content, totalPages) => ({ content, totalPages, totalElements: content.length, page: 0, size: 100, first: true, last: totalPages <= 1 });

function mockRequests(t, respond) {
  const originalFetch = globalThis.fetch;
  const originalWindow = globalThis.window;
  const originalStorage = globalThis.localStorage;
  const requests = [];
  Object.defineProperty(globalThis, 'window', { value: {}, configurable: true });
  Object.defineProperty(globalThis, 'localStorage', {
    value: { getItem: () => 'export-token' }, configurable: true,
  });
  globalThis.fetch = async (url, options) => {
    const parsed = new URL(url);
    requests.push({ url: parsed, options });
    return new Response(JSON.stringify(respond(parsed)), { headers: { 'content-type': 'application/json' } });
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

test('customer export sends the selected officer and all filters on every results page', async (t) => {
  const requests = mockRequests(t, (url) => page([store(Number(url.searchParams.get('page')) + 1)], 3));
  const result = await API.getStoresForExport({
    employeeId: 25, storeName: 'Steel', ownerName: 'Patil', primaryContact: '+91 9000',
    city: 'Sangli', state: 'Maharashtra', clientType: 'shop', sortBy: 'storeName', sortOrder: 'desc',
  });
  assert.deepEqual(result.map((row) => row.storeId), [1, 2, 3]);
  assert.equal(requests.length, 3);
  requests.forEach(({ url, options }, index) => {
    assert.equal(url.pathname, '/v2/store/search');
    assert.equal(url.searchParams.get('employeeId'), '25');
    assert.equal(url.searchParams.get('page'), String(index));
    assert.equal(url.searchParams.get('size'), '100');
    assert.equal(url.searchParams.get('storeName'), 'Steel');
    assert.equal(url.searchParams.get('ownerName'), 'Patil');
    assert.equal(url.searchParams.get('primaryContact'), '919000');
    assert.equal(url.searchParams.get('city'), 'Sangli');
    assert.equal(url.searchParams.get('state'), 'Maharashtra');
    assert.equal(url.searchParams.get('clientType'), 'shop');
    assert.equal(url.searchParams.get('sortOrder'), 'desc');
    assert.equal(options.headers.Authorization, 'Bearer export-token');
  });
});

test('changing the selected officer changes the export request without retaining the previous selection', async (t) => {
  const requests = mockRequests(t, () => page([], 0));
  await API.getStoresForExport({ employeeId: 25 });
  await API.getStoresForExport({ employeeId: 26 });
  assert.deepEqual(requests.map(({ url }) => url.searchParams.get('employeeId')), ['25', '26']);
});

test('manager export follows every team page and deduplicates overlapping stores', async () => {
  const requests = [];
  const result = await collectCustomerExportStores({ employeeId: 25, teamIds: [4, 5, 4] }, async (params) => {
    requests.push(params);
    return page([store(1), store(params.teamId * 10 + params.page)], 2);
  });
  assert.deepEqual(result.map((row) => row.storeId).sort((a, b) => a - b), [1, 40, 41, 50, 51]);
  assert.equal(requests.length, 4);
  assert.ok(requests.every((params) => params.employeeId === 25 && [4, 5].includes(params.teamId)));
});

test('empty manager scope never requests all customers', async () => {
  let requests = 0;
  const result = await collectCustomerExportStores({ teamIds: [] }, async () => {
    requests += 1;
    return page([store(1)], 1);
  });
  assert.deepEqual(result, []);
  assert.equal(requests, 0);
});

test('a failed export page does not fall back to unfiltered or incomplete results', async () => {
  await assert.rejects(collectCustomerExportStores({ employeeId: 25 }, async ({ page: index }) => {
    if (index === 1) throw new Error('Page unavailable');
    return page([store(1)], 2);
  }), /Page unavailable/);
});

test('filtered customer CSV preserves columns, zero values, empty values and quoted names', () => {
  const csv = buildCustomerExportCsv([{
    ...store(1), storeName: 'Steel, "Trading"', monthlySale: 0,
    totalVisitCount: 0, visitThisMonth: 0, intent: null, lastVisitDate: null,
  }]);
  assert.equal(csv.split('\n')[0], '"Store Id","Store Name","Owner First Name","Owner Last Name","Primary Contact","City","State","Monthly Sale","Client Type","Intent","Total Visit Count","Visit This Month","Last Visit Date","Outcome Last Visit"');
  assert.equal(csv.split('\n')[1], '"1","Steel, ""Trading""","","","","","","0","","","0","0","",""');
  assert.equal(buildCustomerExportCsv([]).split('\n').length, 1);
});
