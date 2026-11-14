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
const { execFileSync } = require('child_process');
const { parseVolume, NAME_GENDER } = require('./parse');

const ROOT = path.resolve(__dirname, '..'); // 项目根（src/ 的上一级）
const SFX = path.join(ROOT, 'sfx');
const CACHE = path.join(ROOT, '.tts-cache');   // 增量合成缓存（不入库）
const OUT = path.join(ROOT, 'audio-web');

const MALE = 'en-GB-RyanNeural';
const FEMALE = 'en-GB-SoniaNeural';
const ZH = 'zh-CN-YunxiNeural';

fs.mkdirSync(CACHE, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(SFX, { recursive: true });

const app = express();
app.use(express.json({ limit: '20mb' }));
const upload = multer({ dest: path.join(ROOT, 'uploads') });
fs.mkdirSync(path.join(ROOT, 'uploads'), { recursive: true });

// 音色解析
function voiceFor(gender, override) {
  const g = override || gender;
  if (g === 'male') return MALE;
  if (g === 'female') return FEMALE;
  return ZH; // 中文/unknown 默认中文声（unknown 前端应已标红）
}

function cacheKey(text, voice) {
  return crypto.createHash('sha1').update(text + '::' + voice).digest('hex');
}

function synthCached(text, voice, outFile) {
  const key = cacheKey(text, voice);
  const cached = path.join(CACHE, key + '.mp3');
  if (fs.existsSync(cached) && fs.statSync(cached).size > 0) {
    fs.copyFileSync(cached, outFile);
    return { reused: true, key };
  }
  // edge-tts 偶发网络 403/超时 → 自动重试（最多 3 次，间隔 2s）
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      execFileSync('python', ['-m', 'edge_tts', '--voice', voice, '--text', text, '--write-media', outFile], { timeout: 120000 });
      if (!fs.existsSync(outFile) || fs.statSync(outFile).size === 0) throw new Error('empty output');
      fs.copyFileSync(outFile, cached);
      return { reused: false, key, attempts: attempt };
    } catch (e) {
      lastErr = e;
      if (attempt < 3) {
        console.warn(`edge-tts 第${attempt}次失败（${String(e.message).slice(0, 80)}），2s 后重试…`);
        sleepSync(2000);
      }
    }
  }
  throw new Error(`edge-tts 重试 3 次仍失败: ${String(lastErr).slice(0, 120)}`);
}

