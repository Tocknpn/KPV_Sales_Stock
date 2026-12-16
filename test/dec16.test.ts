import { it, expect } from 'vitest';
import { stepFields, computeClosing } from '../src/logic';
import { GRAMS_PER_BAHT } from '../src/routes/settings';
import {renderDailyStockPrint} from '../src/print/dailyStock';
// @ts-ignore browser module
import { columnsFor } from '../public/js/views/day/row.js';
it('keeps Withdraw separate from consolidated out', () => {
  expect(columnsFor('company')).toEqual(['stock_in','stock_out_single','withdraw']);
  expect(stepFields('check_in','company')).toEqual(columnsFor('company'));
  expect(computeClosing({opening_qty:10,stock_in:5,stock_out_single:3,withdraw:2,transfer_in:0,transfer_out:0,move:0,retail_sale:0,wholesale:0,destock:0})).toBe(10);
});
it('uses company grams',()=>expect(GRAMS_PER_BAHT).toBe(15));
it('prints distinct out and withdrawal columns and a usable fractional size',()=>{
 const html=renderDailyStockPrint({display_name:'Case 1',date:'2026-12-16',status:'opening',lastActorName:null,branch_name:'MM',stock_out_mode:'company',totals:{pcs:1,baht:0.125,gram:1.875},rows:[{sku_id:'A',name_en:'A',name_lo:null,opening_qty:4,stock_in:0,stock_out_single:2,withdraw:1,closing_qty:1,retail_sale:0,wholesale:0,destock:0,weight_name:'5 ຫຸນ',baht_weight:0.125,closing_gram:1.875,closing_baht:0.125}]});
 expect(html).toContain('5 ຫຸນ (0.125 ບາດ)');
 expect(html).toContain('Stock out</th><th class="out">Withdraw');
 expect(html).not.toMatch(/>(Retail|Wholesale|Return)</);
});