// Use local calendar arithmetic, not 24-hour offsets or day-of-month addition.
export function weatherDate(text: string, now: Date) {
  if (!/天气|气温|降雨/.test(text) || /提醒|发送|预订|设置|预约|创建|删除|取消|保存|写入/.test(text)) return text;
  const y = now.getFullYear(), m = now.getMonth(), d = now.getDate();
  const iso = (offset: number) => {
    const date = new Date(y, m, d + offset, 12);
    return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(n => String(n).padStart(2, '0')).join('-');
  };
  // Repair only the known Thinker failure: tomorrow represented as month-end + 1.
  if (new Date(y, m, d + 1).getMonth() !== m) {
    const overflow = new RegExp(`(?<!\\d)${y}(?:-0?${m+1}-${d+1}(?!\\d)|年0?${m+1}月${d+1}[日号])`, 'g');
    text = text.replace(overflow, iso(1));
  }
  return text.replace(/大后天|后天|明天|今天/g, word => `${word}（${iso(['今天','明天','后天','大后天'].indexOf(word))}）`);
}
