/**
 * "四、听短文"音频生成
 * 规则：
 *  - 段落无 M/W 分声标识
 *  - 整段先男声读一遍 → 间隔 2 秒 → 女声读一遍
 *  - 不生成试题/答案，只读正文
 *  - 开头悦耳 chime（sfx1），结尾舒缓结束音（sfx2）
 *  - 音色：男 en-GB-RyanNeural / 女 en-GB-SoniaNeural（标准英式）
 */
const { execFileSync } = require('child_process');
const { mkdirSync, statSync } = require('fs');
const path = require('path');

const OUT = process.argv[2] || path.join(__dirname, '..', 'audio-听短文');
const SFX = path.join(__dirname, '..', 'sfx');
const MALE = 'en-GB-RyanNeural';
const FEMALE = 'en-GB-SoniaNeural';
const ZH = 'zh-CN-YunxiNeural';

const DING = path.join(SFX, 'ding-provided.mp3');

// 大题标题 + 题干指令（中文声读，前面【无音效1】）
const HEADING = '四、听短文，完成信息卡。短文读两遍。';
const STEM = '';

const PAUSE_MS = {
  afterHeading: 500,
  afterStem: 1500,
  betweenVoices: 2000
};

const TEXT = [
  "Binbin had a great summer holiday.",
  "He went to Xi'an with his family.",
  "Xi'an is a famous city with a long history.",
  "During the trip, they first visited the amazing Terracotta Warriors.",
  "Then, they walked around the old city.",
  "The food there was fantastic.",
  "Binbin's favourite food was roujiamo.",
  "The most exciting part of the trip was riding bikes on the old city wall.",
  "The view from up there was beautiful.",
  "Binbin really enjoyed his holiday in Xi'an."
];

function synth(text, voice, out) {
  execFileSync('python', ['-m', 'edge_tts', '--voice', voice, '--text', text, '--write-media', out], { timeout: 120000 });
}
function silence(ms, name) {
  const f = path.join(OUT, name);
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono', '-t', String(ms / 1000), '-c:a', 'pcm_s16le', '-y', f]);
  return name;
}

function main() {
  mkdirSync(OUT, { recursive: true });
  const plan = [];
  const rel = (abs) => path.relative(OUT, abs);

  // ① 大题标题（中文声读）——前面【无音效1】
  synth(HEADING, ZH, path.join(OUT, '_heading-zh.mp3'));
  plan.push('_heading-zh.mp3');
  plan.push(silence(PAUSE_MS.afterHeading, '_s_h.wav'));

  // ② 中文题干指令（固定一个音色，只读 1 遍）
  if (STEM) {
    synth(STEM, ZH, path.join(OUT, '_stem-zh.mp3'));
    plan.push('_stem-zh.mp3');
    plan.push(silence(PAUSE_MS.afterStem, '_s_stem.wav'));
  }

  // 男声读整段（逐句合成再合并为一段男声）
  const maleFiles = TEXT.map((s, i) => {
    const f = `short-male-${i + 1}.mp3`;
    synth(s, MALE, path.join(OUT, f));
    return f;
  });
  const maleSeg = 'short-male-full.mp3';
  merge(maleFiles, maleSeg);
  plan.push(maleSeg);

  // 间隔 2 秒
  plan.push(silence(PAUSE_MS.betweenVoices, '_s_between.wav'));

  // 女声读整段
  const femaleFiles = TEXT.map((s, i) => {
    const f = `short-female-${i + 1}.mp3`;
    synth(s, FEMALE, path.join(OUT, f));
    return f;
  });
  const femaleSeg = 'short-female-full.mp3';
  merge(femaleFiles, femaleSeg);
  plan.push(femaleSeg);

  // ③ 大题结尾【不加音效2】（音效2 在整卷"听力部分到此结束"后，由 concat-full 统一加）

  const filter = plan.map((_, i) => `[${i}:a]`).join('') + `concat=n=${plan.length}:v=0:a=1[out]`;
  const finalOut = '听短文-完整.mp3';
  const args = ['-hide_banner', '-loglevel', 'error'];
  for (const p of plan) args.push('-i', p);
  args.push('-filter_complex', filter, '-map', '[out]', '-c:a', 'libmp3lame', '-b:a', '128k', '-y', finalOut);
  execFileSync('ffmpeg', args, { cwd: OUT });

  const size = statSync(path.join(OUT, finalOut)).size;
  console.log(`生成完成：${path.join(OUT, finalOut)} (${(size / 1024 / 1024).toFixed(2)} MB)`);
  console.log(`大题标题（中文，无音效1）：${HEADING}`);
}

function merge(files, outRel) {
  // 用 filter_complex 把逐句 mp3 顺序拼成整段（cwd 已是 OUT，全部用纯文件名）
  const filter = files.map((_, i) => `[${i}:a]`).join('') +
    `concat=n=${files.length}:v=0:a=1[out]`;
  const args = ['-hide_banner', '-loglevel', 'error'];
  for (const f of files) args.push('-i', f);
  args.push('-filter_complex', filter, '-map', '[out]', '-c:a', 'libmp3lame', '-b:a', '128k', '-y', outRel);
  execFileSync('ffmpeg', args, { cwd: OUT });
}

main();
