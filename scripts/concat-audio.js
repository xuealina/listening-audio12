/**
 * 把 audio-output 下按时间线排列的 mp3 片段 + 固定停顿/音效占位，
 * 用 ffmpeg 拼成一条完整音频（统一重编码，避免空文件/混码问题）。
 *
 * 用法：node scripts/concat-audio.js <outDir> [final.mp3]
 */
const { execFileSync } = require('child_process');
const { readFileSync, writeFileSync, existsSync, statSync } = require('fs');
const path = require('path');

const PAUSE_MS = {
  headingGap: 1000,
  afterQuestion: 5000,
  ding: 500,
  betweenVoices: 2000,
  ending: 500
};

function silenceWav(ms, name, dir) {
  const file = path.join(dir, name);
  execFileSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono',
    '-t', String(ms / 1000), '-c:a', 'pcm_s16le', '-y', file
  ]);
  return name;
}

function main() {
  const outDir = process.argv[2];
  const finalRel = process.argv[3] || path.join('audio-output', 'final-full.mp3');
  if (!outDir || !existsSync(path.join(outDir, 'manifest.json'))) {
    console.error('Usage: node scripts/concat-audio.js <outDir> [final.mp3]');
    process.exit(1);
  }

  const manifest = JSON.parse(readFileSync(path.join(outDir, 'manifest.json'), 'utf8'));
  const dir = outDir;
  // finalOut 相对 ffmpeg 的 cwd（即 outDir）解析，保证落在 outDir 内
  const finalInDir = path.isAbsolute(finalRel) ? path.basename(finalRel) : finalRel;
  const finalAbs = path.join(dir, finalInDir);

  // 预生成各类静音（复用，避免重复生成）
  const sil = {
    head: silenceWav(PAUSE_MS.headingGap, '_sil_head.wav', dir),
    afterQ: silenceWav(PAUSE_MS.afterQuestion, '_sil_afterq.wav', dir),
    ding: silenceWav(PAUSE_MS.ding, '_sil_ding.wav', dir),
    between: silenceWav(PAUSE_MS.betweenVoices, '_sil_between.wav', dir),
    end: silenceWav(PAUSE_MS.ending, '_sil_end.wav', dir)
  };

  // 按文件顺序构建片段列表（相对 dir 的名字），跳过 0 字节文件
  const entries = [];
  for (const f of manifest.files) {
    const base = path.basename(f);
    if (statSync(path.join(dir, base)).size === 0) continue; // 跳过空标题占位
    entries.push({ base, size: statSync(path.join(dir, base)).size });
  }

  const plan = [];
  for (let i = 0; i < entries.length; i++) {
    const { base } = entries[i];
    plan.push(base);
    if (base.includes('heading')) plan.push(sil.head);
    else if (base.includes('question')) { plan.push(sil.afterQ); plan.push(sil.ding); }
    if (base.endsWith('-male.mp3')) plan.push(sil.between);
  }
  plan.push(sil.end);

  // 统一重编码拼接：先全部解码成同参 wav，再 mux
  const ffmpegArgs = ['-hide_banner', '-loglevel', 'error'];
  for (const p of plan) {
    ffmpegArgs.push('-i', p);
  }
  const filter = plan.map((_, i) => `[${i}:a]`).join('') + `concat=n=${plan.length}:v=0:a=1[out]`;
  ffmpegArgs.push('-filter_complex', filter, '-map', '[out]', '-c:a', 'libmp3lame', '-b:a', '128k', '-y', finalInDir);

  execFileSync('ffmpeg', ffmpegArgs, { cwd: dir });

  const size = statSync(finalAbs).size;
  console.log(`完整音频已生成：${finalAbs} (${(size / 1024 / 1024).toFixed(2)} MB, ${plan.length} 段)`);
}

main();
