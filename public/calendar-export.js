// Export the calendar's existing month projection, never the full room state.
(function () {
  function calendarText(value) {
    return value.replace(/[\\,;]/g, '\\$&')
      .replace(/\r\n?|\n/g, '\\n')
      .replace(/\p{Cc}/gu, ' ');
  }

  // RFC 5545 §3.1 counts UTF-8 bytes, including the continuation space.
  function fold(line) {
    let output = '', used = 0;
    for (const char of line) {
      const point = char.codePointAt(0);
      const bytes = point < 128 ? 1 : point < 2048 ? 2 : point < 65536 ? 3 : 4;
      if (used + bytes > 75) {
        output += '\r\n ';
        used = 1;
      }
      output += char;
      used += bytes;
    }
    return output;
  }

  function calendarFile(rows, includeNotes, alarm) {
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Couple Home//Monthly Calendar//ZH'];
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    for (const { id, date, title, annual, note, type } of rows) {
      // A one-off event keeps its UID when rescheduled. Each anniversary
      // occurrence is independent so importing another year won't replace it.
      const key = annual ? 'annual-' + date.slice(0, 4) + '-' + id :
        type==='birthday' ? 'birthday-'+date.slice(0,4)+'-'+id : 'event-' + id;
      const end = new Date(date + 'T00:00:00Z');
      end.setUTCDate(end.getUTCDate() + 1);
      lines.push('BEGIN:VEVENT', 'UID:' + calendarText(key) + '@couple-home.invalid',
        'DTSTAMP:' + stamp, 'DTSTART;VALUE=DATE:' + date.replaceAll('-', ''));
      // All-day events default to one day if the exclusive end exceeds a four-digit year.
      if (end.getUTCFullYear() <= 9999) {
        lines.push('DTEND;VALUE=DATE:' + end.toISOString().slice(0, 10).replaceAll('-', ''));
      }
      lines.push('SUMMARY:' + calendarText(title), 'CLASS:PRIVATE', 'TRANSP:TRANSPARENT');
      if (includeNotes && !annual && note) lines.push('DESCRIPTION:' + calendarText(note));
      if ((annual || type==='birthday') && [0,1,3,7,14,30].includes(alarm)) {
        lines.push('BEGIN:VALARM','ACTION:DISPLAY','DESCRIPTION:Couple Home',
          'TRIGGER:'+(alarm?'-P'+alarm+'D':'PT0S'),'END:VALARM');
      }
      lines.push('END:VEVENT');
    }
    lines.push('END:VCALENDAR', '');
    return new Blob([lines.map(fold).join('\r\n')], { type: 'text/calendar;charset=utf-8' });
  }

  function openExport() {
    if (!needReady()) return;
    const month = calendarView, generation = sessionGeneration;
    const entries = calendarEntries(month);
    const [year, number] = month.split('-').map(Number);
    const title = '导出 ' + year + ' 年 ' + number + ' 月日历';
    if (!entries.length) {
      modal(title, '<p class="form-help">这个月还没有约定或纪念日，换个月份试试吧。</p>');
      return;
    }
    const snapshot = JSON.stringify(entries);
    const annual = entries.filter(row => row.annual).length;
    const notes = entries.some(row => !row.annual && row.note);
    modal(title,
      '<p>整月共 ' + (entries.length - annual) + ' 项约定、' + annual + ' 个纪念日。</p>' +
      '<p class="form-help">用手机日历打开下载的 .ics 文件，即可导入为全天事项。只导出这个月，之后的修改不会自动同步。</p>' +
      (annual || entries.some(row=>row.type==='birthday') ?
        '<label class="form-field">纪念日和生日的设备提醒<select id="calendar-alarm">'+
        '<option value="-1">不附带提醒</option>'+[0,1,3,7,14,30].map(n=>'<option value="'+n+'">'+(n?'提前 '+n+' 天':'当天')+'</option>').join('')+
        '</select></label><small>提醒相对全天事项的开始时间。导入后请在手机日历确认时间和通知权限。</small>':'') +
      (notes ? '<label class="draft-choice"><input type="checkbox" id="calendar-export-notes">附带约定备注</label>' : '') +
      '<p class="form-help">文件含私人日程，请保存在自己的设备上，导入时选择私人日历。</p>' +
      '<div class="form-actions"><button type="button" class="outline" id="calendar-export-cancel">取消</button>' +
      '<a class="primary" id="calendar-export-save" href="#" download>下载 .ics 文件</a></div>');
    $('#calendar-export-cancel').onclick = close;
    const link = $('#calendar-export-save');
    link.onclick = event => {
      if (generation !== sessionGeneration || !needReady() || !$('#modal').open || $('#calendar-export-save') !== link) {
        event.preventDefault();
        return;
      }
      const current = calendarEntries(month);
      if (calendarView !== month || snapshot !== JSON.stringify(current)) {
        event.preventDefault();
        openExport();
        toast('日历有更新，请重新确认导出内容。');
        return;
      }
      try {
        const file = calendarFile(current, $('#calendar-export-notes')?.checked,Number($('#calendar-alarm')?.value));
        // The current link activation starts the download. No second click is needed.
        const url = URL.createObjectURL(file);
        setTimeout(() => URL.revokeObjectURL(url), 60000);
        link.href = url;
        link.download = '我们的小日子-日历-' + month + '.ics';
        close();
        toast('已发起下载，请在下载列表中确认。');
      } catch {
        event.preventDefault();
        toast('未能下载日历，请换个浏览器重试。');
      }
    };
  }
  $('#calendar-export').onclick = openExport;
})();
