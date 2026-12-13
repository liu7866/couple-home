import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const app = await readFile('public/app.js', 'utf8');
const features = await readFile('public/features.js', 'utf8');
const exporter = await readFile('public/calendar-export.js', 'utf8');

function fixture(data = {}, month = '2026-12') {
  const nodes = new Map([['#calendar-export', {}]]), files = [], notices = [], cleanup = [];
  const $ = id => nodes.get(id);
  const context = vm.createContext({
    $, Blob, state: data, calendarView: month, calendarSelected: month + '-01', sessionGeneration: 1,
    modal(title, html) {
      for (const key of nodes.keys()) if (key !== '#calendar-export') nodes.delete(key);
      nodes.set('#modal', { title, html, open: true });
      for (const [, id] of html.matchAll(/id="([^"]+)"/g)) nodes.set('#' + id, {});
      if ($('#calendar-export-save')) assert.match(html, /<a [^>]+id="calendar-export-save"[^>]+download>/);
    },
    needReady: () => context.ready, ready: true,
    close() { $('#modal').open = false; },
    toast(msg) { notices.push(msg); },
    URL: {
      createObjectURL(blob) { files.push({blob}); return 'blob:calendar'; },
      revokeObjectURL(url) { notices.push(url); },
    },
    setTimeout(callback) { cleanup.push(callback); },
  });
  vm.runInContext(app.slice(app.indexOf('function annualOccurrence('), app.indexOf('function upcomingAnniversaries(')), context);
  vm.runInContext(features.slice(features.indexOf('function calendarEntries('), features.indexOf('function renderSharedCalendar(')), context);
  vm.runInContext(exporter, context);
  return {
    $, context, files, notices, cleanup,
    open: () => $('#calendar-export').onclick(),
    async save(notes = false) {
      if (notes) $('#calendar-export-notes').checked = true;
      const link = $('#calendar-export-save');
      link.onclick({preventDefault(){assert.fail('download cancelled');}});
      assert.equal(link.href, 'blob:calendar');
      files.at(-1).name = link.download;
      return files.at(-1).blob.text();
    },
  };
}

const event = {id:'event123', date:'2026-12-31', title:'跨年', by:2, type:'date', note:'私密备注'};
const unfold = text => text.replaceAll('\r\n ', '');
const uids = text => unfold(text).match(/^UID:.+$/gm);

test('month export includes the start day and annual dates, ignoring the selected day and other private content', async () => {
  const ui = fixture({
    start:'2024-12-05',
    calendar:[event, {...event, id:'event234', date:'2027-01-01', title:'下月'}],
    anniversaries:[{id:event.id, date:'2021-12-02', title:'初见'}, {id:'future123', date:'2027-12-15', title:'未来'}],
    get names() { throw Error('members are out of scope'); },
    get letters() { throw Error('letters are out of scope'); },
  });
  ui.open();
  const {html, title} = ui.$('#modal');
  assert.match(title, /2026 年 12 月/);
  assert.match(html, /1 项约定、2 个纪念日/);
  assert.doesNotMatch(html, /checked|私密备注/);
  assert.equal(ui.files.length, 0);
  const text = await ui.save();
  assert.equal(ui.files[0].blob.type, 'text/calendar;charset=utf-8');
  assert.match(ui.files[0].name, /2026-12\.ics$/);
  assert.match(text, /^BEGIN:VCALENDAR\r\nVERSION:2\.0\r\n/);
  assert.ok(text.endsWith('END:VCALENDAR\r\n'));
  assert.match(text, /SUMMARY:初见/);
  assert.match(text, /SUMMARY:我们的恋爱纪念日/);
  assert.match(text, /DTSTART;VALUE=DATE:20261231\r\nDTEND;VALUE=DATE:20270101\r\nSUMMARY:跨年/);
  assert.equal(text.match(/^DTSTAMP:\d{8}T\d{6}Z$/gm).length, 3);
  assert.equal(text.match(/^CLASS:PRIVATE$/gm).length, 3);
  assert.equal(new Set(uids(text)).size, 3);
  assert.doesNotMatch(text, /私密备注|未来|下月|DESCRIPTION|RRULE|ATTENDEE|ORGANIZER|20241205/);
  assert.equal(ui.$('#modal').open, false);
  ui.cleanup[0]();
  assert.equal(ui.notices.at(-1), 'blob:calendar');
});

