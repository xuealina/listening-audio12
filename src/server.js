/**
 * Express 后端：
 *   POST /parse     { text }                      → 段落树
 *   POST /tts       { volume, sfx, ... }          → 增量合成各段 mp3 + 返回清单
 *   POST /concat    { plan, outDir, finalName }   → ffmpeg 拼接
 *   POST /extract   (multipart docx/txt)          → 纯文本
 * 增量合成：按 sha1(文本+音色) 缓存，命中则复用旧 mp3，不重合成。
 */
const express = require('express');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync, execFile } = require('child_process');
const { promisify } = require('util');
const execFileAsync = promisify(execFile);
const { parseVolume, NAME_GENDER } = require('./parse');

const ROOT = path.resolve(__dirname, '..'); // 项目根（src/ 的上一级）
const SFX = path.join(ROOT, 'sfx');
const CACHE = path.join(ROOT, '.tts-cache');   // 增量合成缓存（不入库）
const OUT = path.join(ROOT, 'audio-web');
// edge-tts 用的 python：可用环境变量 TTS_PYTHON 覆盖；默认走 C:\Python314（装好 edge_tts 的绝对路径，避免 PATH 歧义）
const PY = process.env.TTS_PYTHON || 'C:\\Python314\\python.exe';

const MALE_POOL = [
  'en-GB-RyanNeural',   // 0 默认男声（技能规定）
  'en-GB-ThomasNeural', // 1
  'en-US-AndrewNeural', // 2
  'en-US-GuyNeural',    // 3
];
const FEMALE_POOL = [
  'en-GB-SoniaNeural',   // 0 默认女声（技能规定）
  'en-GB-LibbyNeural',   // 1
  'en-GB-MaisieNeural',  // 2
  'en-US-AvaNeural',     // 3
];
const ZH = 'zh-CN-XiaoxiaoNeural';

fs.mkdirSync(CACHE, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(SFX, { recursive: true });

const app = express();
app.use(express.json({ limit: '20mb' }));
const upload = multer({ dest: path.join(ROOT, 'uploads') });
fs.mkdirSync(path.join(ROOT, 'uploads'), { recursive: true });

// 音色解析：voiceIndex 用于同一性别内多个角色的独立音色
function voiceFor(gender, override, voiceIndex) {
  const g = override || gender;
  const idx = Math.max(0, Math.min(voiceIndex || 0, (g === 'male' ? MALE_POOL : FEMALE_POOL).length - 1));
  if (g === 'male') return MALE_POOL[idx];
  if (g === 'female') return FEMALE_POOL[idx];
  return ZH; // 中文/unknown 默认中文声（unknown 前端应已标红）
}

// 题号朗读文本：数字 → "Number one" / "Number two" …
const NUM_WORDS = ['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve'];
function numberWord(n) {
  const idx = Number(n);
  if (idx >= 0 && idx < NUM_WORDS.length) return 'Number ' + NUM_WORDS[idx];
  return 'Number ' + n; // 兜底
}

function cacheKey(text, voice) {
  return crypto.createHash('sha1').update(text + '::' + voice).digest('hex');
}

function sleepSync(ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) { /* block */ }
}

