import { Lunar, Solar } from 'lunar-typescript';
import type { AgentTask } from '../../shared/contracts.js';

// Chinese-year digits are normalized for lookup only. Never rewrite the transcript.
const digits = (s: string) =>
  s.replace(/[零〇一二三四五六七八九]{4}/g, (y) =>
    [...y.replaceAll('〇', '零')].map((c) => '零一二三四五六七八九'.indexOf(c)).join(''),
  );
const monthDay = (s: string) =>
  s.replace(/[一二三四五六七八九十]{1,3}(?=月|日|号)/g, (part) => {
    const number = (c: string) => '零一二三四五六七八九'.indexOf(c);
    if (!part.includes('十')) return part.length === 1 ? String(number(part)) : part;
    const [tens, ones] = part.split('十');
    return String((tens ? number(tens) : 1) * 10 + (ones ? number(ones) : 0));
  });
const lunarTopic =
  /生肖|属相|属什么|什么年|哪个年|农历|阴历|春节|大年初一|干支|[鼠牛虎兔龙蛇马羊猴鸡狗猪]年|[甲乙丙丁戊己庚辛壬癸][子丑寅卯辰巳午未申酉戌亥]年/;
const yearIn = (text: string) => digits(text).match(/(?<!\d)(19\d\d|20\d\d|2100)(?!\d)/)?.[1];
const zodiac = (date: Lunar) => `${date.getYearInGanZhi()}${date.getYearShengXiao()}年`;

export function calendarFact(input: string, now: Date) {
  const text = monthDay(digits(input));
  if (!lunarTopic.test(text)) return;
  const year = yearIn(text);
  if (!year && /\d{4}/.test(text)) return;
  let y = year
    ? Number(year)
    : now.getFullYear() + (text.includes('明年') ? 1 : text.includes('去年') ? -1 : 0);
  const animal = text.match(/([鼠牛虎兔龙蛇马羊猴鸡狗猪])年/)?.[1];
  const day =
    text.match(/(\d{1,2})月(\d{1,2})(?:日|号|\b)/) ?? text.match(/\d{4}[-/](\d{1,2})[-/](\d{1,2})\b/);
  const relative = text.match(/昨天|今天|明天|今日|现在/)?.[0];
  if (day || relative) {
    const at = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() + (relative === '明天' ? 1 : relative === '昨天' ? -1 : 0),
    );
    if (!year && !day) y = at.getFullYear();
    const m = day ? Number(day[1]) : at.getMonth() + 1;
    const d = day ? Number(day[2]) : at.getDate();
    const check = new Date(y, m - 1, d);
    if (check.getMonth() !== m - 1 || check.getDate() !== d) return;
    const date = Solar.fromYmd(y, m, d).getLunar();
    return `${y}年${m}月${d}日是农历${zodiac(date)}${date.getMonthInChinese()}月${date.getDayInChinese()}。`;
  }
  if (!year && animal && !/今年|明年|去年/.test(text) && /下个|下一个|贺年|新年|拜年|海报|贺卡/.test(text)) {
    if (/下个|下一个/.test(text) && Lunar.fromYmd(y, 1, 1).getSolar().toYmd() <= Solar.fromDate(now).toYmd())
      y++;
    while (Lunar.fromYmd(y, 1, 1).getYearShengXiao() !== animal) y++;
  }
  const first = Lunar.fromYmd(y, 1, 1);
  const solar = first.getSolar();
  return `按农历，${y}年${solar.getMonth()}月${solar.getDay()}日春节开始是${zodiac(first)}，此前仍是${zodiac(Lunar.fromYmd(y - 1, 1, 1))}。`;
}

export const complexRequest = (text: string) =>
  /深度(?:分析|研究|推理)|详细(?:规划|比较|分析)|对比分析|制定.{0,18}(?:方案|计划)|综合评估|多步推理|深入研究/.test(
    text,
  );
const challenge =
  /不对[啊吧呀呢吗？?，。！!\s]*$|不准确|答错|说错|搞错|有误|错了|确定吗|真的吗|靠谱吗|再(?:查|核实|确认|验证)|怎么会|难道|不是.{1,30}(?:吗|么|嘛|[?？])/;
const explicitSearch =
  /搜(?:一下|下|一搜|索|搜)|联网|(?:上网|在线|网上)(?:查|搜|核实)|查一下|查一查|查查|再查|web\s*search|search (?:the )?web/i;
const timeSensitive =
  /天气|气温|降雨|空气质量|(?:最新|今天|今日|现在|实时|当前).{0,16}(?:新闻|价格|报价|汇率|行情|股价|比分|油价|金价)|实时资讯/;
