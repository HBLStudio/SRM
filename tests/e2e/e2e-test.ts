import {test as base,expect} from '@playwright/test';

const emptyDeliverySummary={
 today:'2026-12-10',
 range:'30d',
 alerts:{
  severeOverdue:0,
  overdue:0,
  dueToday:0,
  dueSoon:0,
  promisedLate:0,
  missingDueDate:0,
  totalOpen:0
 },
 suppliers:[]
};

export const test=base.extend<{deliverySummaryMock:void}>({
 deliverySummaryMock:[async({context},use)=>{
  await context.route('**/api/orders/delivery-summary**',route=>route.fulfill({json:emptyDeliverySummary}));
  await use();
 },{auto:true}]
});

export {expect};
export type {BrowserContext,Locator,Page,Route} from '@playwright/test';