async function sleepAsync(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/** 把中文/任意文本写进临时 UTF-8 文件，用 edge-tts 的 -f 读取，绕开 Windows 控制台码页乱码 */
async function synthText(text, voice, outFile) {
  const tmp = path.join(CACHE, 'src-' + crypto.createHash('md5').update(text + voice).digest('hex') + '.txt');
  fs.mkdirSync(CACHE, { recursive: true });
  fs.writeFileSync(tmp, text, 'utf8');
  try {
    // 异步合成（不阻塞事件循环，避免整卷合成时 /parse 等其它请求卡死）。
    // stdio 用 'pipe' 隔离：服务进程 stdout 常被重定向，pipe 让子进程用干净管道，避免继承导致 edge-tts 写空文件。
    await execFileAsync(PY, ['-m', 'edge_tts', '-v', voice, '-f', tmp, '--write-media', outFile], { timeout: 120000, stdio: 'pipe' });
    if (!fs.existsSync(outFile) || fs.statSync(outFile).size === 0) throw new Error('empty output');
  } finally {
    try { fs.unlinkSync(tmp); } catch (_) {}
  }
}

/** 异步合成（带缓存 + 网络重试）。不再阻塞事件循环，避免整卷串行卡死。 */
async function synthCached(text, voice, outFile) {
  const key = cacheKey(text, voice);
  const cached = path.join(CACHE, key + '.mp3');
  if (fs.existsSync(cached) && fs.statSync(cached).size > 0) {
    fs.copyFileSync(cached, outFile);
    return { reused: true, key };
  }
  // edge-tts 偶发网络 403/限流/超时 → 自动重试（最多 6 次，指数退避 1s→2s→4s→8s→15s，总等待约 30s）
  let lastErr;
  const MAX = 6;
  for (let attempt = 1; attempt <= MAX; attempt++) {
    try {
      await synthText(text, voice, outFile);
      fs.mkdirSync(CACHE, { recursive: true });
      fs.copyFileSync(outFile, cached);
      return { reused: false, key, attempts: attempt };
    } catch (e) {
      lastErr = e;
      if (attempt < MAX) {
        const wait = attempt <= 1 ? 1000 : attempt === 2 ? 2000 : attempt === 3 ? 4000 : attempt === 4 ? 8000 : 15000;
        console.warn(`edge-tts 第${attempt}次失败（${String(e.message).slice(0, 60)}），${wait/1000}s 后重试…`);
        await sleepAsync(wait);
      }
    }
  }
  throw new Error(`edge-tts 重试 ${MAX} 次仍失败: ${String(lastErr).slice(0, 120)}`);
}

/** 简易并发池：把 tasks 以 concurrency 并发度执行，全部完成才返回（按序保留结果） */
async function runPool(items, concurrency, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      results[i] = await fn(items[i], i);
    }
  }
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, worker);
  await Promise.all(workers);
  return results;
}

function silence(ms, outDir, name) {
  const f = path.join(outDir, name);
  if (!fs.existsSync(f) || fs.statSync(f).size === 0) {
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono', '-t', String(ms / 1000), '-c:a', 'pcm_s16le', '-y', f]);
  }
  return name;
}

app.post('/parse', (req, res) => {
  try {
    const text = req.body.text;
    const tree = parseVolume(text, { volumeTitle: req.body.volumeTitle });
    // 大题级：该大题正文是否有 N. 序号（dialogue/longdialogue/shorttext 使用）
    const NUM_RE = /^\d+\s*[\.、]/;
    const isEnglish = (t) => /[A-Za-z]{2,}/.test(t);
    const hasTag = (t) => /^(M|W|[A-Za-z]+)\s*[:：]/.test(t);
    const lines = String(text || '').replace(/\r\n/g, '\n').split('\n').map((l) => l.trim());

    // 按大题分段，逐段判断是否含 N. 编号
    const secEntries = [];
    let curHeading = null;
    let bodyLines = [];
    for (const raw of lines) {
      if (!raw) continue;
      const hm = raw.match(/^([一二三四五六七八九十]+)、\s*听\s*([^\s。．.,，]*)/);
      if (hm) {
        if (curHeading) secEntries.push({ heading: curHeading.heading, bodyLines });
        curHeading = {
          heading: raw,
          type: raw.includes('短文') ? 'shorttext' : raw.includes('长对话') ? 'longdialogue' : raw.includes('对话') ? 'dialogue' : 'sentences'
        };
        bodyLines = [];
        continue;
      }
      if (curHeading && curHeading.type !== 'sentences') {
        if (/^(听第\s*[一二三四五六七八九十\d]+\s*[段组]|第\s*[一二三四五六七八九十\d]+\s*[段组])/.test(raw)) continue;
        if (!isEnglish(raw) && !hasTag(raw)) continue; // 纯中文题干指令行
        bodyLines.push(raw);
      }
    }
    if (curHeading) secEntries.push({ heading: curHeading.heading, bodyLines });

    // 把 noDing 标志挂到对应 section 上
    for (const sec of tree.sections) {
      const match = secEntries.find((e) => e.heading === sec.heading);
      if (match) {
        const hasNum = match.bodyLines.some((l) => NUM_RE.test(l));
        sec.noDing = !hasNum; // 无编号 → noDing=true → 不加叮咚
      }
    }

    res.json({ ok: true, tree });
  } catch (e) {
    res.status(500).json({ ok: false, error: String(e.message || e) });
  }
});

