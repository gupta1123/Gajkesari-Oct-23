import type { StoreDto, StoreResponse, StoreSearchParams } from './api';

export type CustomerExportParams = Omit<StoreSearchParams, 'page' | 'size'> & {
  teamIds?: number[];
};

/** Use the same filtered search as the customer list, across all result pages. */
export async function collectCustomerExportStores(
  { teamIds, ...filters }: CustomerExportParams,
  loadPage: (params: StoreSearchParams) => Promise<StoreResponse>,
): Promise<StoreDto[]> {
  // An explicitly empty team scope must never become an unrestricted export.
  const scopes = teamIds === undefined ? [filters.teamId] : [...new Set(teamIds)];
  const results = await Promise.all(scopes.map(async (teamId) => {
    const requestPage = (page: number) => loadPage({ ...filters, teamId, page, size: 100 });
    const first = await requestPage(0);
    const stores = [...first.content];
    for (let page = 1; page < first.totalPages; page += 1) {
      stores.push(...(await requestPage(page)).content);
    }
    return stores;
  }));
  return [...new Map(results.flat().map((store) => [store.storeId, store])).values()];
}

export function buildCustomerExportCsv(stores: readonly StoreDto[]): string {
  const escape = (value: unknown) => `"${String(value ?? '').replace(/"/g, '""')}"`;
  // Preserve the existing customer export's columns and order.
  const headers = [
    'Store Id', 'Store Name', 'Owner First Name', 'Owner Last Name',
    'Primary Contact', 'City', 'State', 'Monthly Sale', 'Client Type',
    'Intent', 'Total Visit Count', 'Visit This Month', 'Last Visit Date', 'Outcome Last Visit',
  ];
  return [headers, ...stores.map((store) => [
    store.storeId, store.storeName, store.clientFirstName, store.clientLastName,
    store.primaryContact, store.city, store.state, store.monthlySale, store.clientType,
    store.intent, store.totalVisitCount, store.visitThisMonth, store.lastVisitDate, store.outcomeLastVisit,
  ])].map((row) => row.map(escape).join(',')).join('\n');
}
