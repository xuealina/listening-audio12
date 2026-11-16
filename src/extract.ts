export interface ExtractedBlock {
  heading?: string;
  paragraph?: string;
}

/** 去掉行首/行内 [男声]/[女声] 等音色指令标签，只保留真正要朗读的文本。 */
export function stripVoiceTags(input: string): string {
  return input.replace(/\[(男声|女声)\]\s*/g, '');
}

export function extractEnglishSentences(input: string): string[] {
  const clean = stripVoiceTags(input)
    .replace(/\r\n/g, '\n')
    .trim();
  const parts = clean.split(/(?<=[.!?])\s+(?=[A-Z(])|\n+/g);
  return parts
    .map((part) => part.replace(/\s+/g, ' ').trim())
    .filter((part) => /[A-Za-z]{2,}/.test(part) && part.length > 0);
}

export function extractBlocks(input: string): ExtractedBlock[] {
  const lines = input.replace(/\r\n/g, '\n').split('\n');
  const blocks: ExtractedBlock[] = [];
  for (const line of lines) {
    const headingMatch = line.match(/^#\s+(.+)$/);
    if (headingMatch) {
      blocks.push({ heading: headingMatch[1].trim() });
      continue;
    }
    const text = line.trim();
    if (text.length > 0) {
      blocks.push({ paragraph: text });
    }
  }
  return blocks;
}

export function parseVoiceFromLine(line: string): { text: string; voiceType?: 'male' | 'female' } {
  const voiceMatch = line.match(/^\[(男声|女声)\]\s*(.*)$/);
  if (voiceMatch) {
    return { text: voiceMatch[2].trim(), voiceType: voiceMatch[1] === '男声' ? 'male' : 'female' };
  }
  return { text: line.trim() };
}
