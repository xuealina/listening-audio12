/**
 * "三、听长对话"音频生成
 * 规则：
 *  - 行首 M:→男声 / W:→女声（英式 Ryan/Sonia）
 *  - 行首标注本身不朗读，只读后面的英文句子
 *  - 每段长对话读两遍，两遍间隔 2 秒
 *  - 不同段/不同小题之间：真实叮咚 + 固定停顿 5 秒
 *  - 开头悦耳 chime，结尾舒缓结束音
 *  - 不生成试题/答案，只读对话本身
 */
const { execFileSync } = require('child_process');
const { mkdirSync, statSync } = require('fs');
const path = require('path');

const OUT = process.argv[2] || path.join(__dirname, '..', 'audio-听长对话');
const SFX = path.join(__dirname, '..', 'sfx');
const MALE = 'en-GB-RyanNeural';
const FEMALE = 'en-GB-SoniaNeural';
const ZH = 'zh-CN-YunxiNeural';

const DING = path.join(SFX, 'ding-provided.mp3');

// 大题标题 + 题干指令（中文声读，前面【无音效1】）
const HEADING = '三、听长对话，选择正确的选项。对话读两遍。';
const STEM = '';

const PAUSE_MS = {
  afterHeading: 500,
  afterStem: 1500,
  betweenRounds: 2000,
  afterItem: 5000
};

// 两段长对话，行首标注 M/W
const segments = [
  [ // 段1：Sam / Amy
    { tag: 'W', text: "You look really down, Sam. What's the matter?" },
    { tag: 'M', text: "I didn't do well in my English test again. It's too hard, and I'm worried I'll never get better." },
    { tag: 'W', text: "Let me see your paper... Do you understand these questions?" },
    { tag: 'M', text: "No, I don't." },
    { tag: 'W', text: "I think you should remember more words. Then you can understand the questions easily." },
    { tag: 'M', text: "Okay, Thank you, Amy. I will do that." }
  ],
  [ // 段2：Mike / Sarah
    { tag: 'M', text: "Hello, Sarah. Tom, Lisa and I are going to the park this afternoon. Are you coming?" },
    { tag: 'W', text: "I'm afraid not, Mike. I have to stay at home." },
    { tag: 'M', text: "Oh dear! Why? What's the matter?" },
    { tag: 'W', text: "My mum is ill. She has a bad headache and a fever. I need to look after her." },
    { tag: 'M', text: "I'm sorry to hear that. Maybe she should see a doctor and take some medicine." },
    { tag: 'W', text: "Yes, my dad is taking her to the hospital soon. I will make some soup for her." },
    { tag: 'M', text: "You are a good girl. Hope your mum gets well soon!" },
    { tag: 'W', text: "Thanks, Mike." }
  ]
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

  segments.forEach((seg, si) => {
    const segNo = si + 1;
    // 第 1 遍
    const r1 = seg.map((line, li) => {
      const voice = line.tag === 'M' ? MALE : FEMALE;
      const f = `ld${segNo}-r1-${li}-${line.tag}.mp3`;
      synth(line.text, voice, path.join(OUT, f));
      return f;
    });
    for (const f of r1) plan.push(f);
    plan.push(silence(PAUSE_MS.betweenRounds, `_s_r${segNo}.wav`));
    // 第 2 遍
    const r2 = seg.map((line, li) => {
      const voice = line.tag === 'M' ? MALE : FEMALE;
      const f = `ld${segNo}-r2-${li}-${line.tag}.mp3`;
      synth(line.text, voice, path.join(OUT, f));
      return f;
    });
    for (const f of r2) plan.push(f);

    // 段间：叮咚 + 固定停顿 5 秒
    plan.push(rel(DING));
    plan.push(silence(PAUSE_MS.afterItem, `_s_after${segNo}.wav`));
  });

  // ③ 大题结尾【不加音效2】（音效2 在整卷"听力部分到此结束"后，由 concat-full 统一加）

  const filter = plan.map((_, i) => `[${i}:a]`).join('') + `concat=n=${plan.length}:v=0:a=1[out]`;
  const finalOut = '听长对话-完整.mp3';
  const args = ['-hide_banner', '-loglevel', 'error'];
  for (const p of plan) args.push('-i', p);
  args.push('-filter_complex', filter, '-map', '[out]', '-c:a', 'libmp3lame', '-b:a', '128k', '-y', finalOut);
  execFileSync('ffmpeg', args, { cwd: OUT });

  const size = statSync(path.join(OUT, finalOut)).size;
  console.log(`生成完成：${path.join(OUT, finalOut)} (${(size / 1024 / 1024).toFixed(2)} MB, ${plan.length} 段)`);
}

main();