app.post('/extract', upload.single('file'), (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ ok: false, error: 'no file' });
    const ext = path.extname(req.file.originalname).toLowerCase();
    let text = '';
    if (ext === '.docx' || ext === '.doc') {
      const script = process.env.EXTRACT_DOCX || 'C:\\Users\\Administrator\\.dsh\\shared\\tools\\extract_docx_text.py';
      const outTxt = req.file.path + '.txt';
      execFileSync('python', [script, req.file.path, outTxt], { timeout: 60000 });
      text = fs.readFileSync(outTxt, 'utf8');
    } else {
      text = fs.readFileSync(req.file.path, 'utf8');
    }
    res.json({ ok: true, text });
  } catch (e) {
    res.status(500).json({ ok: false, error: String(e) });
  }
});

app.post('/tts', async (req, res) => {
  try {
    const { volume, sfx } = req.body;
    const outDir = path.join(OUT, 'run-' + Date.now());
    fs.mkdirSync(outDir, { recursive: true });
    const plan = [];
    const meta = [];
    const jobs = [];          // 待并发的合成任务
    const synth = (text, voice, outFile) => jobs.push(async () => synthCached(text, voice, outFile));
    let seq = 0;

    // ① 音效1 + 卷级大标题（中文声，1遍）
    const sfx1 = sfx && sfx.sfx1;
    if (sfx1) plan.push({ rel: copyInto(outDir, sfx1, 'sfx1'), kind: 'sfx' });
    else plan.push({ rel: silence(500, outDir, '_s0.wav'), kind: 'silence' });
    if (volume.volumeTitle) {
      seq += 1;
      const f = `${String(seq).padStart(3, '0')}-voltitle.mp3`;
      synth(volume.volumeTitle, ZH, path.join(outDir, f));
      plan.push({ rel: f, kind: 'zh' });
      plan.push({ rel: silence(500, outDir, `_s${seq}a.wav`), kind: 'silence' });
    }

    // ② 各大题
    volume.sections.forEach((sec, si) => {
      // 大题标题（中文声，1遍）—— 前面【无音效1】
      seq += 1;
      const h = `${String(seq).padStart(3, '0')}-head-${si}.mp3`;
      synth(sec.heading, ZH, path.join(outDir, h));
      plan.push({ rel: h, kind: 'zh' });
      plan.push({ rel: silence(500, outDir, `_sh${si}.wav`), kind: 'silence' });
      if (sec.stem) {
        seq += 1;
        const st = `${String(seq).padStart(3, '0')}-stem-${si}.mp3`;
        synth(sec.stem, ZH, path.join(outDir, st));
        plan.push({ rel: st, kind: 'zh' });
      }

      // 每个大题独立判断：该大题正文是否有 N. 序号（由 /parse 端点计算并挂在 sec 上）
      const noDing = sec.type === 'sentences' ? false : !!sec.noDing;
      // sentences 始终加叮咚；dialogue/longdialogue/shorttext 看 sec.noDing

      if (sec.type === 'sentences') {
        // 混合题型：单句小题(items) 与 对话小题(dialogues) 按题号交错处理
        const subs = [];
        for (const it of (sec.items || [])) subs.push({ no: it.id, kind: 'sent', data: it });
        for (const grp of (sec.dialogues || [])) subs.push({ no: grp.id, kind: 'dlg', data: grp });
        subs.sort((a, b) => {
          const na = parseInt(a.no, 10), nb = parseInt(b.no, 10);
          if (!isNaN(na) && !isNaN(nb) && na !== nb) return na - nb;
          return String(a.no).localeCompare(String(b.no));
        });
        for (const sub of subs) {
          // 每个小题号前：叮咚
          if (sfx && sfx.ding) plan.push({ rel: copyInto(outDir, sfx.ding, 'ding'), kind: 'sfx' });
          // 读出题号 "Number N"
          seq += 1;
          const numF = `${String(seq).padStart(3, '0')}-i${sub.no}-num.mp3`;
          synth(numberWord(sub.no), voiceFor('female', null, 0), path.join(outDir, numF));
          plan.push({ rel: numF, kind: 'en' });
          plan.push({ rel: silence(500, outDir, `_sn${seq}.wav`), kind: 'silence' });

          if (sub.kind === 'sent') {
            const it = sub.data;
            // 内容：男→2s→女
            seq += 1;
            const m = `${String(seq).padStart(3, '0')}-i${it.id}-m.mp3`;
            synth(it.text, voiceFor('male', it.genderOverride), path.join(outDir, m));
            plan.push({ rel: m, kind: 'en' });
            plan.push({ rel: silence(2000, outDir, `_sb${seq}.wav`), kind: 'silence' });
            seq += 1;
            const f2 = `${String(seq).padStart(3, '0')}-i${it.id}-f.mp3`;
            synth(it.text, voiceFor('female', it.genderOverride), path.join(outDir, f2));
            plan.push({ rel: f2, kind: 'en' });
          } else {
            // 对话小题：整段按角色音色读两遍（长对话读法）
            const grp = sub.data;
            const rounds = grp.roundCount || 2;
            for (let round = 0; round < rounds; round++) {
              for (const line of grp.lines) {
                seq += 1;
                const f = `${String(seq).padStart(3, '0')}-i${grp.id}r${round}-${line.tag}.mp3`;
                synth(line.text, voiceFor(line.gender, null, line.voiceIndex), path.join(outDir, f));
                plan.push({ rel: f, kind: 'en' });
              }
              if (round === 0) plan.push({ rel: silence(2000, outDir, `_sdi${sub.no}.wav`), kind: 'silence' });
            }
          }
          // 小题结束后 5s 停顿（接下一小题的叮咚 / 下一大题标题）
          plan.push({ rel: silence(5000, outDir, `_sa${sub.no}.wav`), kind: 'silence' });
        }
      } else if (sec.type === 'dialogue' || sec.type === 'longdialogue') {
        // 对话规则：
        //  - 多组（有"听第N段/组"分指令）：每段先读中文指令(stem) → 该段按角色音色读两遍 → 段间叮咚
        //  - 单组无分指令（整段连贯长对话）：整段读两遍，前后中无叮咚
        //  - noDing=true（该大题正文无 N. 序号）→ 段间不加叮咚
        const multiGroup = sec.dialogues.length > 1;
        sec.dialogues.forEach((grp, gi) => {
          // 段前中文指令（"听第一段对话，完成 1 至 2 小题"等）
          if (grp.stem) {
            seq += 1;
            const stf = `${String(seq).padStart(3, '0')}-d${gi}-stem.mp3`;
            synth(grp.stem, ZH, path.join(outDir, stf));
            plan.push({ rel: stf, kind: 'zh' });
            plan.push({ rel: silence(500, outDir, `_sdstem${gi}.wav`), kind: 'silence' });
          }
          const rounds = grp.roundCount || 2;
          for (let round = 0; round < rounds; round++) {
            for (const line of grp.lines) {
              seq += 1;
              const f = `${String(seq).padStart(3, '0')}-d${gi}r${round}-${line.tag}.mp3`;
              synth(line.text, voiceFor(line.gender, line.genderOverride, line.voiceIndex), path.join(outDir, f));
              plan.push({ rel: f, kind: 'en' });
            }
            if (round === 0) plan.push({ rel: silence(2000, outDir, `_sr${si}-${gi}.wav`), kind: 'silence' });
          }
          // 多组：段间（非最后一段）加叮咚；单组（长对话）段后仅 500ms 停顿无叮咚
          // noDing 时不加叮咚，只保留停顿
          if (multiGroup) {
            const isLastGroup = gi >= sec.dialogues.length - 1;
            if (!isLastGroup && !noDing && sfx && sfx.ding) plan.push({ rel: copyInto(outDir, sfx.ding, 'ding'), kind: 'sfx' });
            plan.push({ rel: silence(5000, outDir, `_sg${si}-${gi}.wav`), kind: 'silence' });
          } else {
            plan.push({ rel: silence(500, outDir, `_sg${si}-${gi}.wav`), kind: 'silence' });
          }
        });
      } else if (sec.type === 'shorttext') {
        // 短文：有 M:/W: 标注 → 该段用该角色音色读两遍（同音色）；无标注 → 男→2s→女
        // noDing=true（该大题正文无 N. 序号）→ 段间不加叮咚
        const paras = sec.paragraphs || [];
        const tagged = paras.filter((p) => p.tag);
        const untagged = paras.filter((p) => !p.tag);

        // 无标注段：整段 男→2s→女（保持原逻辑）
        if (untagged.length > 0) {
          const text = untagged.map((p) => p.text).join(' ');
          seq += 1;
          const mf = `${String(seq).padStart(3, '0')}-st-m.mp3`;
          synth(text, voiceFor('male'), path.join(outDir, mf));
          plan.push({ rel: mf, kind: 'en' });
          plan.push({ rel: silence(2000, outDir, `_sbt-untagged.wav`), kind: 'silence' });
          seq += 1;
          const ff = `${String(seq).padStart(3, '0')}-st-f.mp3`;
          synth(text, voiceFor('female'), path.join(outDir, ff));
          plan.push({ rel: ff, kind: 'en' });
        }

        // 有标注段：每段用该角色音色读两遍（同音色），段间叮咚+5s（本大题最后一段后不加叮咚）
        tagged.forEach((p, ti) => {
          const vi = p.voiceIndex || 0;
          const text = p.text;
          for (let round = 0; round < 2; round++) {
            seq += 1;
            const f = `${String(seq).padStart(3, '0')}-st-${p.tag.toLowerCase()}-r${round}.mp3`;
            synth(text, voiceFor(p.gender, null, vi), path.join(outDir, f));
            plan.push({ rel: f, kind: 'en' });
          }
          plan.push({ rel: silence(2000, outDir, `_sbt-${p.tag.toLowerCase()}.wav`), kind: 'silence' });
          const isLast = ti >= tagged.length - 1;
          if (!isLast && !noDing && sfx && sfx.ding) plan.push({ rel: copyInto(outDir, sfx.ding, 'ding'), kind: 'sfx' });
          plan.push({ rel: silence(5000, outDir, `_sbt-end-${p.tag.toLowerCase()}.wav`), kind: 'silence' });
        });
      }
    });

    // ③ 结束语（中文声）+ 音效2
    if (volume.closing) {
      seq += 1;
      const c = `${String(seq).padStart(3, '0')}-closing.mp3`;
      synth(volume.closing, ZH, path.join(outDir, c));
      plan.push({ rel: c, kind: 'zh' });
      plan.push({ rel: silence(500, outDir, '_sc.wav'), kind: 'silence' });
    }
    if (sfx && sfx.sfx2) plan.push({ rel: copyInto(outDir, sfx.sfx2, 'sfx2'), kind: 'sfx' });

    // 并发执行所有合成任务（并发度 4，不阻塞事件循环）
    const CONCURRENCY = Number(process.env.TTS_CONCURRENCY || 4);
    await runPool(jobs, CONCURRENCY, (job) => job());

    res.json({ ok: true, outDir, plan: plan.map((p) => p.rel), count: plan.length });
  } catch (e) {
    res.status(500).json({ ok: false, error: String(e) });
  }
});

