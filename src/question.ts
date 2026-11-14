import { extractEnglishSentences, parseVoiceFromLine } from './extract';
import { AudioCue, GeneratedItem, VoiceType } from './types';

const QUESTION_END_PAUSE_MS = 5000;
const BETWEEN_VOICES_PAUSE_MS = 2000;

function toPlaceholder(word: string): string {
  return word.toLowerCase();
}

export function makeChineseQuestion(sentence: string, index: number): string {
  const normalized = sentence.replace(/\s+/g, ' ').trim();
  const words = normalized.split(' ');
  if (words.length <= 1) {
    return `第 ${index + 1} 题：请翻译这句话：${normalized}`;
  }

  const blankIndex = Math.max(0, Math.floor(words.length / 2));
  const blankWord = words[blankIndex];
  const options = [
    toPlaceholder(blankWord),
    ...words
      .filter((word, i) => i !== blankIndex)
      .slice(0, 3)
      .map(toPlaceholder)
  ];
  const shown = words.map((word, i) => (i === blankIndex ? '____' : word)).join(' ');

  return [
    `第 ${index + 1} 题：完成下面的英文句子。`,
    `英文原句：${normalized}`,
    `填空形式：${shown}`,
    `备选词：${[...new Set(options)].join(' / ')}`,
    `答案：${blankWord}`
  ].join('\n');
}

export function audioCuesForHeading(heading?: string): AudioCue[] {
  if (!heading) {
    return [];
  }
  return [
    {
      kind: 'sound-effect',
      position: 'before-heading',
      label: '标题前固定音效1',
      sourceFile: 'sfx1.wav'
    }
  ];
}

export function audioCuesForItem(index: number): AudioCue[] {
  return [
    {
      kind: 'pause',
      position: 'after-question',
      label: '题干结束后固定停顿5秒',
      durationMs: QUESTION_END_PAUSE_MS
    },
    {
      kind: 'sound-effect',
      position: 'after-question',
      label: `第 ${index} 题结束叮咚声`,
      sourceFile: 'ding.wav'
    },
    {
      kind: 'pause',
      position: 'between-voices',
      label: '男声与女声之间固定停顿2秒',
      durationMs: BETWEEN_VOICES_PAUSE_MS
    }
  ];
}

export function audioCuesForEnding(): AudioCue[] {
  return [
    {
      kind: 'sound-effect',
      position: 'other',
      label: '结尾固定音效2',
      sourceFile: 'sfx2.wav'
    }
  ];
}

export function generateItems(source: string): GeneratedItem[] {
  const sentences = extractEnglishSentences(source);
  let questionIndex = 0;

  return sentences.map((sentence) => {
    questionIndex += 1;
    const cues: AudioCue[] = [...audioCuesForItem(questionIndex)];
    return {
      id: `item-${questionIndex}`,
      index: questionIndex,
      chineseQuestion: makeChineseQuestion(sentence, questionIndex),
      englishSentence: sentence,
      ttsPayload: sentence,
      audioCues: cues,
      maleVoiceLine: sentence,
      femaleVoiceLine: sentence
    };
  });
}

export function generateItemsWithHeadings(source: string): GeneratedItem[] {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const items: GeneratedItem[] = [];
  let currentHeading: string | undefined;
  let questionIndex = 0;

  for (const rawLine of lines) {
    const markdownHeading = rawLine.match(/^#\s+(.+)$/);
    const chineseSection = rawLine.match(/^([一二三四五六七八九十]+)[、．.]\s*(.+)$/);
    const headingMatch = markdownHeading || chineseSection;
    if (headingMatch) {
      const newHeading = markdownHeading ? markdownHeading[1].trim() : `${chineseSection![1]}、${chineseSection![2]}`.trim();
      if (newHeading !== currentHeading) {
        currentHeading = newHeading;
        const headingCues = audioCuesForHeading(currentHeading);
        if (headingCues.length > 0) {
          items.push({
            id: `heading-${items.length + 1}`,
            index: 0,
            heading: currentHeading,
            chineseQuestion: '',
            englishSentence: '',
            ttsPayload: '',
            audioCues: headingCues,
            maleVoiceLine: undefined,
            femaleVoiceLine: undefined
          });
        }
      }
      continue;
    }

    const { text, voiceType } = parseVoiceFromLine(rawLine);
    if (!text) continue;

    const sentences = extractEnglishSentences(text);
    let firstSentenceOfLine = true;
    for (const sentence of sentences) {
      questionIndex += 1;
      const headingCues = audioCuesForHeading(currentHeading);
      const itemCues = audioCuesForItem(questionIndex);
      const cues: AudioCue[] = [
        ...(firstSentenceOfLine ? headingCues : []),
        ...itemCues
      ];
      firstSentenceOfLine = false;

      let maleLine: string | undefined;
      let femaleLine: string | undefined;
      let resolvedVoice: VoiceType | undefined = voiceType;

      if (voiceType === 'male') {
        maleLine = sentence;
        femaleLine = undefined;
      } else if (voiceType === 'female') {
        maleLine = undefined;
        femaleLine = sentence;
      } else {
        maleLine = sentence;
        femaleLine = sentence;
      }

      items.push({
        id: `item-${questionIndex}`,
        index: questionIndex,
        heading: undefined,
        chineseQuestion: makeChineseQuestion(sentence, questionIndex),
        englishSentence: sentence,
        ttsPayload: sentence,
        audioCues: cues,
        voiceType: resolvedVoice,
        maleVoiceLine: maleLine,
        femaleVoiceLine: femaleLine
      });
    }
  }

  const lastItem = items[items.length - 1];
  if (lastItem && lastItem.index !== 0) {
    const hasEnding = lastItem.audioCues.some(
      (cue) => cue.kind === 'sound-effect' && cue.position === 'other' && cue.label.includes('结尾')
    );
    if (!hasEnding) {
      lastItem.audioCues = [...lastItem.audioCues, ...audioCuesForEnding()];
    }
  }

  return items;
}
