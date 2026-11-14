export type VoiceType = 'male' | 'female' | 'auto';

export interface AudioCue {
  kind: 'sound-effect' | 'pause';
  position: 'before-heading' | 'after-question' | 'between-voices' | 'other';
  label: string;
  durationMs?: number;
  sourceFile?: string;
}

export interface GeneratedItem {
  id: string;
  index: number;
  heading?: string;
  chineseQuestion: string;
  englishSentence: string;
  ttsPayload: string;
  audioCues: AudioCue[];
  voiceType?: VoiceType;
  maleVoiceLine?: string;
  femaleVoiceLine?: string;
}

export interface GeneratedResult {
  source: string;
  generatedAt: string;
  items: GeneratedItem[];
}