const createImage =
  /(?:生成|制作|设计|做|绘制|画|创作|出一张|来一张|给我一张).{0,90}(?:图[像片]?|海报|壁纸|贺卡|头像|插画|封面|照片|绘本|漫画)|(?:帮我|给我|请)画|画(?:一|个|只|幅|张)|生图|文生图|(?:draw|generate|create) (?:me )?(?:an? )?(?:image|picture|poster|photo|illustration)/i;
const notImage =
  /提示词|提示语|不要.{0,15}(?:生成|画|做图|生图)|别(?:画|生图|生成)|不用(?:画|生图|生成)|如何|教程|怎么(?:画|做|生图)|(?:介绍|配置|接入|支持|有哪些).{0,12}生图|(?:能|可以|会)(?:不能|否)?.{0,8}(?:生图|画图)[吗么？?]*$|流程图|图表|统计图|思维导图|地图|示意图|SVG|prompt only/i;

export function planGrounding(input: string, history: AgentTask[], now: Date) {
  const previous = history[0];
  const disputed =
    !!previous && !previous.image && challenge.test(input) && !/我说错|我说的是|我指的是|改成/.test(input);
  const localOnly =
    /本地|本机|我的(?:电脑|文档|资料|日程)|目录|文件|文件夹|桌面|窗口|记事本|剪贴板|待办|密码|密钥|身份证|手机号|令牌|现在几点|当前时间|[A-Za-z]:\\|https?:\/\//i.test(
      input,
    );
  const noWeb =
    localOnly ||
    /(?:不(?:要|需(?:要)?|用|许|必|准)|禁止|别|无需).{0,5}(?:联网|上网|搜|查)|离线回答|do not search/i.test(
      input,
    );
  const web =
    !noWeb &&
    explicitSearch.test(input) &&
    !/(?:能|可以|会|支持)(?:否|不能)?(?:联网|搜索)(?:吗|么|[?？])/.test(input);
  const image =
    (createImage.test(input) || (!!previous?.image && /再来一张|重新生成/.test(input))) &&
    !notImage.test(input);
  const vague =
    /^(?:请|你|帮我|那|这个|这|我觉得|再|去|说的|不对|确定|真的|有误|错了|答错了|吗|吧|呢|啊|呀|一下|查|搜索?|联网|上网|网上|核实|确认|验证|[，。！？,.!?\s])+$/u.test(
      input,
    );
  const contextual = (disputed || web) && vague && previous;
  const weatherFollow =
    previous?.evidence === 'search' &&
    /天气|气温|降雨/.test(previous.instruction) &&
    /^(那|那么)?(今天|明天|后天|大后天|周末)(呢|怎么样)?[？?。]*$/.test(input);
  const nextYear =
    previous?.references?.includes('本地农历 · lunar-typescript') &&
    /^(那|那么)?\d{4}年?(呢|怎么样)?[？?。]*$/.test(digits(input));
  const subject = contextual ? previous.instruction : nextYear ? `${input} 生肖` : input;
  const calendar = calendarFact(subject, now);
  const calendarOnly =
    !!calendar &&
    !image &&
    !!(yearIn(subject) || /今天|今日|昨天|明天|今年|明年|去年|现在|下个|下一个/.test(subject)) &&
    !/写|做|画|设计|生成|创作|祝福|为什么|由来|习俗|假期|放假|天气|提醒|安排|文件|价格|计算|对比|分别|还有|农历转|资料|讲|介绍|多少天|星期|周几|节日|文案|图|在历史|有什么|哪些|英文|翻译/.test(
      subject,
    ) &&
    (digits(subject).match(/\d{4}/g)?.length ?? 0) <= 1;
  const live = timeSensitive.test(input) && !/故事|诗|作文|翻译|文案|提醒|小说/.test(input);
  const needSearch = web || weatherFollow || (!calendarOnly && (disputed || (live && !localOnly)) && !image);
  // Do not silently turn an old private utterance or the assistant's guess into a web query.
  const query = calendarOnly
    ? `${yearIn(calendar) ?? now.getFullYear()}年 农历 春节 生肖 公历对照表`
    : weatherFollow
      ? `${input} ${previous.instruction.replace(/今天|明天|大?后天|周末/g, '')}`.slice(0, 512)
      : digits(subject).trim().slice(0, 512);
  return {
    disputed,
    calendar,
    calendarOnly,
    image,
    noWeb,
    needSearch,
    query,
    confirmQuery: (!!contextual && !calendarOnly) || !!weatherFollow,
    missingQuery: vague && !previous && web,
    backchannel:
      !!previous && /^[嗯唔呃]+[。！!，,\s]*$/.test(input) && !/[？?]\s*$/.test(previous.result ?? ''),
  };
}
