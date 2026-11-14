/**
 * "听对话"音频生成（二、听对话，5 组小题）
 * 规则：
 *  - 行首标注 M:→男声 / W:→女声 / 人名→按常见名判断性别定音色
 *  - 行首标注本身不朗读，只读标注后的英文句子
 *  - 每人只读自己那几句（对应自己音色）
 *  - 整组对话读两遍，两遍间隔 2 秒
 *  - 不同小题之间：叮咚（真实 ding-provided）+ 固定停顿 5 秒
 *  - 开头：悦耳 chime（sfx1）；结尾：舒缓结束音（sfx2）
 *  - 不生成试题/答案，只读对话本身
 *  - 音色：男 en-GB-RyanNeural / 女 en-GB-SoniaNeural（标准英式）
 */
const { execFileSync } = require('child_process');
const { mkdirSync, statSync, existsSync } = require('fs');
const path = require('path');

const OUT = process.argv[2] || path.join(__dirname, '..', 'audio-听对话');
const SFX = path.join(__dirname, '..', 'sfx');
const MALE = 'en-GB-RyanNeural';
const FEMALE = 'en-GB-SoniaNeural';
const ZH = 'zh-CN-YunxiNeural'; // 中文固定音色（大题标题 + 题干指令）

const DING = path.join(SFX, 'ding-provided.mp3');

// 大题标题 + 题干指令（中文声读，前面【无音效1】）
const HEADING = '二、听对话，选择正确的选项。每段对话读两遍。';
const STEM = '';

const PAUSE_MS = {
  afterHeading: 500,
  afterStem: 1500,
  betweenRounds: 2000,
  afterItem: 5000
};

// 常见英文名 → 性别（M=男 W=女）；未列出的名字你来标注
const NAME_GENDER = {
  mike: 'M', tom: 'M', binbin: 'M', peter: 'M', john: 'M', mike: 'M',
  linda: 'W', jane: 'W', may: 'W', annie: 'W', sarah: 'W'
};

// 5 组对话，行首标注：'M' | 'W' | 人名
const dialogues = [
  [
    { tag: 'M', text: "Where did you go over the Labour Day holiday, Linda?" },
    { tag: 'W', text: "I went to Sydney with my parents. We saw many interesting things." }
  ],
  [
    { tag: 'W', text: "How was your trip to Dunhuang, Binbin?" },
    { tag: 'M', text: "It was amazing! The wall paintings were fantastic." }
  ],
  [
    { tag: 'W', text: "Where did you go over the summer holiday, Peter?" },
    { tag: 'M', text: "I went to Singapore with my aunt. We took many nice photos." }
  ],
  [
    { tag: 'M', text: "What food did you try in Wuhan?" },
    { tag: 'W', text: "We tried hot dry noodles for breakfast. They were good." }
  ],
  [
    { tag: 'W', text: "How did you go to Beijing last summer holiday? Did you take a train?" },
    { tag: 'M', text: "No, we went there by plane. It was fun." }
  ]
];

function resolveGender(tag) {
  if (tag === 'M' || tag === 'W') return tag;
  return NAME_GENDER[String(tag).toLowerCase()] || 'M'; // 默认男，错了你标注
}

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

  dialogues.forEach((group, gi) => {
    const itemNo = gi + 1;
    const round = []; // 收集一遍内的所有句子文件
    for (const line of group) {
      const g = resolveGender(line.tag);
      const voice = g === 'M' ? MALE : FEMALE;
      const f = `d${itemNo}-r1-${g}-${line.tag === 'M' || line.tag === 'W' ? line.tag : line.tag.toLowerCase()}.mp3`;
      synth(line.text, voice, path.join(OUT, f));
      round.push(f);
    }

    // 第 1 遍
    for (const f of round) plan.push(f);
    // 两遍间隔 2 秒
    plan.push(silence(PAUSE_MS.betweenRounds, `_s_r${itemNo}.wav`));
    // 第 2 遍
    const round2 = group.map((line, li) => {
      const g = resolveGender(line.tag);
      const voice = g === 'M' ? MALE : FEMALE;
      const tagKey = line.tag === 'M' || line.tag === 'W' ? line.tag : line.tag.toLowerCase();
      const f = `d${itemNo}-r2-${g}-${tagKey}.mp3`;
      synth(line.text, voice, path.join(OUT, f));
      return f;
    });
    for (const f of round2) plan.push(f);

    // 不同小题之间：叮咚 + 固定停顿 5 秒
    plan.push(rel(DING));
    plan.push(silence(PAUSE_MS.afterItem, `_s_after${itemNo}.wav`));
  });

  // ③ 大题结尾【不加音效2】（音效2 在整卷"听力部分到此结束"后，由 concat-full 统一加）

  const filter = plan.map((_, i) => `[${i}:a]`).join('') + `concat=n=${plan.length}:v=0:a=1[out]`;
  const finalOut = '听对话-完整.mp3';
  const args = ['-hide_banner', '-loglevel', 'error'];
  for (const p of plan) args.push('-i', p);
  args.push('-filter_complex', filter, '-map', '[out]', '-c:a', 'libmp3lame', '-b:a', '128k', '-y', finalOut);
  execFileSync('ffmpeg', args, { cwd: OUT });

  const size = statSync(path.join(OUT, finalOut)).size;
  console.log(`生成完成：${path.join(OUT, finalOut)} (${(size / 1024 / 1024).toFixed(2)} MB, ${plan.length} 段)`);

  // 打印人名判断，供你核对
  console.log('\n人名→性别判断（如不对请标注）：');
  const names = new Set();
  for (const group of dialogues) for (const line of group) {
    if (line.tag !== 'M' && line.tag !== 'W') names.add(line.tag);
  }
  for (const n of names) console.log(`  ${n} → ${resolveGender(n) === 'M' ? '男声' : '女声'}`);
}

main();