function sleepSync(ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) { /* block */ }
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
    const tree = parseVolume(req.body.text, { volumeTitle: req.body.volumeTitle });
    res.json({ ok: true, tree });
  } catch (e) {
    res.status(500).json({ ok: false, error: String(e) });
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

app.post('/tts', (req, res) => {
  try {
    const { volume, sfx } = req.body;
    const outDir = path.join(OUT, 'run-' + Date.now());
    fs.mkdirSync(outDir, { recursive: true });
    const plan = [];
    const meta = [];
    let seq = 0;

    // ① 音效1 + 卷级大标题（中文声，1遍）
    const sfx1 = sfx && sfx.sfx1;
    if (sfx1) plan.push({ rel: copyInto(outDir, sfx1, 'sfx1'), kind: 'sfx' });
    else plan.push({ rel: silence(500, outDir, '_s0.wav'), kind: 'silence' });
    if (volume.volumeTitle) {
      seq += 1;
      const f = `${String(seq).padStart(3, '0')}-voltitle.mp3`;
      synthCached(volume.volumeTitle, ZH, path.join(outDir, f));
      plan.push({ rel: f, kind: 'zh' });
      plan.push({ rel: silence(500, outDir, `_s${seq}a.wav`), kind: 'silence' });
    }

    // ② 各大题
    volume.sections.forEach((sec, si) => {
      // 大题标题（中文声，1遍）—— 前面【无音效1】
      seq += 1;
      const h = `${String(seq).padStart(3, '0')}-head-${si}.mp3`;
      synthCached(sec.heading, ZH, path.join(outDir, h));
      plan.push({ rel: h, kind: 'zh' });
      plan.push({ rel: silence(500, outDir, `_sh${si}.wav`), kind: 'silence' });
      if (sec.stem) {
        seq += 1;
        const st = `${String(seq).padStart(3, '0')}-stem-${si}.mp3`;
        synthCached(sec.stem, ZH, path.join(outDir, st));
        plan.push({ rel: st, kind: 'zh' });
      }

      if (sec.type === 'sentences') {
        for (const it of sec.items) {
          seq += 1;
          const m = `${String(seq).padStart(3, '0')}-i${it.id}-m.mp3`;
          synthCached(it.text, voiceFor('male', it.genderOverride), path.join(outDir, m));
          plan.push({ rel: m, kind: 'en' });
          plan.push({ rel: silence(2000, outDir, `_sb${seq}.wav`), kind: 'silence' });
          seq += 1;
          const f2 = `${String(seq).padStart(3, '0')}-i${it.id}-f.mp3`;
          synthCached(it.text, voiceFor('female', it.genderOverride), path.join(outDir, f2));
          plan.push({ rel: f2, kind: 'en' });
          if (sfx && sfx.ding) plan.push({ rel: copyInto(outDir, sfx.ding, 'ding'), kind: 'sfx' });
          plan.push({ rel: silence(5000, outDir, `_sa${seq}.wav`), kind: 'silence' });
        }
      } else if (sec.type === 'dialogue' || sec.type === 'longdialogue') {
        sec.dialogues.forEach((grp, gi) => {
          for (let round = 0; round < (grp.roundCount || 2); round++) {
            for (const line of grp.lines) {
              seq += 1;
              const f = `${String(seq).padStart(3, '0')}-d${gi}r${round}-${line.tag}.mp3`;
              synthCached(line.text, voiceFor(line.gender, line.genderOverride), path.join(outDir, f));
              plan.push({ rel: f, kind: 'en' });
            }
            if (round === 0) plan.push({ rel: silence(2000, outDir, `_sr${si}-${gi}.wav`), kind: 'silence' });
          }
          if (sfx && sfx.ding) plan.push({ rel: copyInto(outDir, sfx.ding, 'ding'), kind: 'sfx' });
          plan.push({ rel: silence(5000, outDir, `_sg${si}-${gi}.wav`), kind: 'silence' });
        });
      } else if (sec.type === 'shorttext') {
        seq += 1;
        const mf = `${String(seq).padStart(3, '0')}-st-m.mp3`;
        synthCached(sec.paragraphs.join(' '), voiceFor('male'), path.join(outDir, mf));
        plan.push({ rel: mf, kind: 'en' });
        plan.push({ rel: silence(2000, outDir, `_sbt.wav`), kind: 'silence' });
        seq += 1;
        const ff = `${String(seq).padStart(3, '0')}-st-f.mp3`;
        synthCached(sec.paragraphs.join(' '), voiceFor('female'), path.join(outDir, ff));
        plan.push({ rel: ff, kind: 'en' });
      }

      if (si < volume.sections.length - 1 && sfx && sfx.ding) {
        // 大题之间叮咚（不重复）
      }
    });

    // ③ 结束语（中文声）+ 音效2
    if (volume.closing) {
      seq += 1;
      const c = `${String(seq).padStart(3, '0')}-closing.mp3`;
      synthCached(volume.closing, ZH, path.join(outDir, c));
      plan.push({ rel: c, kind: 'zh' });
      plan.push({ rel: silence(500, outDir, '_sc.wav'), kind: 'silence' });
    }
    if (sfx && sfx.sfx2) plan.push({ rel: copyInto(outDir, sfx.sfx2, 'sfx2'), kind: 'sfx' });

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

app.post('/concat', (req, res) => {
  try {
    const { outDir, finalName, sfx } = req.body;
    const finalRel = finalName || 'out.mp3';
    const plan = req.body.plan; // [rel...]
    const filter = plan.map((_, i) => `[${i}:a]`).join('') + `concat=n=${plan.length}:v=0:a=1[out]`;
    const args = ['-hide_banner', '-loglevel', 'error'];
    for (const p of plan) args.push('-i', p);
    args.push('-filter_complex', filter, '-map', '[out]', '-c:a', 'libmp3lame', '-b:a', '128k', '-y', finalRel);
    execFileSync('ffmpeg', args, { cwd: outDir, timeout: 300000 });
    // 返回"相对项目根"的路径，前端拼 /files/ 即可访问
    const relToRoot = path.relative(ROOT, path.join(outDir, finalRel)).split(path.sep).join('/');
    res.json({ ok: true, final: relToRoot });
  } catch (e) {
    res.status(500).json({ ok: false, error: String(e) });
  }
});

// 前端页面（public/index.html 作为 /）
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
