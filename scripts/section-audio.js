/**
 * 针对"一、听句子"大题生成音频（含大标题 + 中文题干指令 + 5 句男女双读）。
 *
 * 规则：
 *  - 大标题：用【中文声音】读，读大标题之前加【音效1】
 *  - 中文题干指令：固定【一个音色】（中文），只读【1 遍】
 *  - 每个英文小题：男声一遍 → 2 秒 → 女声一遍 → 真实叮咚 → 5 秒停顿
 *  - 全大题读完（含最后一句）后加【音效2】
 *  - 不生成填空/答案，只朗读原文
 *  - 英文音色：男 en-GB-RyanNeural / 女 en-GB-SoniaNeural（标准英式）
 *  - 中文音色：zh-CN-YunxiNeural（大标题+题干指令，固定一个）
 */
const { execFileSync } = require('child_process');
const { mkdirSync, statSync } = require('fs');
const path = require('path');

const OUT = process.argv[2] || path.join(__dirname, '..', 'audio-听句子');
const SFX = path.join(__dirname, '..', 'sfx');
const MALE = 'en-GB-RyanNeural';
const FEMALE = 'en-GB-SoniaNeural';
const ZH = 'zh-CN-YunxiNeural'; // 中文固定音色（大标题 + 题干指令）

const PAUSE_MS = {
  afterSfx1: 500,      // 音效1 后短停顿再读大标题
  afterHeading: 500,   // 大标题后短停顿读题干指令
  afterStem: 1500,     // 题干指令后停顿再进句子
  betweenVoices: 2000, // 男女两遍之间
  afterItem: 5000      // 每小题结束固定停顿
};

const SFX1 = path.join(SFX, 'sfx1-provided.mp3');    // 你提供的标题音效1
const SFX2 = path.join(SFX, 'sfx2-provided.mp3');    // 你提供的结尾音效2
const DING = path.join(SFX, 'ding-provided.mp3');    // 真实叮咚

// 大标题（中文，用中文声音读）
const HEADING = '一、听句子，用数字一至五给下列图片排序，每个句子读两遍。';
// 中文题干指令（固定一个音色，只读 1 遍）—— 与 HEADING 同为该大题指令，合并成"题干指令"读 1 遍
// 若大标题与题干指令是分开的两段中文，可把下面 STEM 独立；这里按"大标题即指令"处理
const STEM = '';

const items = [
  { no: 1, text: "Linlin and her family went to Xi'an and visited the Terracotta Warriors." },
  { no: 2, text: "I went to see the Eiffel Tower last weekend. It's so tall!" },
  { no: 3, text: "The famous Goubuli baozi in Tianjin are very delicious. Mike tried them." },
  { no: 4, text: "I climbed the Great Wall last summer holiday." },
  { no: 5, text: "Jane took a lot of photos in the West Lake last year." }
];

function synth(text, voice, out) {
  execFileSync('python', ['-m', 'edge_tts', '--voice', voice, '--text', text, '--write-media', out], { timeout: 120000 });
}
function silence(ms, name) {
  const f = path.join(OUT, name);
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono', '-t', String(ms / 1000), '-c:a', 'pcm_s16le', '-y', f]);
  return name;
}
const rel = (abs) => path.relative(OUT, abs);

function main() {
  mkdirSync(OUT, { recursive: true });
  const plan = [];

  // ① 大题标题（中文声读）——前面【无音效1】（音效1 只在卷级大标题前，由 concat-full 统一加）
  synth(HEADING, ZH, path.join(OUT, '_heading-zh.mp3'));
  plan.push('_heading-zh.mp3');
  plan.push(silence(PAUSE_MS.afterHeading, '_s_h.wav'));

  // ② 中文题干指令（固定一个音色，只读 1 遍）—— 若 STEM 非空则单独读
  if (STEM) {
    synth(STEM, ZH, path.join(OUT, '_stem-zh.mp3'));
    plan.push('_stem-zh.mp3');
    plan.push(silence(PAUSE_MS.afterStem, '_s_stem.wav'));
  }

  // ③ 每个英文小题：男→2s→女→叮咚→5s
  for (const it of items) {
    synth(it.text, MALE, path.join(OUT, `item${it.no}-male.mp3`));
    synth(it.text, FEMALE, path.join(OUT, `item${it.no}-female.mp3`));
    plan.push(`item${it.no}-male.mp3`);
    plan.push(silence(PAUSE_MS.betweenVoices, `_s_b${it.no}.wav`));
    plan.push(`item${it.no}-female.mp3`);
    plan.push(rel(DING));
    plan.push(silence(PAUSE_MS.afterItem, `_s_after${it.no}.wav`));
  }

  // ④ 大题结尾【不加音效2】（音效2 在整卷"听力部分到此结束"后，由 concat-full 统一加）

  const filter = plan.map((_, i) => `[${i}:a]`).join('') + `concat=n=${plan.length}:v=0:a=1[out]`;
  const finalOut = '听句子-完整-音效版.mp3';
  const args = ['-hide_banner', '-loglevel', 'error'];
  for (const p of plan) args.push('-i', p);
  args.push('-filter_complex', filter, '-map', '[out]', '-c:a', 'libmp3lame', '-b:a', '128k', '-y', finalOut);
  execFileSync('ffmpeg', args, { cwd: OUT });

  const size = statSync(path.join(OUT, finalOut)).size;
  console.log(`生成完成：${path.join(OUT, finalOut)} (${(size / 1024 / 1024).toFixed(2)} MB, ${plan.length} 段)`);
  console.log(`大标题（中文）：${HEADING}`);
}

main();