test('opted-in notes escape punctuation and line breaks and fold by UTF-8 byte boundaries', async () => {
  const long = '🌅海边'.repeat(25);
  const ui = fixture({calendar:[{...event, title:'A\\B,书;店:午后', note:long + '\r\nBEGIN:VALARM\n提醒\r行尾\u0001'}]});
  ui.open();
  const raw = await ui.save(true);
  assert.doesNotMatch(raw.replaceAll('\r\n', ''), /[\r\n\u0001\uFFFD]/);
  assert.ok(raw.includes('\r\n '));
  for (const line of raw.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75);
  const text = unfold(raw);
  assert.ok(text.includes('SUMMARY:A\\\\B\\,书\\;店:午后\r\n'));
  assert.ok(text.includes('DESCRIPTION:' + long + '\\nBEGIN:VALARM\\n提醒\\n行尾 '));
  assert.doesNotMatch(text, /^BEGIN:VALARM/m);
});

test('anniversary instances are independent across years and one-time events retain their UID after a move', async () => {
  const ui = fixture({anniversaries:[{id:'leapday1', date:'2024-02-29', title:'纪念'}]}, '2027-02');
  ui.open();
  assert.equal(ui.$('#calendar-export-notes'), undefined);
  const first = await ui.save();
  assert.match(first, /20270228\r\nDTEND;VALUE=DATE:20270301/);
  ui.open();
  assert.deepEqual(uids(await ui.save()), uids(first));
  ui.context.calendarView = '2028-02';
  ui.open();
  const next = await ui.save();
  assert.match(next, /20280229\r\nDTEND;VALUE=DATE:20280301/);
  assert.notDeepEqual(uids(next), uids(first));
  const one = fixture({calendar:[{...event}]});
  one.open();
  const before = await one.save();
  one.context.calendarView = '2027-01';
  one.context.state.calendar[0].date = '2027-01-03';
  one.open();
  assert.deepEqual(uids(await one.save(true)), uids(before));
});

test('logged-out, empty and cancelled exports never create a calendar file', () => {
  const ui = fixture();
  ui.context.ready = false;
  ui.open();
  assert.equal(ui.$('#modal'), undefined);
  ui.context.ready = true;
  ui.open();
  assert.match(ui.$('#modal').html, /还没有/);
  assert.equal(ui.$('#calendar-export-save'), undefined);
  ui.context.state.calendar = [event];
  ui.open();
  ui.$('#calendar-export-cancel').onclick();
  assert.equal(ui.$('#modal').open, false);
  assert.equal(ui.files.length, 0);
});

test('a partner edit requires fresh approval and switching accounts invalidates an open export', () => {
  const ui = fixture({calendar:[{...event}]});
  ui.open();
  ui.$('#calendar-export-notes').checked = true;
  ui.context.state.calendar[0].note = '对方刚改过的备注';
  let blocked = 0;
  const click = {preventDefault(){blocked++;}};
  ui.$('#calendar-export-save').onclick(click);
  assert.match(ui.notices.at(-1), /重新确认/);
  assert.ok(!ui.$('#calendar-export-notes').checked);
  ui.context.sessionGeneration++;
  ui.$('#calendar-export-save').onclick(click);
  assert.equal(blocked, 2);
  assert.equal(ui.files.length, 0);
});

test('recurring birthdays keep their source, clamp leap days and add alarms only on request', async () => {
  const birth={...event,id:'birthday1',type:'birthday',date:'2024-02-29'};
  const ui=fixture({calendar:[birth,{...event,date:'2027-02-28'}]},'2027-02');
  ui.open();
  assert.doesNotMatch(await ui.save(),/VALARM/);
  ui.open();
  ui.$('#calendar-alarm').value='3';
  const file=await ui.save();
  assert.match(file,/UID:birthday-2027-birthday1/);
  assert.match(file,/DTSTART;VALUE=DATE:20270228/);
  assert.equal(file.match(/BEGIN:VALARM/g).length,1);
  assert.match(file,/TRIGGER:-P3D/);
  assert.doesNotMatch(file,/私密备注/);
  assert.equal(ui.context.calendarEntries('2028-02')[0].date,'2028-02-29');
  assert.equal(ui.context.calendarEntries('2023-02').length,0);
  assert.equal(birth.date,'2024-02-29');
});
