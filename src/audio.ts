import { AudioCue, GeneratedItem, GeneratedResult } from './types';

export interface TimelineInput {
  allItems: GeneratedItem[];
}

export function buildAudioTimeline(input: GeneratedItem[] | TimelineInput): string {
  const items = Array.isArray(input) ? input : input.allItems;
  const lines: string[] = [];
  let cursorMs = 0;

  for (const item of items) {
    if (item.heading) {
      for (const cue of item.audioCues) {
        if (cue.kind === 'sound-effect' && cue.position === 'before-heading') {
          cursorMs += cue.durationMs ?? 500;
          lines.push(`[${formatMs(cursorMs)}] ${cue.label}`);
        }
      }
      lines.push(`[${formatMs(cursorMs)}] 一级标题：${item.heading}`);
      cursorMs += 1000;
      continue;
    }

    if (item.chineseQuestion) {
      lines.push(`[${formatMs(cursorMs)}] 题干：${item.chineseQuestion.replace(/\n/g, ' ')}`);
      cursorMs += estimateSpeakMs(item.chineseQuestion);
    }

    const cues = item.audioCues.filter(
      (cue) => cue.position !== 'before-heading' && !(cue.kind === 'sound-effect' && cue.label.includes('结尾'))
    );
    for (const cue of cues) {
      if (cue.kind === 'pause') {
        cursorMs += cue.durationMs ?? 0;
        lines.push(`[${formatMs(cursorMs)}] ${cue.label}`);
      } else if (cue.kind === 'sound-effect' && cue.position === 'after-question') {
        cursorMs += cue.durationMs ?? 500;
        lines.push(`[${formatMs(cursorMs)}] ${cue.label}`);
      }
    }

    if (item.maleVoiceLine) {
      lines.push(`[${formatMs(cursorMs)}] 男声：${item.maleVoiceLine}`);
      cursorMs += estimateSpeakMs(item.maleVoiceLine);
    }

    const betweenVoices = item.audioCues.find((cue) => cue.position === 'between-voices');
    if (item.maleVoiceLine && item.femaleVoiceLine && betweenVoices) {
      cursorMs += betweenVoices.durationMs ?? 2000;
      lines.push(`[${formatMs(cursorMs)}] 男声与女声之间固定停顿2秒`);
    }

    if (item.femaleVoiceLine) {
      lines.push(`[${formatMs(cursorMs)}] 女声：${item.femaleVoiceLine}`);
      cursorMs += estimateSpeakMs(item.femaleVoiceLine);
    }

    const endingCues = item.audioCues.filter(
      (cue) => cue.kind === 'sound-effect' && cue.position === 'other' && cue.label.includes('结尾')
    );
    if (endingCues.length > 0) {
      cursorMs += endingCues[0].durationMs ?? 500;
      lines.push(`[${formatMs(cursorMs)}] ${endingCues[0].label}`);
    }
  }

  return lines.join('\n');
}

function estimateSpeakMs(text: string): number {
  const chars = text.replace(/\s/g, '').length;
  return Math.round(chars * 180);
}

function formatMs(totalMs: number): string {
  const seconds = Math.floor(totalMs / 1000);
  const ms = totalMs % 1000;
  const minutes = Math.floor(seconds / 60);
  const remainSeconds = seconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(remainSeconds).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

export function buildTtsScript(items: GeneratedItem[]): string {
  const lines: string[] = [];
  let lastHeading: string | undefined;

  for (const item of items) {
    if (item.heading) {
      if (item.heading !== lastHeading) {
        lastHeading = item.heading;
        lines.push(`# ${item.heading}`);
        lines.push('');
      }
      continue;
    }
    if (item.chineseQuestion) {
      lines.push(item.chineseQuestion);
      lines.push('');
    }
    if (item.maleVoiceLine) {
      lines.push(`[男声] ${item.maleVoiceLine}`);
    }
    if (item.femaleVoiceLine) {
      lines.push(`[女声] ${item.femaleVoiceLine}`);
    }
    lines.push('');
  }
  return lines.join('\n').trim();
}
