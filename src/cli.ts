import { readFileSync, writeFileSync } from 'fs';
import { resolve } from 'path';
import { generateItemsWithHeadings } from './question';
import { buildAudioTimeline, buildTtsScript } from './audio';
import { renderAudioFiles, buildConcatPlan } from './tts';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const command = args[0];
  const inputPath = args[1];
  const outputPath = args[2];

  if (!command || !['generate', 'timeline', 'tts', 'audio'].includes(command)) {
    console.error('Usage: ts-node src/cli.ts <generate|timeline|tts|audio> <input.txt> [output.txt|outDir]');
    process.exit(1);
  }

  if (!inputPath) {
    console.error('Missing input path.');
    process.exit(1);
  }

  const source = readFileSync(resolve(inputPath), 'utf8');
  const allItems = generateItemsWithHeadings(source);
  const items = allItems.filter((item) => item.index !== 0);
  let content = '';

  if (command === 'generate') {
    const sections: string[] = [];
    let currentHeading: string | undefined;
    let emittedHeadingFor: string | undefined;

    for (const item of allItems) {
      if (item.index === 0 && item.heading) {
        currentHeading = item.heading;
        sections.push(`# ${item.heading}`);
        emittedHeadingFor = item.heading;
        continue;
      }

      if (currentHeading && currentHeading !== emittedHeadingFor) {
        sections.push(`# ${currentHeading}`);
        emittedHeadingFor = currentHeading;
      }

      const cueLines = item.audioCues
        .filter((cue) => cue.position !== 'before-heading')
        .map((cue) => `- ${cue.label}`)
        .filter((line, i, arr) => arr.indexOf(line) === i)
        .join('\n');
      sections.push(
        [
          item.chineseQuestion,
          item.englishSentence ? `英文句子：${item.englishSentence}` : '',
          item.maleVoiceLine ? `[男声] ${item.maleVoiceLine}` : '',
          item.femaleVoiceLine ? `[女声] ${item.femaleVoiceLine}` : '',
          cueLines,
          ''
        ]
          .filter(Boolean)
          .join('\n')
      );
    }
    content = sections.join('\n');
  } else if (command === 'timeline') {
    content = buildAudioTimeline(allItems);
  } else if (command === 'tts') {
    content = buildTtsScript(allItems);
  } else if (command === 'audio') {
    const outDir = outputPath ? resolve(outputPath) : resolve('audio-output');
    const files = await renderAudioFiles({ outDir, items: allItems });
    const concat = buildConcatPlan(outDir, allItems);
    const concatFile = resolve(outDir, 'concat.txt');
    writeFileSync(concatFile, concat.join('\n'));
    console.log(`Rendered ${files.length} audio files into ${outDir}`);
    console.log(`Concat plan written to ${concatFile}`);
    console.log('Next: ffmpeg -f concat -safe 0 -i concat.txt -c copy output.mp3 (insert silent pauses per manifest)');
    return;
  }

  if (outputPath) {
    writeFileSync(resolve(outputPath), content, 'utf8');
    console.log(`Written to ${outputPath}`);
  } else {
    console.log(content);
  }
}

main();
