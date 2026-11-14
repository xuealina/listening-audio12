/**
 * 用 ffmpeg 本地合成 3 个音效（无需联网）：
 *   sfx1.wav  悦耳 chime（叮咚，约 8s，多段柔和铃音）
 *   ding.wav  短叮咚（约 0.8s，单个清脆 bell）
 *   sfx2.wav  舒缓结束音（约 4s，缓慢衰减的 pad）
 */
const { execFileSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const OUT = process.argv[2] || path.join(__dirname, '..', 'sfx');
fs.mkdirSync(OUT, { recursive: true });

function run(args) {
  execFileSync('ffmpeg', args, { stdio: 'pipe' });
}

// aevalsrc：直接写出带指数衰减包络的单音，expr 用 t（时间）
// 单音 bell = sin(2π f t) * exp(-t/decay)
function bellExpr(freq, decay) {
  return `0.35*sin(2*PI*${freq}*t)*exp(-t/${decay})`;
}

// 1) sfx1：一串五声音阶铃音，每个用独立 aevalsrc 生成再 concat（总约 8s）
{
  const notes = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66];
  const durEach = 1.1;
  const args = ['-hide_banner', '-loglevel', 'error'];
  const filters = [];
  notes.forEach((f, i) => {
    args.push('-f', 'lavfi', '-i', `aevalsrc=${bellExpr(f, 0.9)}:d=${durEach}:s=44100`);
    filters.push(`[${i}:a]apad=whole_dur=1.1[${i}p]`);
  });
  const concatIn = notes.map((_, i) => `[${i}p]`).join('');
  filters.push(`${concatIn}concat=n=${notes.length}:v=0:a=1[out]`);
  args.push('-filter_complex', filters.join(';'), '-map', '[out]', '-ar', '44100', '-y', path.join(OUT, 'sfx1.wav'));
  run(args);
}

// 2) ding：短叮咚（约 0.8s，单 bell 带快速衰减 + 泛音）
{
  const e1 = bellExpr(1318.5, 0.25).replace('0.35', '0.5');
  const e2 = bellExpr(2093, 0.18).replace('0.35', '0.12');
  const args = [
    '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', `aevalsrc=${e1}:d=0.8:s=44100`,
    '-f', 'lavfi', '-i', `aevalsrc=${e2}:d=0.8:s=44100`,
    '-filter_complex', '[0:a][1:a]amix=inputs=2:duration=longest[out]',
    '-map', '[out]', '-ar', '44100', '-y', path.join(OUT, 'ding.wav')
  ];
  run(args);
}

// 3) sfx2：舒缓结束音（约 4s，三个柔和音 pad，整体缓慢淡出）
{
  const e1 = bellExpr(392, 4).replace('0.35', '0.4');
  const e2 = bellExpr(587.33, 4).replace('0.35', '0.25');
  const e3 = bellExpr(783.99, 4).replace('0.35', '0.15');
  const args = [
    '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', `aevalsrc=${e1}:d=4:s=44100`,
    '-f', 'lavfi', '-i', `aevalsrc=${e2}:d=4:s=44100`,
    '-f', 'lavfi', '-i', `aevalsrc=${e3}:d=4:s=44100`,
    '-filter_complex',
      '[0:a][1:a][2:a]amix=inputs=3:duration=longest,afade=t=out:st=3:d=1[out]',
    '-map', '[out]', '-ar', '44100', '-y', path.join(OUT, 'sfx2.wav')
  ];
  run(args);
}

for (const f of ['sfx1', 'ding', 'sfx2']) {
  run(['-hide_banner', '-loglevel', 'error', '-i', path.join(OUT, `${f}.wav`), '-y', path.join(OUT, `${f}.mp3`)]);
  console.log(`${f}.wav ${fs.statSync(path.join(OUT, `${f}.wav`)).size} bytes`);
}
console.log('音效合成完成');
