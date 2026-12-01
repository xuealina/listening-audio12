/**
 * 纯浏览器版 parseVolume —— 把 src/parse.js 的逻辑移植为前端模块
 * 不依赖 Node，可直接在 <script> 里引用
 */
(function (global) {
  const NAME_GENDER = {
    mike: 'male', tom: 'male', binbin: 'male', peter: 'male', john: 'male',
    david: 'male', sam: 'male', leo: 'male', bob: 'male', dave: 'male',
    linda: 'female', jane: 'female', may: 'female', annie: 'female',
    sarah: 'female', lisa: 'female', amy: 'female', lily: 'female',
    anna: 'female', mum: 'female', mom: 'female', mary: 'female', jenny: 'female',
  };
  const SECTION_TYPES = {
    '听句子': 'sentences', '听单词': 'sentences', '听录音': 'sentences',
    '听对话': 'dialogue', '听长对话': 'longdialogue', '听短文': 'shorttext',
  };
  const HEADING_RE = /^([一二三四五六七八九十]+)、\s*听\s*([^\s。．.,，]*)/;
  const LINE_TAG_RE = /^(\s*)(M|W|[A-Za-z]+)\s*[:：]\s*(.+)$/;

  function isEnglish(t) { return /[A-Za-z]{2,}/.test(t); }
  function parseLine(raw) {
    const line = raw.trim();
    if (!line) return null;
    const m = line.match(LINE_TAG_RE);
    if (m && isEnglish(m[3])) {
      const tag = m[2];
      let gender;
      if (tag === 'M') gender = 'male';
      else if (tag === 'W') gender = 'female';
      else gender = NAME_GENDER[tag.toLowerCase()] || 'unknown';
      return { tag, gender, text: m[3].trim() };
    }
    return { tag: null, gender: null, text: line };
  }
  function guessTypeFromText(headingRaw) {
    if (/短文/.test(headingRaw)) return 'shorttext';
    if (/长对话/.test(headingRaw)) return 'longdialogue';
    if (/对话/.test(headingRaw)) return 'dialogue';
    return 'sentences';
  }
  function parseVolume(text, options = {}) {
    const lines = text.replace(/\r\n/g, '\n').split('\n').map(l => l.trim()).filter(Boolean);
    const sections = [];
    let cur = null;
    let unknownNames = new Set();
    let volumeTitleOut = options.volumeTitle || '';
    const newSection = (type, headingText, stem) => {
      cur = { type, heading: headingText, stem: stem || '', items: [], dialogues: [], paragraphs: [], rawLines: [], warnings: [] };
      sections.push(cur);
    };
    for (const raw of lines) {
      const hm = raw.match(HEADING_RE);
      if (hm) {
        const typeKey = SECTION_TYPES[hm[2]] || guessTypeFromText(hm[0]);
        newSection(typeKey, raw, '');
        continue;
      }
      if (!cur && !isEnglish(raw) && !/^[\d\.、]+$/.test(raw)) {
        if (!volumeTitleOut) volumeTitleOut = raw;
        continue;
      }
      if (cur && /读两遍|读一遍|排序|选择|完成信息卡|选择正确的选项/.test(raw) && !isEnglish(raw)) {
        cur.stem = cur.stem ? cur.stem + ' ' + raw : raw;
        continue;
      }
      const parsed = parseLine(raw);
      if (!parsed) continue;
      if (!cur) newSection('sentences', '', '');
      cur.rawLines.push(raw);
      if (cur.type === 'sentences') {
        const numMatch = raw.match(/^(\d+)[\.、]\s*(.+)$/);
        let content = numMatch ? numMatch[2] : parsed.text;
        const tagProbe = content.match(/^(M|W|[A-Za-z]+)\s*[:：]\s*(.+)$/);
        if (numMatch && tagProbe) {
          const gid = numMatch[1];
          const g = cur.dialogues[cur.dialogues.length - 1];
          if (!g || g.id !== gid) {
            cur.dialogues.push({ id: gid, lines: [], roundCount: 2 });
            const gg = cur.dialogues[cur.dialogues.length - 1];
            gg.lines.push({ tag: tagProbe[1], gender: tagProbe[1] === 'M' ? 'male' : tagProbe[1] === 'W' ? 'female' : (NAME_GENDER[tagProbe[1].toLowerCase()] || 'unknown'), text: tagProbe[2].trim() });
          }
        } else if (!numMatch && parsed.tag) {
          const g = cur.dialogues[cur.dialogues.length - 1];
          if (g) g.lines.push({ tag: parsed.tag, gender: parsed.gender, text: parsed.text });
          else cur.dialogues.push({ id: String(cur.dialogues.length + 1), lines: [{ tag: parsed.tag, gender: parsed.gender, text: parsed.text }], roundCount: 2 });
        } else {
          const sentenceText = numMatch ? numMatch[2] : parsed.text;
          cur.items.push({ id: (numMatch ? numMatch[1] : String(cur.items.length + 1)), text: sentenceText, readRule: 'male-2s-female-ding-5s', genderOverride: null });
        }
      } else if (cur.type === 'dialogue' || cur.type === 'longdialogue') {
        const segMarker = raw.match(/^(听第\s*([一二三四五六七八九十\d]+)\s*[段组]|第\s*([一二三四五六七八九十\d]+)\s*[段组])\s*/);
        if (segMarker) {
          const grpNo = segMarker[2] || segMarker[3];
          cur.dialogues.push({ id: grpNo, lines: [], roundCount: 2, stem: raw.trim() });
          continue;
        }
        const numMarker = raw.match(/^(\d+)[\.、]\s*(.*)$/);
        if (numMarker) {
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
        if (parsed.tag) {
          let g = cur.dialogues[cur.dialogues.length - 1];
          if (!g) { g = { id: String(cur.dialogues.length + 1), lines: [], roundCount: 2, stem: '' }; cur.dialogues.push(g); }
          g.lines.push({ tag: parsed.tag, gender: parsed.gender, text: parsed.text });
          if (parsed.gender === 'unknown') {
            unknownNames.add(parsed.tag);
            cur.warnings.push(`未识别人名「${parsed.tag}」，默认男声`);
          }
        } else if (raw.trim() && isEnglish(raw)) {
          let g = cur.dialogues[cur.dialogues.length - 1];
          if (!g) { g = { id: String(cur.dialogues.length + 1), lines: [], roundCount: 2, stem: '' }; cur.dialogues.push(g); }
          g.lines.push({ tag: null, gender: null, text: raw.trim() });
        }
      } else if (cur.type === 'shorttext') {
        if (parsed.tag) cur.paragraphs.push({ tag: parsed.tag, gender: parsed.gender, text: parsed.text, voiceIndex: null });
        else cur.paragraphs.push({ tag: null, gender: null, text: parsed.text, voiceIndex: null });
      }
    }
    // 误判纠正：sentences → shorttext
    for (const s of sections) {
      if (s.type !== 'sentences') continue;
      const items = s.items || [];
      const hasDialogue = (s.dialogues || []).length > 0;
      if (items.length === 0 || hasDialogue) continue;
      const headingHasShort = /短文/.test(s.heading || '');
      const headingHasSent = /句子|单词|录音/.test(s.heading || '');
      if (headingHasSent && !headingHasShort) continue;
      const numCount = ((s.rawLines || []).join('\n').match(/\d+\s*[\.、]/g) || []).length;
      const hasNum = numCount > 0;
      const isPassage = numCount <= items.length && items.every(it => {
        const t = it.text.trim();
        if (!/[A-Za-z]{2,}/.test(t)) return false;
        if (t.split(/\s+/).length < 3) return false;
        if (headingHasShort) return true;
        if (hasNum) { const sentCount = (t.match(/[\.!?]+\s*$/g) || []).length; return sentCount >= 1; }
        return true;
      });
      if (isPassage) {
        s.type = 'shorttext';
        s.readRule = 'whole-male-2s-female';
        s.paragraphs = items.map(it => ({ tag: null, gender: null, text: it.text.replace(/^\d+[\.、]\s*/, ''), voiceIndex: null }));
        s.items = []; s.dialogues = [];
        s.warnings.push('该大题判定为"听短文"，按短文直接读，不加叮咚/题号');
      }
    }
    // 短文 voiceIndex
    for (const s of sections) {
      if (s.type === 'shorttext') {
        s.readRule = 'whole-male-2s-female';
        const maleOrder = [], femaleOrder = [];
        for (const p of s.paragraphs) {
          if (p.tag && p.gender === 'male') { const k = p.tag.toLowerCase(); if (!maleOrder.includes(k)) maleOrder.push(k); p.voiceIndex = maleOrder.indexOf(k); }
          else if (p.tag && p.gender === 'female') { const k = p.tag.toLowerCase(); if (!femaleOrder.includes(k)) femaleOrder.push(k); p.voiceIndex = femaleOrder.indexOf(k); }
        }
      }
    }
    // 对话 voiceIndex
    for (const s of sections) {
      const maleOrder = [], femaleOrder = [];
      for (const grp of (s.dialogues || [])) {
        for (const line of grp.lines) {
          const gender = line.gender || 'unknown';
          const key = line.tag ? line.tag.toLowerCase() : null;
          if (gender === 'male') { if (key && !maleOrder.includes(key)) maleOrder.push(key); line.voiceIndex = key ? maleOrder.indexOf(key) : 0; }
          else if (gender === 'female') { if (key && !femaleOrder.includes(key)) femaleOrder.push(key); line.voiceIndex = key ? femaleOrder.indexOf(key) : 0; }
          else line.voiceIndex = 0;
        }
      }
    }
    return { volumeTitle: volumeTitleOut, sections, unknownNames: [...unknownNames] };
  }
  global.parseVolume = parseVolume;
  global.NAME_GENDER = NAME_GENDER;
})(window);