function copyInto(outDir, srcRel, name) {
  // srcRel 可能是相对 ROOT 的路径（如 sfx/ding-provided.mp3）或 /files/... 前缀
  let src = srcRel;
  if (src.startsWith('/files/')) src = src.replace('/files/', '');
  const absSrc = path.isAbsolute(src) ? src : path.join(ROOT, src);
  const target = path.join(outDir, name);
  if (!fs.existsSync(target)) fs.copyFileSync(absSrc, target);
  return name;
}

app.post('/concat', async (req, res) => {
  try {
    const { outDir, finalName } = req.body;
    let plan = req.body.plan || [];
    const uniqueName = 'full-' + Date.now() + '.mp3'; // 唯一输出名，避免与输入冲突/被旧文件覆盖
    // 1) 校验输入：必须存在且非空（空 wav/mp3 会让 ffmpeg 静默失败或产出零碎）
    plan = plan.filter((rel) => {
      const p = path.join(outDir, rel);
      return fs.existsSync(p) && fs.statSync(p).size > 0;
    });
    if (plan.length === 0) throw new Error('无可拼接的音频文件（输入为空或全部缺失）');
    // 2) 用 concat 解复用器（列表文件）而非 400+ 个 -i，命令行更短更稳
    const listFile = path.join(outDir, 'concat-list.txt');
    fs.writeFileSync(listFile, plan.map((rel) => `file '${rel.replace(/'/g, "''")}'`).join('\n'));
    // cwd 已是 outDir，输入/输出都用纯文件名
    await execFileAsync('ffmpeg', [
      '-hide_banner', '-loglevel', 'error',
      '-f', 'concat', '-safe', '0',
      '-i', 'concat-list.txt',
      '-c:a', 'libmp3lame', '-b:a', '128k',
      '-y', uniqueName
    ], { cwd: outDir, timeout: 300000 });
    const outPath = path.join(outDir, uniqueName);
    if (!fs.existsSync(outPath) || fs.statSync(outPath).size === 0) throw new Error('拼接输出为空');
    // 若调用方指定了 finalName，额外复制一份（向后兼容）
    if (finalName && finalName !== uniqueName) {
      fs.copyFileSync(outPath, path.join(outDir, finalName));
    }
    const relToRoot = path.relative(ROOT, outPath).split(path.sep).join('/');
    res.json({ ok: true, final: relToRoot, outDir, count: plan.length });
  } catch (e) {
    res.status(500).json({ ok: false, error: String(e) });
  }
});

// 前端页面（public/index.html 作为 /），禁用缓存避免浏览器拿旧版
app.use((req, res, next) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  next();
});
app.use(express.static(path.join(ROOT, 'public')));

// 暴露本地文件：/files/sfx/ding-provided.mp3 → ROOT/sfx/ding-provided.mp3
app.use('/files', express.static(ROOT));

// 强制下载端点：GET /download?file=audio-web/run-xxx/out.mp3
app.get('/download', (req, res) => {
  const rel = String(req.query.file || '');
  if (!rel || rel.split('/').some((seg) => seg === '..')) {
    res.status(400).send('bad file');
    return;
  }
  const abs = path.resolve(ROOT, rel);
  if (!abs.startsWith(path.resolve(ROOT))) { res.status(400).send('forbidden'); return; }
  if (!fs.existsSync(abs)) { res.status(404).send('not found: ' + rel); return; }
  res.download(abs, path.basename(abs));
});

const PORT = process.env.PORT || 8790;
app.listen(PORT, () => console.log(`listening-audio server on http://127.0.0.1:${PORT}`));
