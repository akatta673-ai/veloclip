import { FFmpeg } from '@ffmpeg/ffmpeg';
import { toBlobURL } from '@ffmpeg/util';

export const RESOLUTIONS = {
  '360p': { width: 360, height: 640, label: '360p Fast Preview' },
  '720p': { width: 720, height: 1280, label: '720p HD Social' },
  '1080p': { width: 1080, height: 1920, label: '1080p Full HD (Pro)' },
};

export const CAPTION_STYLES = {
  viralYellow: { name: 'Viral Yellow & White', primary: '#FACC15', ffmpegColor: '0xFACC15' },
  cyberGreen: { name: 'Cyber Green & White', primary: '#4ADE80', ffmpegColor: '0x4ADE80' },
  electricCyan: { name: 'Electric Cyan & Yellow', primary: '#22D3EE', ffmpegColor: '0x22D3EE' },
  creatorPink: { name: 'Creator Pink & White', primary: '#F472B6', ffmpegColor: '0xF472B6' },
};

let ffmpegInstance = null;
let isLoaded = false;
let isFontLoaded = false;

export function escapeDrawtext(text) {
  return String(text || '')
    .trim()
    .toUpperCase()
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    .replace(/'/g, '')
    .replace(/"/g, '')
    .replace(/%/g, '\\%')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]');
}

export async function getFFmpegInstance(onStatus) {
  if (isLoaded && ffmpegInstance) return ffmpegInstance;

  const supportsMT = typeof window !== 'undefined' && window.crossOriginIsolated;
  onStatus?.(
    supportsMT
      ? 'Initializing multi-threaded FFmpeg engine...'
      : 'Initializing compatibility FFmpeg engine...'
  );

  const ffmpeg = new FFmpeg();

  if (supportsMT) {
    const baseURL = 'https://unpkg.com/@ffmpeg/core-mt@0.12.6/dist/esm';
    await ffmpeg.load({
      coreURL: await toBlobURL(`${baseURL}/ffmpeg-core.js`, 'text/javascript'),
      wasmURL: await toBlobURL(`${baseURL}/ffmpeg-core.wasm`, 'application/wasm'),
      workerURL: await toBlobURL(`${baseURL}/ffmpeg-core.worker.js`, 'text/javascript'),
    });
  } else {
    const baseURL = 'https://unpkg.com/@ffmpeg/core@0.12.6/dist/esm';
    await ffmpeg.load({
      coreURL: await toBlobURL(`${baseURL}/ffmpeg-core.js`, 'text/javascript'),
      wasmURL: await toBlobURL(`${baseURL}/ffmpeg-core.wasm`, 'application/wasm'),
    });
  }

  ffmpegInstance = ffmpeg;
  isLoaded = true;
  return ffmpeg;
}

export async function ensureCaptionFont(ffmpeg) {
  if (isFontLoaded) return true;
  const fontSources = [
    '/fonts/Montserrat-Bold.ttf',
    'https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/montserrat/Montserrat%5Bwght%5D.ttf',
  ];

  for (const url of fontSources) {
    try {
      const res = await fetch(url);
      if (!res.ok) continue;
      const buf = await res.arrayBuffer();
      if (buf.byteLength > 10000) {
        await ffmpeg.writeFile('font.ttf', new Uint8Array(buf));
        isFontLoaded = true;
        return true;
      }
    } catch (_) {
      // Try next font source
    }
  }
  return false;
}

export async function extractAudioProxy(ffmpeg, inputPath) {
  const exitCode = await ffmpeg.exec([
    '-i', inputPath,
    '-vn',
    '-ac', '1',
    '-ar', '16000',
    '-b:a', '32k',
    'proxy_audio.mp3',
  ]);

  if (exitCode !== 0) {
    throw new Error('Could not extract audio track. Ensure the video has an active audio stream.');
  }

  const audioData = await ffmpeg.readFile('proxy_audio.mp3');
  await ffmpeg.deleteFile('proxy_audio.mp3');
  return new Blob([audioData.buffer], { type: 'audio/mpeg' });
}

export async function renderSingleClip({
  ffmpeg,
  inputPath,
  clip,
  videoDuration,
  resolution,
  verticalCrop,
  subjectCentered,
  clearVoice,
  wordCaptions,
  captionTheme,
  includeWatermark = true,
}) {
  const hasFont = wordCaptions || includeWatermark ? await ensureCaptionFont(ffmpeg) : false;
  const { width: targetW, height: targetH } = RESOLUTIONS[resolution] || RESOLUTIONS['720p'];
  const activeTheme = CAPTION_STYLES[captionTheme] || CAPTION_STYLES.viralYellow;

  const safeStart = Math.max(0, Math.min(Number(clip.startTime) || 0, Math.max(0, videoDuration - 4)));
  const rawDur = (Number(clip.endTime) || safeStart + 15) - safeStart;
  const clipDuration = Math.max(4, Math.min(30, rawDur, videoDuration - safeStart));

  const fontSize = Math.round(targetW * 0.082);
  const borderW = Math.max(3, Math.round(fontSize * 0.1));

  const filters = [];
  if (verticalCrop) {
    const ratio = subjectCentered ? Math.max(0.2, Math.min(0.8, clip.subjectOffsetRatio || 0.5)) : 0.5;
    filters.push(`crop=trunc(ih*9/16/2)*2:trunc(ih/2)*2:trunc((iw-ih*9/16)*${ratio.toFixed(2)}/2)*2:0`);
  }
  filters.push(`scale=${targetW}:${targetH}:flags=fast_bilinear`);

  if (wordCaptions && hasFont && Array.isArray(clip.captions)) {
    for (const c of clip.captions) {
      const safeText = escapeDrawtext(c.text);
      if (!safeText) continue;

      const normStart = Math.max(0, Number(c.startOffset) || 0);
      const normEnd = Math.min(clipDuration, Number(c.endOffset) || 0);

      if (normEnd > normStart && normStart < clipDuration) {
        filters.push(
          `drawtext=fontfile=font.ttf:text='${safeText}':fontcolor=${activeTheme.ffmpegColor}:fontsize=${fontSize}:borderw=${borderW}:bordercolor=black:shadowcolor=black@0.8:shadowx=2:shadowy=3:x=(w-text_w)/2:y=h*0.76:enable='between(t,${normStart.toFixed(2)},${normEnd.toFixed(2)})'`
        );
      }
    }
  }

  // Subtle growth-loop watermark for Free tier exports
  if (includeWatermark && hasFont) {
    const wmSize = Math.max(14, Math.round(targetW * 0.032));
    filters.push(
      `drawtext=fontfile=font.ttf:text='VELOCLIP':fontcolor=white@0.45:fontsize=${wmSize}:borderw=1:bordercolor=black@0.4:x=w-text_w-20:y=24`
    );
  }

  const audioFilters = clearVoice
    ? ['-af', 'highpass=f=85,lowpass=f=8000,dynaudnorm=f=150:g=15']
    : [];

  const outputName = `veloclip_${clip.id}_${Date.now()}.mp4`;

  const exitCode = await ffmpeg.exec([
    '-ss', safeStart.toFixed(2),
    '-t', clipDuration.toFixed(2),
    '-i', inputPath,
    '-vf', filters.join(','),
    ...audioFilters,
    '-c:v', 'libx264',
    '-preset', 'ultrafast',
    '-crf', '24',
    '-threads', '2',
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    '-b:a', '128k',
    '-movflags', '+faststart',
    outputName,
  ]);

  if (exitCode !== 0) {
    throw new Error(`FFmpeg encoding failed (code ${exitCode}). Try 720p quality.`);
  }

  const renderedData = await ffmpeg.readFile(outputName);
  await ffmpeg.deleteFile(outputName);

  if (!renderedData || renderedData.byteLength < 1024) {
    throw new Error('Rendered clip was empty (0 KB). Try 720p quality or a shorter duration.');
  }

  return {
    url: URL.createObjectURL(new Blob([renderedData.buffer], { type: 'video/mp4' })),
    duration: clipDuration.toFixed(1),
  };
}