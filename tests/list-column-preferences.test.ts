import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizeListColumnPreference,reorderListColumn,type ListColumnDefinition} from '../web/list-column-preferences.js';

const fields:ListColumnDefinition[]=[
 {id:'orderNumber',label:'采购单号'},
 {id:'supplier',label:'供应商'},
 {id:'dueDate',label:'最晚交期'},
];

test('列表字段设置默认为全部字段，并忽略损坏配置',()=>{
 assert.deepEqual(normalizeListColumnPreference(null,fields),{order:['orderNumber','supplier','dueDate'],visible:['orderNumber','supplier','dueDate']});
 assert.deepEqual(normalizeListColumnPreference([],fields),{order:['orderNumber','supplier','dueDate'],visible:['orderNumber','supplier','dueDate']});
});

test('列表字段设置仅恢复已知字段，新增字段默认显示',()=>{
 assert.deepEqual(normalizeListColumnPreference({order:['dueDate','unknown','supplier'],visible:['supplier','unknown']},fields),{
  order:['dueDate','supplier','orderNumber'],visible:['supplier','orderNumber'],
 });
});

test('列表字段可按相邻位置移动，边界操作不改变顺序',()=>{
 const order=['supplier','dueDate','orderNumber'];
 assert.deepEqual(reorderListColumn(order,'dueDate',-1),['dueDate','supplier','orderNumber']);
 assert.deepEqual(reorderListColumn(order,'supplier',-1),order);
 assert.deepEqual(reorderListColumn(order,'missing',1),order);
});
