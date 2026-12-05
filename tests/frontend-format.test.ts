import {test} from 'node:test';
import assert from 'node:assert/strict';
import {isValidDate} from '../web/api.js';

test('SRM日期格式校验接受有效日期并拒绝不存在的日期',()=>{
 assert.equal(isValidDate('2024-02-29'),true);
 assert.equal(isValidDate('2025-02-29'),false);
 assert.equal(isValidDate('2026-13-01'),false);
 assert.equal(isValidDate('2026-2-01'),false);
});
