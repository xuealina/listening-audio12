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
  mike: 'male', tom: 'male', binbin: 'male', peter: 'male', john: 'male', david: 'male', sam: 'male',
  leo: 'male', bob: 'male', dave: 'male', mike: 'male',
  // 女
  linda: 'female', jane: 'female', may: 'female', annie: 'female', sarah: 'female', lisa: 'female', amy: 'female',
  lily: 'female', anna: 'female', mum: 'female', mom: 'female', mary: 'female', jenny: 'female',
};

// 大题类型
// "听录音"：标题写"听录音…"（如"三、听录音，用数字一至五给下列图片排序"），
// 正文是编号独立句子 → 归"听句子"读法（按题号拆分，每题 Number N + 叮咚 + 男→2s→女 + 5s），
// 否则会被"误判纠正"逻辑误判为听短文（整段读、无叮咚、无 Number N）。
const SECTION_TYPES = {
  '听句子': 'sentences',
  '听单词': 'sentences',
  '听录音': 'sentences',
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
      // 混合题型：编号行后若跟 M:/W:/人名: 标签 → 该编号是对话组，收进 cur.dialogues
      const numMatch = raw.match(/^(\d+)[\.、]\s*(.+)$/);
      let content = numMatch ? numMatch[2] : parsed.text;

      // 判断 content 是否以 M:/W:/人名: 开头（即这一编号小题是对话）
      const tagProbe = content.match(/^(M|W|[A-Za-z]+)\s*[:：]\s*(.+)$/);
      if (numMatch && tagProbe) {
        // 对话组：编号 = 题号，首行标签
        const gid = numMatch[1];
        const g = cur.dialogues[cur.dialogues.length - 1];
        if (!g || g.id !== gid) {
          cur.dialogues.push({ id: gid, lines: [], roundCount: 2 });
          const gg = cur.dialogues[cur.dialogues.length - 1];
          gg.lines.push({ tag: tagProbe[1], gender: tagProbe[1] === 'M' ? 'male' : tagProbe[1] === 'W' ? 'female' : (NAME_GENDER[tagProbe[1].toLowerCase()] || 'unknown'), text: tagProbe[2].trim() });
        }
      } else if (!numMatch && parsed.tag) {
        // 未编号的 M:/W:/人名 行 → 归入最近的对话组
        const g = cur.dialogues[cur.dialogues.length - 1];
        if (g) {
          g.lines.push({ tag: parsed.tag, gender: parsed.gender, text: parsed.text });
        } else {
          // 兜底：没有编号却出现标签，自建一组
          cur.dialogues.push({ id: String(cur.dialogues.length + 1), lines: [{ tag: parsed.tag, gender: parsed.gender, text: parsed.text }], roundCount: 2 });
        }
      } else {
        // 普通句子/单词
        const sentenceText = numMatch ? numMatch[2] : parsed.text;
        cur.items.push({
          id: (numMatch ? numMatch[1] : String(cur.items.length + 1)),
          text: sentenceText,
          readRule: 'male-2s-female-ding-5s',
          genderOverride: null,
        });
      }
    } else if (cur.type === 'dialogue' || cur.type === 'longdialogue') {
      // 对话分组：
      //  - 遇到"听第 N 段/组对话…完成 X 至 Y 小题"这类**中文分指令行** → 开新组，
      //    并把整行中文指令存为该组 stem（TTS 时用中文声读出），实现"段分开 + 读指令"
      //  - 其它连续 M/W/人名 行归入当前组
      const segMarker = raw.match(/^(听第\s*([一二三四五六七八九十\d]+)\s*[段组]|第\s*([一二三四五六七八九十\d]+)\s*[段组])\s*/);
      if (segMarker) {
        const grpNo = segMarker[2] || segMarker[3]; // 中文或阿拉伯数字
        // 把整行中文指令（含"完成X至Y小题"）存为该组 stem
        const instr = raw.trim();
        cur.dialogues.push({ id: grpNo, lines: [], roundCount: 2, stem: instr });
        continue; // 这行是纯中文指令，不作为对话行
      }
      const numMarker = raw.match(/^(\d+)[\.、]\s*(.*)$/);
      if (numMarker) {
        // 有编号行：创建新组，把编号后的内容（M:/W:/英文）加入该组
        const gid = numMarker[1];
        const rest = numMarker[2].trim();
        cur.dialogues.push({ id: gid, lines: [], roundCount: 2, stem: '' });
        const g = cur.dialogues[cur.dialogues.length - 1];
        if (rest) {
          const tagMatch = rest.match(/^(M|W|[A-Za-z]+)\s*[:：]\s*(.+)$/);
          if (tagMatch) {
            const tag = tagMatch[1];
            const gender = tag === 'M' ? 'male' : tag === 'W' ? 'female' : (NAME_GENDER[tag.toLowerCase()] || 'unknown');
            g.lines.push({ tag, gender, text: tagMatch[2].trim() });
          } else if (isEnglish(rest)) {
            g.lines.push({ tag: null, gender: null, text: rest });
          }
        }
        continue;
      }
      // 无编号行：归入最近的对话组
      if (parsed.tag) {
        let g = cur.dialogues[cur.dialogues.length - 1];
        if (!g) {
          g = { id: String(cur.dialogues.length + 1), lines: [], roundCount: 2, stem: '' };
          cur.dialogues.push(g);
        }
        g.lines.push({ tag: parsed.tag, gender: parsed.gender, text: parsed.text });
        if (parsed.gender === 'unknown') {
          unknownNames.add(parsed.tag);
          cur.warnings.push(`未识别人名「${parsed.tag}」，默认男声，请在界面标注`);
        }
      } else if (raw.trim() && isEnglish(raw)) {
        let g = cur.dialogues[cur.dialogues.length - 1];
        if (!g) {
          g = { id: String(cur.dialogues.length + 1), lines: [], roundCount: 2, stem: '' };
          cur.dialogues.push(g);
        }
        g.lines.push({ tag: null, gender: null, text: raw.trim() });
      }
    } else if (cur.type === 'shorttext') {
      // 短文：行首 M:/W:/人名 标注 → 该段用该角色音色读两遍（同音色）；无标注 → 男→2s→女
      if (parsed.tag) {
        cur.paragraphs.push({
          tag: parsed.tag,
          gender: parsed.gender,
          text: parsed.text,
          voiceIndex: null, // 后处理时按 section 内性别顺序分配
        });
      } else {
        cur.paragraphs.push({ tag: null, gender: null, text: parsed.text, voiceIndex: null });
      }
    }
  }

  // 把"编号连续篇章 / 无编号连续英文正文"误判为 sentences 的，重新归为 shorttext（短文直接读，不加叮咚/题号）
  for (const s of sections) {
    if (s.type !== 'sentences') continue;
    const items = s.items || [];
    const hasDialogue = (s.dialogues || []).length > 0;
    if (items.length === 0 || hasDialogue) continue;
    // 判据（优先级从高到低）：
    // 1. 大题标题含"句子/单词/录音" → 这是听句子/听单词/听录音题，强制保留 sentences（不判短文）
    // 2. 大题标题含"短文" → 整节就是听短文，直接判 shorttext
    // 3. 无编号的连续英文正文（每个 item 含英文、≥3词）→ 短文直接读
    // 4. 有编号时，每个 item 是"带句末标点的完整句"（≥1个）才判短文；纯单词（无句号）保留为听单词
    const headingHasShort = /短文/.test(s.heading || '');
    const headingHasSent = /句子|单词|录音/.test(s.heading || '');
    if (headingHasSent && !headingHasShort) continue; // 标题明确是句子/单词/录音题，保留 sentences
    const numCount = ((s.rawLines || []).join('\n').match(/\d+\s*[\.、]/g) || []).length;
    const hasNum = numCount > 0;
    const isPassage =
      numCount <= items.length &&
      items.every((it) => {
        const t = it.text.trim();
        if (!/[A-Za-z]{2,}/.test(t)) return false;
        if (t.split(/\s+/).length < 3) return false;
        if (headingHasShort) return true;            // 标题写了"短文"，直接认
        if (hasNum) {
          const sentCount = (t.match(/[\.!?]+\s*$/g) || []).length;
          return sentCount >= 1;                     // 有编号：行尾是完整句才判短文，纯单词保留
        }
        return true;                                  // 无编号：连续正文直接判短文
      });
    if (isPassage) {
      s.type = 'shorttext';
      s.readRule = 'whole-male-2s-female';
      // 正文去掉 "N." 编号前缀（若有），整篇直接读
      s.paragraphs = items.map((it) => ({
        tag: null,
        gender: null,
        text: it.text.replace(/^\d+[\.、]\s*/, ''),
        voiceIndex: null,
      }));
      s.items = [];
      s.dialogues = [];
      s.warnings.push('该大题判定为"听短文"（连续英文篇章），按短文直接读，不加叮咚/题号');
    }
  }

  // 给短文套读法 + 分配 voiceIndex
  for (const s of sections) {
    if (s.type === 'shorttext') {
      s.readRule = 'whole-male-2s-female';
      const maleOrder = [];
      const femaleOrder = [];
      for (const p of s.paragraphs) {
        if (p.tag && p.gender === 'male') {
          const key = p.tag.toLowerCase();
          if (!maleOrder.includes(key)) maleOrder.push(key);
          p.voiceIndex = maleOrder.indexOf(key);
        } else if (p.tag && p.gender === 'female') {
          const key = p.tag.toLowerCase();
          if (!femaleOrder.includes(key)) femaleOrder.push(key);
          p.voiceIndex = femaleOrder.indexOf(key);
        }
      }
    }
  }

  // 给对话行分配 voiceIndex（同一 section 内按性别首次出现顺序 0,1,2...）
  for (const s of sections) {
    const maleOrder = [];  // 该 section 内 male 角色出现顺序
    const femaleOrder = []; // 该 section 内 female 角色出现顺序
    for (const grp of (s.dialogues || [])) {
      for (const line of grp.lines) {
        const gender = line.gender || 'unknown';
        const key = line.tag ? line.tag.toLowerCase() : null;
        if (gender === 'male') {
          if (key && !maleOrder.includes(key)) maleOrder.push(key);
          line.voiceIndex = key ? maleOrder.indexOf(key) : 0;
        } else if (gender === 'female') {
          if (key && !femaleOrder.includes(key)) femaleOrder.push(key);
          line.voiceIndex = key ? femaleOrder.indexOf(key) : 0;
        } else {
          line.voiceIndex = 0;
        }
      }
    }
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
  // "听录音"：正文是编号独立句子（如"听录音，用数字一至五给下列图片排序"）→ 听句子读法
  if (/录音/.test(headingRaw)) return 'sentences';
  return 'sentences';
}

// 题型修正：题干下方正文没有任何序号 "N." 时，
// 对话（dialogue/longdialogue）与短文（shorttext）的正文不加"叮咚音效+number one"。
// 仅影响这两类题型，听句子/单词的编号读法保持不变。
function hasNumberedBodyLines(text) {
  const NUM_RE = /^\d+\s*[\.、]/;
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n').map((l) => l.trim());
  let inHeading = false;
  const bodyLines = [];
  for (const raw of lines) {
    if (!raw) continue;
    if (HEADING_RE.test(raw)) { inHeading = true; continue; }
    if (!inHeading) continue; // 卷级大标题等不算正文
    if (/^(听第\s*[一二三四五六七八九十\d]+\s*[段组]|第\s*[一二三四五六七八九十\d]+\s*[段组])/.test(raw)) continue;
    if (!isEnglish(raw) && !/^(M|W|[A-Za-z]+)\s*[:：]/.test(raw)) continue; // 纯中文题干指令行
    bodyLines.push(raw);
  }
  return bodyLines.some((l) => NUM_RE.test(l));
}

module.exports = {
  parseVolume,
  NAME_GENDER,
  SECTION_TYPES,
  parseLine,
  isEnglish,
  hasNumberedBodyLines,
};
