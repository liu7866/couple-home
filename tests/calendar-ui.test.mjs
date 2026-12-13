import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const app = await readFile('public/app.js', 'utf8');
const features = await readFile('public/features.js', 'utf8');
const meeting = {id:'meeting-1', title:'一起散步', type:'date', date:'2027-02-28', note:'别忘了围巾', by:1};
const annual = {id:'special-1', title:'第一次见面', date:'2024-02-29'};

function fixture() {
 const state = {start:'2025-02-07', calendar:[{...meeting}], anniversaries:[{...annual}]};
 const nodes = new Map(), calls = [];
 function get(selector) {
  if (!nodes.has(selector)) nodes.set(selector, {dataset:{}, focus() {}});
  return nodes.get(selector);
 }
 const context = vm.createContext({
  $:get, state, today:()=>'2027-02-15', calendarView:'2027-02', calendarSelected:'',
  needReady:()=>true, confirm:()=>true, modal(){}, close(){}, toast(){},
  document:{querySelectorAll:selector=>get(selector).buttons || []},
  renderContent(selector, html) {
   get(selector).innerHTML = html;
   const names = selector === '#calendar-grid' ? ['calendar-date'] : ['edit-event','remove-event','calendar-annual'];
   for (const name of names) {
    const field = name.replace(/-(.)/g, (_, c)=>c.toUpperCase());
    get('[data-'+name+']').buttons = Array.from(html.matchAll(new RegExp('data-'+name+'="([^"]+)"','g')),
     match=>({dataset:{[field]:match[1]}}));
   }
  },
  LittleDaysDashboard:{editDate:id=>calls.push(id)}, editSettings:()=>calls.push('settings'),
  mutate:async(kind, payload)=>{calls.push([kind, structuredClone(payload)]);},
  form(html, submit) {get('form').innerHTML = html; get('form').submit = submit;},
 });
 vm.runInContext([
  app.slice(app.indexOf('const esc='), app.indexOf('const roleLabel=')),
  app.slice(app.indexOf('function field('), app.indexOf('function form(')),
  app.slice(app.indexOf('function annualOccurrence('), app.indexOf('function upcomingAnniversaries(')),
  features.slice(features.indexOf('function calendarEntries('), features.indexOf('function answerDaily(')),
  features.slice(features.indexOf('function showCalendarDate('), features.indexOf("$('#add-coupon').onclick")),
  features.slice(features.indexOf('function adjacentMonth('), features.indexOf('function renderBookContents(')),
 ].join('\n'), context);
 context.renderSharedCalendar();
 return {get, context, state, calls};
}

test('calendar projects annual dates starting on the original date without duplicating appointments',()=>{
 const {context, get, state, calls} = fixture();
 const dates = month => Array.from(context.calendarEntries(month), row=>row.date);
 assert.deepEqual(dates('2023-02'), []);
 assert.deepEqual(dates('2024-02'), ['2024-02-29']);
 assert.deepEqual(dates('2027-02'), ['2027-02-07','2027-02-28','2027-02-28']);
 assert.deepEqual(dates('2028-02'), ['2028-02-07','2028-02-29']);
 assert.deepEqual(dates('2100-02'), ['2100-02-07','2100-02-28']);
 assert.deepEqual(state.calendar,[meeting]);
 assert.deepEqual(state.anniversaries,[annual]);
 assert.match(get('#calendar-grid').innerHTML,/has-event has-annual/);
 assert.match(get('#calendar-grid').innerHTML,/2027-02-28，1项约定，1个纪念日/);
 assert.equal(get('[data-remove-event]').buttons.length,1);
 get('[data-calendar-annual]').buttons.forEach(button=>button.onclick());
 assert.deepEqual(calls,['settings',annual.id]);
});

test('calendar jumps clear the selected day, respect month boundaries and recover from invalid input',()=>{
 const {context, get} = fixture();
 get('[data-calendar-date]').buttons[6].onclick();
 assert.equal(context.calendarSelected,'2027-02-07');
 assert.equal(get('[data-remove-event]').buttons.length,0);
 assert.match(get('#calendar-events').innerHTML,/我们的恋爱纪念日/);
 get('#calendar-all').onclick();
 assert.equal(get('[data-remove-event]').buttons.length,1);
 get('#calendar-today').onclick();
 assert.equal(context.calendarSelected,'2027-02-15');
 const jump = get('#calendar-jump');
 jump.value = '2028-02';
 jump.onchange();
 assert.equal(context.calendarSelected,'');
 assert.equal(get('[data-calendar-date]').buttons.length,29);
 jump.value = '';
 jump.onchange();
 assert.equal(jump.value,'2028-02');
 assert.equal(context.showCalendarDate('2027-02-29'),false);
 assert.equal(context.calendarView,'2028-02');
 context.showCalendarDate('0001-01');
 assert.equal(get('#calendar-prev').disabled,true);
 get('#calendar-next').onclick();
 assert.equal(jump.value,'0001-02');
 context.showCalendarDate('9999-12');
 assert.equal(get('#calendar-next').disabled,true);
});

test('calendar edit snapshots the displayed appointment, preserves the draft on conflict and follows a successful move',async()=>{
 const {state, calls, context, get} = fixture();
 const expected = {title:'<散步>', date:meeting.date, type:meeting.type, note:'</textarea><i>记得围巾'};
 Object.assign(state.calendar[0],expected);
 context.renderSharedCalendar();
 get('[data-edit-event]').buttons[0].onclick();
 const form = get('form');
 assert.match(form.innerHTML,/value="date" selected/);
 assert.match(form.innerHTML,/&lt;散步&gt;/);
 assert.doesNotMatch(form.innerHTML,/<i>/);
 state.calendar[0].note='来自另一端的修改';
 const fields = {title:'看海',date:'2027-03-14',type:'meet',note:'带伞'};
 const submit = () => form.submit(new Map(Object.entries(fields)));
 const mutate = context.mutate;
 context.mutate = async()=>{throw new Error('冲突');};
 await assert.rejects(submit,/冲突/);
 assert.equal(context.calendarView,'2027-02');
 context.mutate = mutate;
 await submit();
 assert.deepEqual(calls,[['calendar.edit',{id:meeting.id,expected,...fields}]]);
 assert.equal(context.calendarView,'2027-03');
 assert.equal(context.calendarSelected,'2027-03-14');
});

test('calendar removal asks first and sends the original details for a conditional delete',async()=>{
 const {calls, context, get} = fixture();
 const remove = get('[data-remove-event]').buttons[0];
 context.confirm = ()=>false;
 await remove.onclick();
 assert.equal(calls.length,0);
 context.confirm = ()=>true;
 await remove.onclick();
 const {id,title,date,type,note} = meeting;
 assert.deepEqual(calls,[['calendar.remove',{id,expected:{title,date,type,note}}]]);
});

test('editing and removing a recurring birthday acts on its original leap date',async()=>{
 const {state,calls,context,get}=fixture();
 const row={...meeting,date:'2024-02-29',type:'birthday'};
 state.calendar=[row];
 context.renderSharedCalendar();
 const {id,title,date,type,note}=row, expected={title,date,type,note};
 get('[data-edit-event]').buttons[0].onclick();
 assert.match(get('form').innerHTML,/2024-02-29/);
 await get('form').submit(new Map(Object.entries(expected)));
 assert.equal(context.calendarSelected,'2027-02-28');
 await get('[data-remove-event]').buttons[0].onclick();
 assert.deepEqual(calls,[['calendar.edit',{id,expected,...expected}],['calendar.remove',{id,expected}]]);
});
