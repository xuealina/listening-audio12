import { mkdirSync, writeFileSync, existsSync } from 'fs';
import { join } from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { GeneratedItem } from './types';

const execFileAsync = promisify(execFile);

const PAUSE_MS = {
  headingGap: 1000,
  afterQuestion: 5000,
  ding: 500,
  betweenVoices: 2000,
  ending: 500
};

// 男声 / 女声（edge-tts 音色 ID，按 listening-audio 技能规定）
const FEMALE_VOICE = 'zh-CN-XiaoxiaoNeural'; // 中文女声（题干用）
const EN_MALE_VOICE = 'en-GB-RyanNeural';    // 英文男声（英式）
const EN_FEMALE_VOICE = 'en-GB-SoniaNeural'; // 英文女声（英式）

export interface RenderOptions {
  outDir: string;
  items: GeneratedItem[];
  soundEffect1Path?: string;
  soundEffect2Path?: string;
  dingPath?: string;
}

/** 调用 Python 版 edge-tts（7.x，密钥最新，可出音） */
async function synthViaPython(text: string, voice: string, outPath: string): Promise<void> {
  await execFileAsync(
    'python',
    ['-m', 'edge_tts', '--voice', voice, '--text', text, '--write-media', outPath],
    { timeout: 120000 }
  );
}

export async function renderAudioFiles(opts: RenderOptions): Promise<string[]> {
  const { outDir, items } = opts;
  mkdirSync(outDir, { recursive: true });
  const files: string[] = [];
  const skipped: string[] = [];

  const synth = async (text: string, voice: string, outPath: string, label: string): Promise<boolean> => {
    try {
      await synthViaPython(text, voice, outPath);
      return true;
    } catch (err) {
      console.warn(`edge-tts 失败，跳过 ${label}：`, (err as Error).message);
      skipped.push(label);
      return false;
    }
  };

  let seq = 0;
  for (const item of items) {
    if (item.heading) {
      seq += 1;
      const f = join(outDir, `${String(seq).padStart(3, '0')}-heading.mp3`);
      writeFileSync(f, Buffer.alloc(0));
      files.push(f);
      continue;
    }

    if (item.chineseQuestion) {
      seq += 1;
      const f = join(outDir, `${String(seq).padStart(3, '0')}-question.mp3`);
      const ok = await synth(item.chineseQuestion.replace(/\n/g, ' '), FEMALE_VOICE, f, `第${item.index}题题干`);
      if (ok) files.push(f);
    }

    if (item.maleVoiceLine) {
      seq += 1;
      const f = join(outDir, `${String(seq).padStart(3, '0')}-male.mp3`);
      const ok = await synth(item.maleVoiceLine, EN_MALE_VOICE, f, `第${item.index}题男声`);
      if (ok) files.push(f);
    }

    if (item.femaleVoiceLine) {
      seq += 1;
      const f = join(outDir, `${String(seq).padStart(3, '0')}-female.mp3`);
      const ok = await synth(item.femaleVoiceLine, EN_FEMALE_VOICE, f, `第${item.index}题女声`);
      if (ok) files.push(f);
    }
  }

  const manifest = {
    outDir,
    generatedAt: new Date().toISOString(),
    pauses: PAUSE_MS,
    files,
    skipped
  };
  writeFileSync(join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  if (skipped.length > 0) {
    console.warn(`有 ${skipped.length} 段被跳过，见 manifest.json`);
  }
  return files;
}

export function buildConcatPlan(outDir: string, items: GeneratedItem[]): string[] {
  const plan: string[] = [];
  let seq = 0;
  for (const item of items) {
    if (item.heading) {
      seq += 1;
      plan.push(`file '${String(seq).padStart(3, '0')}-heading.mp3'`);
      plan.push(`# PAUSE ${PAUSE_MS.headingGap}ms`);
      continue;
    }
    if (item.chineseQuestion) {
      seq += 1;
      plan.push(`file '${String(seq).padStart(3, '0')}-question.mp3'`);
      plan.push(`# PAUSE ${PAUSE_MS.afterQuestion}ms + DING`);
    }
    if (item.maleVoiceLine) {
      seq += 1;
      plan.push(`file '${String(seq).padStart(3, '0')}-male.mp3'`);
    }
    if (item.maleVoiceLine && item.femaleVoiceLine) {
      plan.push(`# PAUSE ${PAUSE_MS.betweenVoices}ms`);
    }
    if (item.femaleVoiceLine) {
      seq += 1;
      plan.push(`file '${String(seq).padStart(3, '0')}-female.mp3'`);
    }
  }
  plan.push(`# PAUSE ${PAUSE_MS.ending}ms + SFX2`);
  return plan;
}
