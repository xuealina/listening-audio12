/**
 * 把四大题的成品音频按"一→二→三→四"合并成整卷一条音频（唯一权威结构）：
 *
 *   [音效1] → 卷级大标题（中文声读，如"第一单元闯关测试卷"）
 *   → 一、听句子… → 二、听对话… → 三、听长对话… → 四、听短文…
 *      （大题之间：真实叮咚 + 停顿 5 秒；大题标题前不加音效1）
 *   → "听力部分到此结束"（中文声读） → [结尾音效2]
 *
 * 用法：node scripts/concat-full.js <卷级大标题文本> <结束语文本> [final.mp3]
 *   例：node scripts/concat-full.js "第一单元闯关测试卷" "听力部分到此结束" "第一单元听力-整卷.mp3"
 * 依赖：四个题型成品 mp3（各含：大题标题中文声+题干指令1遍+内容，大题标题前无音效1）已生成。
 */
const { execFileSync } = require('child_process');
const { mkdirSync, statSync, existsSync } = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SFX = path.join(ROOT, 'sfx');
const OUT = path.join(ROOT, 'audio-整卷');

const ZH = 'zh-CN-YunxiNeural';

const SFX1 = path.join(SFX, 'sfx1-provided.mp3');
const SFX2 = path.join(SFX, 'sfx2-provided.mp3');
const DING = path.join(SFX, 'ding-provided.mp3');

const AFTER_ITEM_MS = 5000;

function synth(text, voice, out) {
  execFileSync('python', ['-m', 'edge_tts', '--voice', voice, '--text', text, '--write-media', out], { timeout: 120000 });
}
function silence(ms, name) {
  const f = path.join(OUT, name);
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono', '-t', String(ms / 1000), '-c:a', 'pcm_s16le', '-y', f]);
  return name;
}

function main() {
  const volumeTitle = process.argv[2] || '第一单元闯关测试卷';
  const closing = process.argv[3] || '听力部分到此结束';
  const finalRel = process.argv[4] || '第一单元听力-整卷.mp3';
  mkdirSync(OUT, { recursive: true });

  const sections = [
    path.join(ROOT, 'audio-听句子', '听句子-完整-音效版.mp3'),
    path.join(ROOT, 'audio-听对话', '听对话-完整.mp3'),
    path.join(ROOT, 'audio-听长对话', '听长对话-完整.mp3'),
    path.join(ROOT, 'audio-听短文', '听短文-完整.mp3')
  ];
  for (const s of sections) {
    if (!existsSync(s)) { console.error('缺少成品：' + s + '，请先生成对应题型'); process.exit(1); }
  }

  const plan = [];
  const rel = (abs) => path.relative(OUT, abs);

  // ① 音效1（整卷唯一）
  plan.push(rel(SFX1));
  plan.push(silence(500, '_s_a1.wav'));

  // ② 卷级大标题（中文声读，只读 1 遍）
  synth(volumeTitle, ZH, path.join(OUT, '_vol-title.mp3'));
  plan.push('_vol-title.mp3');
  plan.push(silence(500, '_s_vt.wav'));

  // ③ 四大题（大题之间：叮咚 + 5s；大题标题前不加音效1）
  sections.forEach((sec, i) => {
    plan.push(rel(sec));
    if (i < sections.length - 1) {
      plan.push(rel(DING));
      plan.push(silence(AFTER_ITEM_MS, `_s_gap${i}.wav`));
    }
  });

  // ④ 结束语（中文声读）
  synth(closing, ZH, path.join(OUT, '_closing.mp3'));
  plan.push('_closing.mp3');
  plan.push(silence(500, '_s_closing.wav'));

  // ⑤ 结尾音效2（整卷唯一）
  plan.push(rel(SFX2));

  const filter = plan.map((_, i) => `[${i}:a]`).join('') + `concat=n=${plan.length}:v=0:a=1[out]`;
  const args = ['-hide_banner', '-loglevel', 'error'];
  for (const p of plan) args.push('-i', p);
  args.push('-filter_complex', filter, '-map', '[out]', '-c:a', 'libmp3lame', '-b:a', '128k', '-y', finalRel);
  execFileSync('ffmpeg', args, { cwd: OUT });

  console.log(`整卷已生成：${path.join(OUT, finalRel)} (${(statSync(path.join(OUT, finalRel)).size / 1024 / 1024).toFixed(2)} MB, ${plan.length} 段)`);
}

main();
