/**
 * 解析引擎：把"听力卷纯文本"解析成"段落树"（不依赖大模型，纯规则 + 正则，可测）。
 *
 * 输入：extract_docx_text 产出的纯文本（一行一句/一行一标注）
 * 输出：VolumeTree = { volumeTitle?, sections: [Section] }
 *
 * 题型识别（行级特征）：
 *   大题标题行：^([一二三四五六七八九十]+)、\s*听(句子|单词|对话|长对话|短文)
 *   听句子/单词：编号行 `1.` + 英文句
 *   听对话/长对话：行首 M:/W:/人名 + 英文
 *   听短文：连续英文正文行（无 M/W 编号）
 *
 * 音色分配：M→male, W→female, 人名→NAME_GENDER 表（未命中 → unknown, 标红待你标注）
 * 读法（读法标签）挂在每个 section：
 *   句子/单词：每句 男→2s→女→叮咚→5s
 *   对话/长对话：按标注分声, 读 2 遍(间隔 2s), 题间叮咚
 *   短文：整段 男→2s→女
 */

const NAME_GENDER = {
  // 男
  mike: 'male', tom: 'male', binbin: 'male', peter: 'male', john: 'male', david: 'male', sam: 'male', mike: 'male',
  // 女
  linda: 'female', jane: 'female', may: 'female', annie: 'female', sarah: 'female', lisa: 'female', amy: 'female',
};

// 大题类型
const SECTION_TYPES = {
  '听句子': 'sentences',
  '听单词': 'sentences',
  '听对话': 'dialogue',
  '听长对话': 'longdialogue',
  '听短文': 'shorttext',
};

const HEADING_RE = /^([一二三四五六七八九十]+)、\s*听\s*([^\s。．.,，]*)/;
const LINE_TAG_RE = /^(\s*)(M|W|[A-Za-z]+)\s*[:：]\s*(.+)$/;

function isEnglish(text) {
  return /[A-Za-z]{2,}/.test(text);
}

/** 解析单行：返回 { tag?, gender?, text } 或纯文本 */
function parseLine(raw) {
  const line = raw.trim();
  if (!line) return null;
  const m = line.match(LINE_TAG_RE);
  if (m && isEnglish(m[3])) {
    const tag = m[2];
    let gender;
    if (tag === 'M') gender = 'male';
    else if (tag === 'W') gender = 'female';
    else gender = NAME_GENDER[tag.toLowerCase()] || 'unknown'; // 人名
    return { tag, gender, text: m[3].trim() };
  }
  return { tag: null, gender: null, text: line };
}

/** 解析整卷 */
function parseVolume(text, options = {}) {
  const { volumeTitle } = options;
  const lines = text.replace(/\r\n/g, '\n').split('\n').map((l) => l.trim()).filter(Boolean);

  const sections = [];
  let cur = null;
  let unknownNames = new Set();
  let volumeTitleOut = options.volumeTitle || '';

  const newSection = (type, headingText, stem) => {
    cur = {
      type,
      heading: headingText,
      stem: stem || '',
      items: [],       // 句子/单词 题
      dialogues: [],   // 对话 组
      paragraphs: [],  // 短文 正文句
      rawLines: [],
      warnings: [],
    };
    sections.push(cur);
  };

  for (const raw of lines) {
    const hm = raw.match(HEADING_RE);
    if (hm) {
      const typeKey = SECTION_TYPES[hm[2]] || guessTypeFromText(hm[0]);
      newSection(typeKey, raw, '');
      continue;
    }

    // 卷级大标题（非"一、二、…"行，且不含英文 → 记为 volumeTitle）
    if (!cur && !isEnglish(raw) && !/^[\d\.、]+$/.test(raw)) {
      if (!volumeTitleOut) volumeTitleOut = raw;
      continue;
    }

    // 题干指令行（"每个句子读两遍" 等）—— 紧跟大题标题，归入 stem
    if (cur && /读两遍|读一遍|排序|选择|完成信息卡|选择正确的选项/.test(raw) && !isEnglish(raw)) {
      cur.stem = cur.stem ? cur.stem + ' ' + raw : raw;
      continue;
    }

    const parsed = parseLine(raw);
    if (!parsed) continue;

    if (!cur) {
      // 还没遇到大题标题，遇到内容行就临时建一个"听句子"大题兜底
      newSection('sentences', '', '');
    }

    cur.rawLines.push(raw);

    if (cur.type === 'sentences') {
      // 句子/单词：按编号或纯英文句
      const numMatch = raw.match(/^(\d+)[\.、]\s*(.+)$/);
      const sentenceText = numMatch ? numMatch[2] : parsed.text;
      cur.items.push({
        id: (numMatch ? numMatch[1] : String(cur.items.length + 1)),
        text: sentenceText,
        readRule: 'male-2s-female-ding-5s',
        genderOverride: null, // 前端可点改
      });
    } else if (cur.type === 'dialogue' || cur.type === 'longdialogue') {
      // 对话：按 M/W/人名 分组，遇到空行或新题号切换
      if (parsed.tag) {
        const group = cur.dialogues[cur.dialogues.length - 1];
        // 简单策略：每个连续 M/W 块算一组（这里按"换一组"标记：当再次出现 M 且上一组已含完整问答时开新组）
        if (!group || group.lines.length >= 2) {
          cur.dialogues.push({ lines: [], roundCount: 2 });
        }
        const g = cur.dialogues[cur.dialogues.length - 1];
        g.lines.push({ tag: parsed.tag, gender: parsed.gender, text: parsed.text });
        if (parsed.gender === 'unknown') {
          unknownNames.add(parsed.tag);
          cur.warnings.push(`未识别人名「${parsed.tag}」，默认男声，请在界面标注`);
        }
      }
    } else if (cur.type === 'shorttext') {
      cur.paragraphs.push(parsed.text);
    }
  }

  // 给短文套读法
  for (const s of sections) {
    if (s.type === 'shorttext') s.readRule = 'whole-male-2s-female';
  }

  return {
    volumeTitle: volumeTitleOut,
    sections,
    unknownNames: [...unknownNames],
  };
}

function guessTypeFromText(headingRaw) {
  if (/短文/.test(headingRaw)) return 'shorttext';
  if (/长对话/.test(headingRaw)) return 'longdialogue';
  if (/对话/.test(headingRaw)) return 'dialogue';
  return 'sentences';
}

module.exports = { parseVolume, NAME_GENDER, SECTION_TYPES, parseLine, isEnglish };
