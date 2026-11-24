/**
 * 纯静态听力音频预览/指令生成器
 * - 浏览器端解析（无后端）
 * - 支持上传 docx/txt 或粘贴文本
 * - 生成"拼接指令" JSON + 人类可读的时间线
 * - 可下载指令文件给桌面版一键生成真实音频
 * - 音效素材本地加载（sfx1/ding/sfx2），可试听"叮咚"节奏
 */

const MALE_VOICE = 'en-GB-RyanNeural';
const FEMALE_VOICE = 'en-GB-SoniaNeural';
const ZH_VOICE = 'zh-CN-XiaoxiaoNeural';

const sfx = {
  sfx1: 'sfx1-provided.mp3',
  sfx2: 'sfx2-provided.mp3',
  ding: 'ding-provided.mp3',
};

let TREE = null;

const $ = (id) => document.getElementById(id);
function status(msg) { $('status').textContent = msg; }
function esc(s) { return (s || '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }

// ---------- 文件上传 → 提取文本 ----------
$('file').onchange = () => {
  if (!fileEl.files[0]) return;
  $('btn-parse').disabled = false;
};
$('btn-parse').onclick = extractAndParse;
$('btn-parse-text').onclick = parsePasted;
$('btn-gen').onclick = generate;

async function extractAndParse() {
  status('读取文件中…');
  const f = $('file').files[0];
  const ext = f.name.split('.').pop().toLowerCase();
  let text;
  if (ext === 'txt' || ext === 'md' || ext === 'html') {
    text = await f.text();
    if (ext === 'html') text = text.replace(/<[^>]+>/g, '\n');
  } else if (ext === 'docx' || ext === 'doc') {
    // 浏览器内无法直接解析 docx（需要 zip+XML）
    status('⚠ 浏览器端暂不支持 docx，请另存为 txt 后上传，或直接粘贴文本');
    return;
  } else {
    status('⚠ 只支持 .txt / .md / .html / .docx(需另存为 txt)');
    return;
  }
  $('text').value = text;
  await parsePasted();
}

async function parsePasted() {
  status('解析中…');
  const text = $('text').value;
  const tree = parseVolume(text, { volumeTitle: $('vtitle').value });
  TREE = tree;
  $('vtitle').value = tree.volumeTitle || '';
  render(tree);
  status(`解析完成：${tree.sections.length} 个大题。`);
}

function render(tree) {
  const root = $('tree');
  root.innerHTML = '';
  if (tree.volumeTitle) root.innerHTML += `<div class="muted">卷级标题：<b style="color:#e6edf3">${esc(tree.volumeTitle)}</b>（音效1 → 读1遍）</div>`;
  tree.sections.forEach((sec) => {
    const d = document.createElement('div');
    d.className = 'sec';
    let h = `<h3>${esc(sec.heading)}</h3>`;
    if (sec.stem) h += `<div class="stem">题干指令（1遍）：${esc(sec.stem)}</div>`;
    d.innerHTML = h;

    if (sec.type === 'sentences') {
      const all = [];
      sec.items.forEach(it => all.push({ id: it.id, kind: 'sent', obj: it, rule: '男→2s→女→叮咚→5s' }));
      (sec.dialogues || []).forEach(grp => all.push({ id: grp.id, kind: 'dlg', obj: grp, rule: '整段读2遍' }));
      all.sort((a, b) => { const na = parseInt(a.id), nb = parseInt(b.id); return (isNaN(na) ? 999 : na) - (isNaN(nb) ? 999 : nb); });
      all.forEach(x => {
        if (x.kind === 'sent') d.appendChild(lineNode(x.obj, x.rule));
        else {
          const g = document.createElement('div'); g.className = 'line-group';
          const num = document.createElement('span'); num.className = 'num'; num.textContent = x.id + '.';
          const rule = document.createElement('span'); rule.className = 'rule'; rule.textContent = ' 对话（读2遍）：';
          g.appendChild(num); g.appendChild(rule);
          x.obj.lines.forEach(l => g.appendChild(lineNode(l, '')));
          d.appendChild(g);
        }
      });
    } else if (sec.type === 'dialogue' || sec.type === 'longdialogue') {
      sec.dialogues.forEach((grp, gi) => {
        const g = document.createElement('div');
        g.innerHTML = `<div class="rule">对话${gi + 1}（读${grp.roundCount}遍，间隔2s）：</div>`;
        grp.lines.forEach(l => g.appendChild(lineNode(l, '')));
        d.appendChild(g);
      });
    } else if (sec.type === 'shorttext') {
      sec.paragraphs.forEach(p => {
        const tag = p.tag ? p.tag + ': ' : '';
        const rule = p.tag ? `整段 ${p.tag} 同音色读2遍` : '整段 男→2s→女';
        const n = { text: tag + p.text, gender: p.gender || 'male', tag: p.tag };
        d.appendChild(lineNode(n, rule));
      });
    }
    sec.warnings.forEach(w => { const x = document.createElement('div'); x.className = 'warn'; x.textContent = '⚠ ' + w; d.appendChild(x); });
    root.appendChild(d);
  });
  if (tree.unknownNames && tree.unknownNames.length) {
    const x = document.createElement('div'); x.className = 'warn';
    x.textContent = '未识别人名（默认男声）：' + tree.unknownNames.join('、');
    root.appendChild(x);
  }
}

function lineNode(line, rule) {
  const div = document.createElement('div');
  div.className = 'line';
  if (line.id) { const n = document.createElement('span'); n.className = 'num'; n.textContent = line.id + '.'; div.appendChild(n); }
  const tag = document.createElement('span');
  tag.className = 'tag ' + (line.gender === 'unknown' ? 'unknown' : line.gender);
  tag.textContent = line.tag || '—';
  div.appendChild(tag);
  const t = document.createElement('span'); t.textContent = line.text; div.appendChild(t);
  if (rule) { const r = document.createElement('span'); r.className = 'rule'; r.textContent = rule; div.appendChild(r); }
  div.appendChild(document.createTextNode(' '));
  return div;
}

// ---------- 生成拼接指令 ----------
async function generate() {
  if (!TREE) { status('先解析'); return; }
  status('生成拼接指令…');
  const plan = buildPlan(TREE, sfx);
  const payload = {
    volumeTitle: TREE.volumeTitle,
    closing: $('closing').value || '听力部分到此结束',
    sfx,
    plan,
  };
  // 下载 JSON 指令（桌面版可读取后一键生成真实音频）
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = (TREE.volumeTitle || 'listening') + '-plan.json';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);

  // 时间线预览
  const box = $('audio');
  box.innerHTML = '';
  const pre = document.createElement('pre');
  pre.className = 'muted';
  pre.style.maxHeight = '200px'; pre.style.overflow = 'auto';
  pre.textContent = JSON.stringify(plan, null, 2).slice(0, 2000) + '…';
  box.appendChild(pre);

  // 叮咚节奏试听（仅音效段）
  const btn = document.createElement('button');
  btn.textContent = '🔔 试听叮咚节奏（仅音效，不含英文朗读）';
  btn.style.marginTop = '8px';
  btn.onclick = () => playRhythm(plan);
  box.appendChild(btn);

  status(`指令已下载：${(TREE.volumeTitle || 'listening') + '-plan.json'}（共 ${plan.length} 段）`);
}

function buildPlan(tree, sfx) {
  const plan = [];
  let seq = 0;
  // 音效1 + 卷级标题
  plan.push({ rel: sfx.sfx1, kind: 'sfx', label: '音效1' });
  if (tree.volumeTitle) {
    seq += 1;
    plan.push({ rel: `${String(seq).padStart(3, '0')}-voltitle.mp3`, kind: 'zh', text: tree.volumeTitle, label: '卷级标题' });
    plan.push({ rel: '_sil500.wav', kind: 'silence', ms: 500 });
  }
  tree.sections.forEach((sec, si) => {
    // 大题标题
    seq += 1;
    plan.push({ rel: `${String(seq).padStart(3, '0')}-head-${si}.mp3`, kind: 'zh', text: sec.heading, label: '大题标题' });
    plan.push({ rel: '_sil500.wav', kind: 'silence', ms: 500 });
    if (sec.stem) {
      seq += 1;
      plan.push({ rel: `${String(seq).padStart(3, '0')}-stem-${si}.mp3`, kind: 'zh', text: sec.stem, label: '题干指令' });
    }

    if (sec.type === 'sentences') {
      const subs = [];
      for (const it of (sec.items || [])) subs.push({ no: it.id, kind: 'sent', data: it });
      for (const grp of (sec.dialogues || [])) subs.push({ no: grp.id, kind: 'dlg', data: grp });
      subs.sort((a, b) => (parseInt(a.no, 10) || 0) - (parseInt(b.no, 10) || 0));
      for (const sub of subs) {
        plan.push({ rel: sfx.ding, kind: 'sfx', label: '叮咚' });
        seq += 1;
        plan.push({ rel: `${String(seq).padStart(3, '0')}-i${sub.no}-num.mp3`, kind: 'en', text: 'Number ' + numWord(sub.no), label: 'Number ' + numWord(sub.no) });
        plan.push({ rel: '_sil500.wav', kind: 'silence', ms: 500 });
        if (sub.kind === 'sent') {
          seq += 1;
          plan.push({ rel: `${String(seq).padStart(3, '0')}-i${sub.data.id}-m.mp3`, kind: 'en', text: sub.data.text, label: '男声' });
          plan.push({ rel: '_sil2000.wav', kind: 'silence', ms: 2000 });
          seq += 1;
          plan.push({ rel: `${String(seq).padStart(3, '0')}-i${sub.data.id}-f.mp3`, kind: 'en', text: sub.data.text, label: '女声' });
        } else {
          const grp = sub.data;
          for (let round = 0; round < (grp.roundCount || 2); round++) {
            for (const line of grp.lines) {
              seq += 1;
              plan.push({ rel: `${String(seq).padStart(3, '0')}-i${grp.id}r${round}-${line.tag || 'x'}.mp3`, kind: 'en', text: line.text, label: (line.tag || '—') + ' ' + (line.gender || '') });
            }
            if (round === 0) plan.push({ rel: '_sil2000.wav', kind: 'silence', ms: 2000 });
          }
        }
        plan.push({ rel: '_sil5000.wav', kind: 'silence', ms: 5000 });
      }
    } else if (sec.type === 'dialogue' || sec.type === 'longdialogue') {
      sec.dialogues.forEach((grp, gi) => {
        if (grp.stem) {
          seq += 1;
          plan.push({ rel: `${String(seq).padStart(3, '0')}-d${gi}-stem.mp3`, kind: 'zh', text: grp.stem, label: '段指令' });
          plan.push({ rel: '_sil500.wav', kind: 'silence', ms: 500 });
        }
        const rounds = grp.roundCount || 2;
        for (let round = 0; round < rounds; round++) {
          for (const line of grp.lines) {
            seq += 1;
            plan.push({ rel: `${String(seq).padStart(3, '0')}-d${gi}r${round}-${line.tag || 'x'}.mp3`, kind: 'en', text: line.text, label: (line.tag || '—') + ' ' + (line.gender || '') });
          }
          if (round === 0) plan.push({ rel: '_sil2000.wav', kind: 'silence', ms: 2000 });
        }
        if (gi < sec.dialogues.length - 1) {
          plan.push({ rel: sfx.ding, kind: 'sfx', label: '段间叮咚' });
          plan.push({ rel: '_sil5000.wav', kind: 'silence', ms: 5000 });
        } else {
          plan.push({ rel: '_sil500.wav', kind: 'silence', ms: 500 });
        }
      });
    } else if (sec.type === 'shorttext') {
      const tagged = sec.paragraphs.filter(p => p.tag);
      const untagged = sec.paragraphs.filter(p => !p.tag);
      if (untagged.length > 0) {
        const text = untagged.map(p => p.text).join(' ');
        seq += 1;
        plan.push({ rel: `${String(seq).padStart(3, '0')}-st-m.mp3`, kind: 'en', text, label: '整段男声' });
        plan.push({ rel: '_sil2000.wav', kind: 'silence', ms: 2000 });
        seq += 1;
        plan.push({ rel: `${String(seq).padStart(3, '0')}-st-f.mp3`, kind: 'en', text, label: '整段女声' });
      }
      tagged.forEach((p, ti) => {
        for (let round = 0; round < 2; round++) {
          seq += 1;
          plan.push({ rel: `${String(seq).padStart(3, '0')}-st-${(p.tag || '').toLowerCase()}-r${round}.mp3`, kind: 'en', text: p.text, label: p.tag + ' ' + p.gender });
        }
        plan.push({ rel: '_sil2000.wav', kind: 'silence', ms: 2000 });
        if (ti < tagged.length - 1) {
          plan.push({ rel: sfx.ding, kind: 'sfx', label: '段间叮咚' });
          plan.push({ rel: '_sil5000.wav', kind: 'silence', ms: 5000 });
        }
      });
    }
  });
  // 结束语 + 音效2
  const closing = $('closing').value || '听力部分到此结束';
  seq += 1;
  plan.push({ rel: `${String(seq).padStart(3, '0')}-closing.mp3`, kind: 'zh', text: closing, label: '结束语' });
  plan.push({ rel: '_sil500.wav', kind: 'silence', ms: 500 });
  plan.push({ rel: sfx.sfx2, kind: 'sfx', label: '音效2' });
  return plan;
}

function numWord(n) {
  const w = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
  const i = Number(n);
  return (i >= 0 && i < w.length) ? w[i] : n;
}

// ---------- 叮咚节奏试听（仅音效 + 静音） ----------
let audioCtx = null;
async function playRhythm(plan) {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  const cache = {};
  async function loadSfx(name) {
    if (cache[name]) return cache[name];
    const r = await fetch(name);
    const buf = await r.arrayBuffer();
    const audio = await audioCtx.decodeAudioData(buf);
    cache[name] = audio;
    return audio;
  }
  try {
    let t = audioCtx.currentTime + 0.1;
    for (const step of plan) {
      if (step.kind === 'sfx') {
        const buf = await loadSfx(step.rel);
        const src = audioCtx.createBufferSource();
        src.buffer = buf;
        src.connect(audioCtx.destination);
        src.start(t);
        t += buf.duration + 0.1;
      } else if (step.kind === 'silence') {
        t += (step.ms || 0) / 1000;
      } else {
        // en/zh 段：用短静音占位（避免整段试听太长）
        t += 0.3;
      }
    }
  } catch (e) {
    status('试听失败：' + e.message);
  }
}

// 自动播放提示
window.addEventListener('DOMContentLoaded', () => {
  status('粘贴听力文本或上传 .txt 后，点「解析粘贴文本」。');
});
