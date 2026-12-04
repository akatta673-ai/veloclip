import React, { useState, useRef, useEffect } from 'react';
import { GoogleGenAI, Type, createPartFromUri } from '@google/genai';
import { FFmpeg } from '@ffmpeg/ffmpeg';
import { fetchFile, toBlobURL } from '@ffmpeg/util';
import {
  Scissors,
  Sparkles,
  Download,
  Share2,
  Loader2,
  Type as TypeIcon,
  Hash,
  Clock,
  KeyRound,
  UploadCloud,
  Smartphone,
  Captions,
  CheckCircle2,
  AlertCircle,
  ShieldCheck,
  X,
  Focus,
  Hd,
  AudioLines,
  ExternalLink,
  Copy,
  Check,
  Trash2,
} from 'lucide-react';

// ============================================================================
// OWNER BRANDING SETTINGS — Ready for Public Deployment
// ============================================================================
const BRAND_CONFIG = {
  appName: 'VeloClip',
  tagline:
    'Turn long videos into subject-centered 9:16 TikToks, Reels & Shorts (360p to 1080p) with crystal-clear voice and colorful captions.',
  ownerName: 'Atta',
  contactEmail: 'akatta673@gmail.com',
  year: new Date().getFullYear(),
};

const CAPTION_THEMES = {
  hormozi: {
    name: 'Viral Yellow & White',
    primary: '#FFFFFF',
    highlight: '#FFE600',
    swatch: 'linear-gradient(135deg, #ffffff 50%, #FFE600 50%)',
  },
  neon: {
    name: 'Cyber Green & White',
    primary: '#FFFFFF',
    highlight: '#00FF66',
    swatch: 'linear-gradient(135deg, #ffffff 50%, #00FF66 50%)',
  },
  cyan: {
    name: 'Electric Cyan & Yellow',
    primary: '#FFE600',
    highlight: '#00E5FF',
    swatch: 'linear-gradient(135deg, #FFE600 50%, #00E5FF 50%)',
  },
  pink: {
    name: 'Creator Pink & White',
    primary: '#FFFFFF',
    highlight: '#FF2E93',
    swatch: 'linear-gradient(135deg, #ffffff 50%, #FF2E93 50%)',
  },
};

const DURATION_OPTIONS = [
  { value: 'auto', label: '12s – 22s (Auto Viral Mix)', min: 12, max: 22 },
  { value: '12', label: '12 Seconds', min: 12, max: 12 },
  { value: '15', label: '15 Seconds', min: 15, max: 15 },
  { value: '18', label: '18 Seconds', min: 18, max: 18 },
  { value: '20', label: '20 Seconds', min: 20, max: 20 },
  { value: '22', label: '22 Seconds', min: 22, max: 22 },
];

const QUALITY_OPTIONS = {
  '1080p': {
    label: '1080p Full HD (Ultra Sharp)',
    shortSide: 1080,
    longSide: 1920,
    crf: '18',
    canvasBitrate: 8_500_000,
    audioBitrate: '192k',
  },
  '720p': {
    label: '720p HD (Balanced)',
    shortSide: 720,
    longSide: 1280,
    crf: '21',
    canvasBitrate: 4_800_000,
    audioBitrate: '160k',
  },
  '480p': {
    label: '480p Standard (Fast Render)',
    shortSide: 480,
    longSide: 854,
    crf: '23',
    canvasBitrate: 2_500_000,
    audioBitrate: '128k',
  },
  '360p': {
    label: '360p Data Saver (Ultra Fast)',
    shortSide: 360,
    longSide: 640,
    crf: '25',
    canvasBitrate: 1_400_000,
    audioBitrate: '128k',
  },
};

// 5 active Flash/Hydrogen models for maximum free-tier daily quota resilience
const GEMINI_MODELS = [
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
];

const STORAGE_KEY = 'veloclip_saved_api_key';

export default function App() {
  // Detect mobile vs PC to apply smart memory & resolution defaults
  const isMobileDevice =
    typeof navigator !== 'undefined' &&
    /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);

  const maxSafeFileMB = isMobileDevice ? 200 : 500;
  const warnFileMB = isMobileDevice ? 100 : 250;

  const [apiKey, setApiKey] = useState(() => {
    try {
      return localStorage.getItem(STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [rememberKey, setRememberKey] = useState(() => {
    try {
      return Boolean(localStorage.getItem(STORAGE_KEY));
    } catch {
      return false;
    }
  });

  const [videoFile, setVideoFile] = useState(null);
  const [clipCount, setClipCount] = useState(isMobileDevice ? 3 : 5);
  const [clipDuration, setClipDuration] = useState('auto');
  const [exportQuality, setExportQuality] = useState(isMobileDevice ? '720p' : '1080p');
  const [subjectCenter, setSubjectCenter] = useState(true);
  const [cleanVoice, setCleanVoice] = useState(true);
  const [status, setStatus] = useState('');
  const [statusType, setStatusType] = useState('info');
  const [progress, setProgress] = useState(0);
  const [clips, setClips] = useState([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [cropVertical, setCropVertical] = useState(true);
  const [burnCaptions, setBurnCaptions] = useState(true);
  const [captionTheme, setCaptionTheme] = useState('hormozi');
  const [showPrivacy, setShowPrivacy] = useState(false);
  const [copiedIdx, setCopiedIdx] = useState(null);

  const ffmpegRef = useRef(new FFmpeg());
  const ffmpegLoadedRef = useRef(false);

  // Sync API key with localStorage if user opts in
  useEffect(() => {
    try {
      if (rememberKey && apiKey.trim()) {
        localStorage.setItem(STORAGE_KEY, apiKey.trim());
      } else if (!rememberKey) {
        localStorage.removeItem(STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors in private browsing mode
    }
  }, [apiKey, rememberKey]);

  const handleClearSavedKey = () => {
    setApiKey('');
    setRememberKey(false);
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore
    }
  };

  const updateStatus = (msg, type = 'info', pct = null) => {
    setStatus(msg);
    setStatusType(type);
    if (typeof pct === 'number') setProgress(pct);
  };

  const formatReadableError = (err) => {
    const raw = String(err?.message || err || 'Unknown error occurred.');
    if (raw.includes('API_KEY_INVALID') || raw.includes('API key not valid') || raw.includes('400')) {
      return 'Invalid API Key. Please click "Get a free API key" above and paste a valid Google AI Studio key.';
    }
    if (raw.includes('429') || raw.includes('RESOURCE_EXHAUSTED') || raw.includes('quota')) {
      return 'All 5 backup AI models reached their free daily/minute quota on this API key. Please try again later or use another key.';
    }
    if (raw.includes('503') || raw.includes('UNAVAILABLE') || raw.includes('high demand')) {
      return 'AI servers are experiencing heavy traffic right now. Please wait 30 seconds and try again.';
    }
    if (raw.includes('Out of memory') || raw.includes('memory access out of bounds')) {
      return `Your ${isMobileDevice ? 'phone' : 'browser'} ran out of memory processing this video. Try 720p/480p quality or a smaller video file.`;
    }
    return raw.length > 260 ? `${raw.slice(0, 260)}...` : raw;
  };

  const handleFileChange = (e) => {
    const file = e.target.files?.[0] || null;
    if (!file) {
      setVideoFile(null);
      return;
    }

    const sizeMB = file.size / (1024 * 1024);
    if (sizeMB > maxSafeFileMB) {
      alert(
        `This video is ${sizeMB.toFixed(0)} MB, which exceeds the ${maxSafeFileMB} MB safe browser memory limit on ${
          isMobileDevice ? 'mobile devices' : 'this device'
        }. Please choose or compress a smaller video file.`
      );
      e.target.value = '';
      setVideoFile(null);
      return;
    }

    setVideoFile(file);
    if (sizeMB > warnFileMB) {
      updateStatus(
        `Large file selected (${sizeMB.toFixed(0)} MB). Keep this screen awake while rendering; files under ${warnFileMB} MB process fastest.`,
        'info'
      );
    } else if (statusType === 'error') {
      setStatus('');
    }
  };

  const loadFFmpeg = async () => {
    const ffmpeg = ffmpegRef.current;
    if (!ffmpegLoadedRef.current) {
      updateStatus('Loading browser video & audio engine (FFmpeg WASM)...', 'info', 8);
      const baseURL = 'https://unpkg.com/@ffmpeg/core@0.12.6/dist/esm';
      await ffmpeg.load({
        coreURL: await toBlobURL(`${baseURL}/ffmpeg-core.js`, 'text/javascript'),
        wasmURL: await toBlobURL(`${baseURL}/ffmpeg-core.wasm`, 'application/wasm'),
      });
      ffmpegLoadedRef.current = true;
    }
  };

  // Build subject-centered crop + Lanczos scaling filter (360p to 1080p)
  const buildVideoFilterChain = (focusXPercent) => {
    const quality = QUALITY_OPTIONS[exportQuality] || QUALITY_OPTIONS['720p'];

    if (cropVertical) {
      const ratio = subjectCenter
        ? Math.min(1, Math.max(0, (Number(focusXPercent) || 50) / 100))
        : 0.5;

      const cropExpr = `crop=w='min(iw,trunc(ih*(9/16)/2)*2)':h='trunc(ih/2)*2':x='max(0,min(iw-ow,trunc(iw*${ratio.toFixed(3)}-ow/2)))':y=0`;
      const scaleExpr = `scale=${quality.shortSide}:${quality.longSide}:flags=lanczos,setsar=1`;
      return `${cropExpr},${scaleExpr}`;
    }

    return `scale='if(gte(iw,ih),${quality.longSide},-2)':'if(gte(iw,ih),-2,${quality.longSide})':flags=lanczos,setsar=1`;
  };

  // Broadcast vocal chain: removes low hum, high hiss, spectral room noise & boosts vocal clarity
  const buildAudioFilterChain = () => {
    if (!cleanVoice) return null;
    return [
      'highpass=f=85',
      'lowpass=f=12000',
      'afftdn=nf=-25',
      'equalizer=f=3000:t=q:w=1.4:g=3.5',
      'acompressor=threshold=-20dB:ratio=3:attack=5:release=60:makeup=2',
      'loudnorm=I=-14:TP=-1.5:LRA=11',
    ].join(',');
  };

  // Split any longer caption chunk into strict 1-to-2 word frames with proportional timing
  const normalizeToTwoWordCaptions = (captions) => {
    const result = [];
    for (const cap of captions || []) {
      const words = String(cap.text || '').trim().split(/\s+/).filter(Boolean);
      if (words.length === 0) continue;

      const start = Math.max(0, Number(cap.start) || 0);
      const end = Math.max(start + 0.25, Number(cap.end) || start + 0.8);

      if (words.length <= 2) {
        result.push({
          text: words.join(' '),
          highlightWord: cap.highlightWord || words[words.length - 1],
          start,
          end,
        });
      } else {
        const pairs = [];
        for (let i = 0; i < words.length; i += 2) {
          pairs.push(words.slice(i, i + 2));
        }
        const sliceDur = (end - start) / pairs.length;
        pairs.forEach((pair, idx) => {
          result.push({
            text: pair.join(' '),
            highlightWord: pair[pair.length - 1],
            start: start + idx * sliceDur,
            end: start + (idx + 1) * sliceDur,
          });
        });
      }
    }
    return result;
  };

  // Draw 1-to-2 bold colorful words just above bottom center, strictly bounded inside the frame
  const drawCaptionOverlay = (ctx, width, height, cap, theme) => {
    if (!cap || !cap.text) return;

    const words = String(cap.text).toUpperCase().trim().split(/\s+/).filter(Boolean).slice(0, 2);
    if (words.length === 0) return;

    const targetHighlight = String(cap.highlightWord || '').toUpperCase().trim();
    let highlightIdx = words.findIndex((w) => targetHighlight && w.includes(targetHighlight));
    if (highlightIdx === -1) {
      highlightIdx = words.length - 1;
    }

    const lineWords = words.map((w, i) => ({ word: w, isHighlight: i === highlightIdx }));

    const maxSafeWidth = width * 0.84;
    let fontSize = Math.round(Math.min(height * 0.044, width * 0.082));

    ctx.save();
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;

    const measureTotalWidth = (size) => {
      ctx.font = `900 ${size}px Impact, "Arial Black", "Segoe UI", sans-serif`;
      const spaceW = ctx.measureText(' ').width * 1.15;
      const wordsW = lineWords.reduce((sum, item) => sum + ctx.measureText(item.word).width, 0);
      return wordsW + spaceW * (lineWords.length - 1);
    };

    let totalWidth = measureTotalWidth(fontSize);
    while (totalWidth > maxSafeWidth && fontSize > 12) {
      fontSize -= 2;
      totalWidth = measureTotalWidth(fontSize);
    }

    const y = height * 0.86;
    const spaceWidth = ctx.measureText(' ').width * 1.15;
    let cursorX = (width - totalWidth) / 2;

    lineWords.forEach((item) => {
      const wordW = ctx.measureText(item.word).width;

      ctx.shadowColor = 'rgba(0, 0, 0, 0.92)';
      ctx.shadowBlur = Math.round(fontSize * 0.18);
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = Math.round(fontSize * 0.08);
      ctx.lineWidth = Math.max(3, Math.round(fontSize * 0.17));
      ctx.strokeStyle = '#000000';
      ctx.strokeText(item.word, cursorX, y);

      ctx.shadowColor = 'transparent';
      ctx.fillStyle = item.isHighlight ? theme.highlight : theme.primary;
      ctx.fillText(item.word, cursorX, y);

      cursorX += wordW + spaceWidth;
    });

    ctx.restore();
  };

  // Burn captions using HTML5 Canvas + MediaRecorder at selected resolution bitrate
  const burnCaptionsWithCanvas = async (
    ffmpeg,
    trimName,
    outputName,
    rawCaptions,
    activeTheme,
    qualityCfg
  ) => {
    const captions = normalizeToTwoWordCaptions(rawCaptions);
    const trimmedBytes = await ffmpeg.readFile(trimName);
    const trimmedBlob = new Blob([trimmedBytes.buffer], { type: 'video/mp4' });
    const trimmedUrl = URL.createObjectURL(trimmedBlob);

    try {
      const videoEl = document.createElement('video');
      videoEl.src = trimmedUrl;
      videoEl.muted = true;
      videoEl.playsInline = true;
      videoEl.preload = 'auto';

      await new Promise((resolve, reject) => {
        videoEl.onloadedmetadata = resolve;
        videoEl.onerror = () => reject(new Error('Failed to load trimmed clip for captioning.'));
      });

      const width = videoEl.videoWidth || qualityCfg.shortSide;
      const height = videoEl.videoHeight || qualityCfg.longSide;
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';

      const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
        ? 'video/webm;codecs=vp9'
        : MediaRecorder.isTypeSupported('video/webm;codecs=vp8')
        ? 'video/webm;codecs=vp8'
        : 'video/webm';

      const stream = canvas.captureStream(30);
      const recorder = new MediaRecorder(stream, {
        mimeType,
        videoBitsPerSecond: qualityCfg.canvasBitrate,
      });

      const chunks = [];
      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };

      const recordingDone = new Promise((resolve) => {
        recorder.onstop = resolve;
      });

      recorder.start(100);
      await videoEl.play();

      await new Promise((resolve) => {
        const timerId = setInterval(() => {
          if (videoEl.ended || videoEl.paused) {
            clearInterval(timerId);
            resolve();
            return;
          }
          ctx.drawImage(videoEl, 0, 0, width, height);

          const t = videoEl.currentTime;
          const activeCap = captions.find(
            (c) => t >= Number(c.start || 0) && t <= Number(c.end || 0)
          );
          if (activeCap) {
            drawCaptionOverlay(ctx, width, height, activeCap, activeTheme);
          }
        }, 33);
      });

      recorder.stop();
      await recordingDone;

      const captionedWebm = new Blob(chunks, { type: mimeType });
      await ffmpeg.writeFile('captioned.webm', await fetchFile(captionedWebm));

      await ffmpeg.exec([
        '-i',
        'captioned.webm',
        '-i',
        trimName,
        '-map',
        '0:v:0',
        '-map',
        '1:a:0?',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-preset',
        'veryfast',
        '-crf',
        qualityCfg.crf,
        '-c:a',
        'copy',
        '-shortest',
        '-movflags',
        '+faststart',
        '-y',
        outputName,
      ]);

      await ffmpeg.deleteFile('captioned.webm').catch(() => {});
    } finally {
      URL.revokeObjectURL(trimmedUrl);
    }
  };

  const analyzeVideoWithGemini = async (file) => {
    const ai = new GoogleGenAI({ apiKey });

    updateStatus('Uploading video to AI engine...', 'info', 18);
    let uploadedFile = await ai.files.upload({
      file,
      config: { mimeType: file.type },
    });

    try {
      while (uploadedFile.state === 'PROCESSING') {
        updateStatus('AI is watching and listening to your video...', 'info', 28);
        await new Promise((res) => setTimeout(res, 4000));
        uploadedFile = await ai.files.get({ name: uploadedFile.name });
      }

      if (uploadedFile.state === 'FAILED') {
        throw new Error('AI failed to process this video file.');
      }

      const selectedDur =
        DURATION_OPTIONS.find((opt) => opt.value === clipDuration) || DURATION_OPTIONS[0];
      const durationInstruction =
        selectedDur.min === selectedDur.max
          ? `Each clip MUST be strictly ${selectedDur.min} seconds long (endSeconds - startSeconds = ${selectedDur.min}).`
          : `Each clip MUST be between ${selectedDur.min} and ${selectedDur.max} seconds long (endSeconds - startSeconds between ${selectedDur.min} and ${selectedDur.max}).`;

      const prompt = `Watch and listen carefully to this video and extract up to ${clipCount} (aim for exactly ${clipCount} if the video is long enough) of the most engaging, self-contained moments suitable for TikTok, Reels, or YouTube Shorts.
       CLIP DURATION & SUBJECT FRAMING RULES:
       - ${durationInstruction}
       - For each clip, estimate "subjectFocusX" (an integer from 0 to 100) representing the average horizontal center position of the main speaking person or focal subject in the frame (0 = far left edge, 50 = dead center, 100 = far right edge) so a 9:16 vertical crop keeps the speaker perfectly centered.
       CRITICAL VERBATIM CAPTION RULES:
       1. Transcribe the EXACT spoken words of the subject word-for-word without summarizing, paraphrasing, or skipping any words. (If spoken in English, keep the exact English words spoken; if spoken in another language, provide an exact word-for-word translation).
       2. Put STRICTLY 1 to 2 words maximum in each caption segment ("text") so the captions pop rapidly 1–2 words at a time.
       3. Provide exact "start" and "end" timestamps in seconds RELATIVE TO THE START OF THAT CLIP (starting at 0.0 up to the clip's duration) matching when those 1–2 words are actually spoken.
       4. Set "highlightWord" to the more impactful word of the 1–2 words.`;

      let lastError = null;

      for (const modelName of GEMINI_MODELS) {
        for (let attempt = 1; attempt <= 2; attempt++) {
          try {
            updateStatus(
              `Detecting subject framing & transcribing spoken words (${modelName})...`,
              'info',
              38
            );
            const response = await ai.models.generateContent({
              model: modelName,
              contents: [createPartFromUri(uploadedFile.uri, uploadedFile.mimeType), prompt],
              config: {
                responseMimeType: 'application/json',
                responseSchema: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      title: { type: Type.STRING },
                      startSeconds: { type: Type.NUMBER },
                      endSeconds: { type: Type.NUMBER },
                      subjectFocusX: { type: Type.NUMBER },
                      hookReason: { type: Type.STRING },
                      captions: {
                        type: Type.ARRAY,
                        items: {
                          type: Type.OBJECT,
                          properties: {
                            text: { type: Type.STRING },
                            highlightWord: { type: Type.STRING },
                            start: { type: Type.NUMBER },
                            end: { type: Type.NUMBER },
                          },
                          required: ['text', 'highlightWord', 'start', 'end'],
                        },
                      },
                    },
                    required: [
                      'title',
                      'startSeconds',
                      'endSeconds',
                      'subjectFocusX',
                      'hookReason',
                      'captions',
                    ],
                  },
                },
              },
            });

            return JSON.parse(response.text);
          } catch (err) {
            lastError = err;
            const msg = String(err?.message || '');
            const isQuotaExhausted =
              msg.includes('429') ||
              msg.includes('RESOURCE_EXHAUSTED') ||
              msg.includes('quota');
            const isBusy =
              msg.includes('503') ||
              msg.includes('UNAVAILABLE') ||
              msg.includes('high demand');

            if (isQuotaExhausted) {
              updateStatus(`${modelName} quota reached. Switching to backup model...`, 'info');
              break;
            }
            if (!isBusy) throw err;

            updateStatus(`${modelName} is busy. Switching model in 3s...`, 'info');
            await new Promise((res) => setTimeout(res, 3000));
          }
        }
      }

      throw (
        lastError ||
        new Error('AI servers are temporarily busy. Please try again in 1 minute.')
      );
    } finally {
      await ai.files.delete({ name: uploadedFile.name }).catch(() => {});
    }
  };

  const renderClipsLocally = async (file, suggestedClips) => {
    const ffmpeg = ffmpegRef.current;
    updateStatus('Preparing video in browser memory...', 'info', 48);
    await ffmpeg.writeFile('input.mp4', await fetchFile(file));

    const generated = [];
    const activeTheme = CAPTION_THEMES[captionTheme] || CAPTION_THEMES.hormozi;
    const selectedDur =
      DURATION_OPTIONS.find((opt) => opt.value === clipDuration) || DURATION_OPTIONS[0];
    const qualityCfg = QUALITY_OPTIONS[exportQuality] || QUALITY_OPTIONS['720p'];
    const audioFilter = buildAudioFilterChain();

    for (let i = 0; i < suggestedClips.length; i++) {
      const clip = suggestedClips[i];
      const startSec = Math.max(0, Number(clip.startSeconds) || 0);
      const rawDuration = (Number(clip.endSeconds) || startSec + selectedDur.min) - startSec;
      const duration = Math.min(selectedDur.max, Math.max(selectedDur.min, rawDuration));
      const actualEndSec = Number((startSec + duration).toFixed(1));
      const focusX = Math.min(100, Math.max(0, Math.round(Number(clip.subjectFocusX) || 50)));
      const trimName = `trim_${i + 1}.mp4`;
      const outputName = `clip_${i + 1}.mp4`;

      const basePct = 50 + Math.round((i / suggestedClips.length) * 48);
      updateStatus(
        `Rendering Clip ${i + 1} of ${suggestedClips.length} in ${exportQuality}${
          cleanVoice ? ' + Crisp Voice' : ''
        } (${duration.toFixed(0)}s)...`,
        'info',
        basePct
      );

      const videoFilter = buildVideoFilterChain(focusX);
      const ffmpegArgs = [
        '-ss',
        String(startSec),
        '-i',
        'input.mp4',
        '-t',
        String(duration),
        '-map',
        '0:v:0',
        '-map',
        '0:a:0?',
        '-vf',
        videoFilter,
        '-r',
        '30',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-preset',
        'veryfast',
        '-crf',
        qualityCfg.crf,
      ];

      if (audioFilter) {
        ffmpegArgs.push('-af', audioFilter);
      }

      ffmpegArgs.push(
        '-c:a',
        'aac',
        '-b:a',
        qualityCfg.audioBitrate,
        '-ar',
        '44100',
        '-ac',
        '2',
        '-movflags',
        '+faststart',
        '-y',
        trimName
      );

      await ffmpeg.exec(ffmpegArgs);

      if (burnCaptions && Array.isArray(clip.captions) && clip.captions.length > 0) {
        updateStatus(
          `Burning ${exportQuality} captions onto Clip ${i + 1} of ${suggestedClips.length}...`,
          'info',
          basePct + Math.round(24 / suggestedClips.length)
        );
        await burnCaptionsWithCanvas(
          ffmpeg,
          trimName,
          outputName,
          clip.captions,
          activeTheme,
          qualityCfg
        );
        await ffmpeg.deleteFile(trimName).catch(() => {});
      } else {
        const rawTrim = await ffmpeg.readFile(trimName);
        await ffmpeg.writeFile(outputName, rawTrim);
        await ffmpeg.deleteFile(trimName).catch(() => {});
      }

      const data = await ffmpeg.readFile(outputName);
      if (!data || data.byteLength < 1000) {
        throw new Error(`Clip #${i + 1} rendered empty (${data?.byteLength || 0} bytes).`);
      }

      const blob = new Blob([data], { type: 'video/mp4' });
      const url = URL.createObjectURL(blob);

      generated.push({
        ...clip,
        startSeconds: startSec,
        endSeconds: actualEndSec,
        durationSeconds: Math.round(duration),
        focusX,
        quality: exportQuality,
        voiceEnhanced: cleanVoice,
        blob,
        url,
        filename: `${clip.title.replace(/[^a-z0-9]/gi, '_').toLowerCase()}_${exportQuality}.mp4`,
      });
      await ffmpeg.deleteFile(outputName).catch(() => {});
    }

    await ffmpeg.deleteFile('input.mp4').catch(() => {});
    return generated;
  };

  const handleGenerate = async () => {
    if (!apiKey.trim()) return alert('Please paste your API key first.');
    if (!videoFile) return alert('Please select an MP4 or MOV video file.');

    setIsProcessing(true);
    setClips([]);
    setProgress(5);

    try {
      await loadFFmpeg();
      const suggestedClips = await analyzeVideoWithGemini(videoFile);
      const renderedClips = await renderClipsLocally(videoFile, suggestedClips);
      setClips(renderedClips);
      updateStatus(
        `Success! ${renderedClips.length} viral clip(s) generated in ${exportQuality}.`,
        'success',
        100
      );
    } catch (err) {
      console.error(err);
      updateStatus(`Error: ${formatReadableError(err)}`, 'error', 0);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleDownloadAll = () => {
    clips.forEach((clip, idx) => {
      setTimeout(() => {
        const link = document.createElement('a');
        link.href = clip.url;
        link.download = clip.filename;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
      }, idx * 450);
    });
  };

  // Native mobile/desktop share sheet support (WhatsApp, Reels, TikTok, Shorts)
  const handleShareClip = async (clip) => {
    try {
      const mp4File = new File([clip.blob], clip.filename, { type: 'video/mp4' });
      if (navigator.canShare && navigator.canShare({ files: [mp4File] })) {
        await navigator.share({
          title: clip.title,
          text: `${clip.title} — Created with ${BRAND_CONFIG.appName}`,
          files: [mp4File],
        });
      } else {
        const link = document.createElement('a');
        link.href = clip.url;
        link.download = clip.filename;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
      }
    } catch (err) {
      if (err?.name !== 'AbortError') {
        console.error('Share failed:', err);
      }
    }
  };

  const handleCopyCaption = (clip, idx) => {
    const text = `${clip.title}\n\n${clip.hookReason}\n#shorts #reels #tiktok #viral`;
    navigator.clipboard?.writeText(text);
    setCopiedIdx(idx);
    setTimeout(() => setCopiedIdx(null), 2000);
  };

  return (
    <div className="vc-page">
      <style>{`
        *, *::before, *::after { box-sizing: border-box; }
        body { margin: 0; background: #090d16; overflow-x: hidden; }
        @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
        .spin-icon { animation: spin 1s linear infinite; }

        .vc-page {
          min-height: 100dvh;
          background: radial-gradient(circle at 15% 15%, #311042 0%, #0f172a 45%, #090d16 100%);
          color: #f8fafc;
          font-family: 'Inter', system-ui, -apple-system, sans-serif;
          padding: clamp(18px, 4vw, 36px) clamp(12px, 3vw, 20px) clamp(28px, 5vw, 48px);
          display: flex;
          flex-direction: column;
          justify-content: space-between;
        }
        .vc-container {
          max-width: 940px;
          width: 100%;
          margin: 0 auto;
        }
        .vc-card {
          background: rgba(30, 41, 59, 0.74);
          backdrop-filter: blur(16px);
          -webkit-backdrop-filter: blur(16px);
          border: 1px solid rgba(148, 163, 184, 0.25);
          border-radius: clamp(16px, 3vw, 22px);
          padding: clamp(16px, 3.5vw, 28px);
          box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.55);
          display: flex;
          flex-direction: column;
          gap: clamp(16px, 2.5vw, 22px);
        }
        .vc-input, .vc-select {
          width: 100%;
          min-height: 46px;
          padding: 11px 14px;
          border-radius: 12px;
          border: 1px solid rgba(148, 163, 184, 0.35);
          background: rgba(15, 23, 42, 0.92);
          color: #f8fafc;
          font-size: 16px; /* Prevents iOS Safari auto-zoom on tap */
          font-weight: 600;
          outline: none;
        }
        .vc-controls-grid {
          display: grid;
          grid-template-columns: repeat(4, 1fr);
          gap: 14px;
        }
        .vc-toggles-grid {
          display: grid;
          grid-template-columns: repeat(4, 1fr);
          gap: 12px;
        }
        .vc-clips-grid {
          display: grid;
          grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
          gap: 20px;
        }
        .glow-btn {
          width: 100%;
          min-height: 54px;
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 10px;
          padding: 15px 22px;
          border: none;
          border-radius: 14px;
          font-size: clamp(15px, 2.5vw, 17px);
          font-weight: 800;
          color: #ffffff;
          transition: all 0.2s ease;
        }
        .glow-btn:hover:not(:disabled) {
          transform: translateY(-2px);
          box-shadow: 0 12px 30px -5px rgba(236, 72, 153, 0.55);
        }
        .clip-card {
          background: rgba(30, 41, 59, 0.82);
          border: 1px solid rgba(148, 163, 184, 0.25);
          border-radius: 16px;
          padding: 15px;
          display: flex;
          flex-direction: column;
          justify-content: space-between;
          transition: all 0.2s ease;
        }
        .clip-card:hover {
          transform: translateY(-4px);
          border-color: rgba(168, 85, 247, 0.6);
        }

        /* Tablet breakpoint */
        @media (max-width: 860px) {
          .vc-controls-grid {
            grid-template-columns: repeat(2, 1fr);
          }
          .vc-toggles-grid {
            grid-template-columns: repeat(2, 1fr);
          }
        }

        /* Mobile smartphone breakpoint */
        @media (max-width: 540px) {
          .vc-controls-grid {
            grid-template-columns: 1fr;
          }
          .vc-toggles-grid {
            grid-template-columns: 1fr;
          }
          .vc-clips-grid {
            grid-template-columns: 1fr;
          }
        }
      `}</style>

      <div className="vc-container">
        {/* Responsive Header */}
        <header style={{ textAlign: 'center', marginBottom: 'clamp(22px, 4vw, 36px)' }}>
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '7px',
              padding: '6px 13px',
              borderRadius: '999px',
              background: 'rgba(56, 189, 248, 0.14)',
              border: '1px solid rgba(56, 189, 248, 0.4)',
              color: '#7dd3fc',
              fontSize: '12.5px',
              fontWeight: 600,
              marginBottom: '14px',
            }}
          >
            <Sparkles size={14} />
            <span>
              {isMobileDevice
                ? 'Mobile & Desktop AI Clipper'
                : 'Free Browser-Powered 1080p AI Studio'}
            </span>
          </div>

          <h1
            style={{
              margin: '0 auto 10px',
              fontSize: 'clamp(26px, 6vw, 44px)',
              fontWeight: 800,
              letterSpacing: '-0.02em',
              color: '#ffffff',
              textShadow: '0 2px 18px rgba(168, 85, 247, 0.45)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexWrap: 'wrap',
              gap: '12px',
              lineHeight: 1.15,
            }}
          >
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: 'clamp(40px, 7vw, 48px)',
                height: 'clamp(40px, 7vw, 48px)',
                borderRadius: '13px',
                background: 'linear-gradient(135deg, #2563eb, #9333ea, #ec4899)',
                boxShadow: '0 8px 20px rgba(147, 51, 234, 0.45)',
                flexShrink: 0,
              }}
            >
              <Scissors size={23} color="#ffffff" />
            </span>
            <span>{BRAND_CONFIG.appName}</span>
          </h1>

          <p
            style={{
              margin: '0 auto',
              maxWidth: '610px',
              color: '#cbd5e1',
              fontSize: 'clamp(13.5px, 2.4vw, 15px)',
              lineHeight: 1.55,
            }}
          >
            {BRAND_CONFIG.tagline}
          </p>
        </header>

        {/* Main Glass Control Panel */}
        <div className="vc-card">
          {/* API Key Input with Direct Helper Link & Remember Option */}
          <div>
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '8px',
                marginBottom: '8px',
              }}
            >
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  fontWeight: 700,
                  fontSize: '15px',
                  color: '#f8fafc',
                }}
              >
                <KeyRound size={17} color="#38bdf8" />
                <span>Use Your Own API Key</span>
              </label>

              <a
                href="https://aistudio.google.com/apikey"
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  fontSize: '13px',
                  fontWeight: 600,
                  color: '#7dd3fc',
                  textDecoration: 'none',
                  padding: '5px 11px',
                  borderRadius: '999px',
                  background: 'rgba(56, 189, 248, 0.12)',
                  border: '1px solid rgba(56, 189, 248, 0.35)',
                }}
              >
                <span>Get a free API key</span>
                <ExternalLink size={13} />
              </a>
            </div>

            <input
              type="password"
              className="vc-input"
              placeholder="Paste your Google AI Studio API key here..."
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
            />

            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '8px',
                marginTop: '8px',
              }}
            >
              <label
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '7px',
                  fontSize: '12.5px',
                  color: '#cbd5e1',
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  checked={rememberKey}
                  onChange={(e) => setRememberKey(e.target.checked)}
                  style={{ width: '15px', height: '15px', accentColor: '#38bdf8' }}
                />
                <span>Remember key in this browser</span>
              </label>

              {apiKey && (
                <button
                  type="button"
                  onClick={handleClearSavedKey}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    background: 'none',
                    border: 'none',
                    color: '#fca5a5',
                    fontSize: '12.5px',
                    fontWeight: 600,
                    cursor: 'pointer',
                    padding: '2px 4px',
                  }}
                >
                  <Trash2 size={13} />
                  <span>Clear key</span>
                </button>
              )}
            </div>
          </div>

          {/* Responsive Controls Grid: Upload, Clip Count, Duration & Quality */}
          <div className="vc-controls-grid">
            {/* Upload Box */}
            <label
              style={{
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'center',
                gap: '6px',
                padding: '14px',
                minHeight: '84px',
                borderRadius: '14px',
                border: '1.5px dashed rgba(56, 189, 248, 0.5)',
                background: 'rgba(15, 23, 42, 0.6)',
                cursor: 'pointer',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  fontWeight: 700,
                  fontSize: '13px',
                  color: '#38bdf8',
                }}
              >
                <UploadCloud size={17} style={{ flexShrink: 0 }} />
                <span>Select Video (Max {maxSafeFileMB} MB)</span>
              </div>
              <span
                style={{
                  fontSize: '12.5px',
                  color: videoFile ? '#4ade80' : '#cbd5e1',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {videoFile
                  ? `${videoFile.name} (${(videoFile.size / (1024 * 1024)).toFixed(1)} MB)`
                  : 'Tap to choose MP4 or MOV...'}
              </span>
              <input
                type="file"
                accept="video/*"
                onChange={handleFileChange}
                style={{ display: 'none' }}
              />
            </label>

            {/* Clip Count Selector */}
            <div
              style={{
                padding: '14px',
                borderRadius: '14px',
                border: '1px solid rgba(148, 163, 184, 0.25)',
                background: 'rgba(15, 23, 42, 0.6)',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'center',
                gap: '8px',
              }}
            >
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '7px',
                  fontWeight: 700,
                  fontSize: '13px',
                  color: '#e879f9',
                }}
              >
                <Hash size={16} />
                <span>Clips (1–20)</span>
              </label>
              <select
                className="vc-select"
                value={clipCount}
                onChange={(e) => setClipCount(Number(e.target.value))}
              >
                {Array.from({ length: 20 }, (_, i) => i + 1).map((num) => (
                  <option key={num} value={num}>
                    {num} {num === 1 ? 'Viral Clip' : 'Viral Clips'}
                  </option>
                ))}
              </select>
            </div>

            {/* Clip Duration Selector (12s - 22s) */}
            <div
              style={{
                padding: '14px',
                borderRadius: '14px',
                border: '1px solid rgba(148, 163, 184, 0.25)',
                background: 'rgba(15, 23, 42, 0.6)',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'center',
                gap: '8px',
              }}
            >
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '7px',
                  fontWeight: 700,
                  fontSize: '13px',
                  color: '#fb7185',
                }}
              >
                <Clock size={16} />
                <span>Duration (12s–22s)</span>
              </label>
              <select
                className="vc-select"
                value={clipDuration}
                onChange={(e) => setClipDuration(e.target.value)}
              >
                {DURATION_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Export Resolution Quality Selector (360p to 1080p) */}
            <div
              style={{
                padding: '14px',
                borderRadius: '14px',
                border: '1px solid rgba(148, 163, 184, 0.25)',
                background: 'rgba(15, 23, 42, 0.6)',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'center',
                gap: '8px',
              }}
            >
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '7px',
                  fontWeight: 700,
                  fontSize: '13px',
                  color: '#4ade80',
                }}
              >
                <Hd size={17} />
                <span>Quality (360p–1080p)</span>
              </label>
              <select
                className="vc-select"
                value={exportQuality}
                onChange={(e) => setExportQuality(e.target.value)}
              >
                {Object.entries(QUALITY_OPTIONS).map(([key, cfg]) => (
                  <option key={key} value={key}>
                    {cfg.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Responsive Toggles Grid */}
          <div className="vc-toggles-grid">
            {/* 9:16 Toggle */}
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '11px',
                minHeight: '56px',
                padding: '12px 14px',
                borderRadius: '12px',
                background: cropVertical
                  ? 'rgba(56, 189, 248, 0.14)'
                  : 'rgba(15, 23, 42, 0.5)',
                border: cropVertical
                  ? '1px solid rgba(56, 189, 248, 0.5)'
                  : '1px solid rgba(148, 163, 184, 0.2)',
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={cropVertical}
                onChange={(e) => setCropVertical(e.target.checked)}
                style={{ width: '18px', height: '18px', accentColor: '#38bdf8', flexShrink: 0 }}
              />
              <Smartphone size={19} color="#38bdf8" style={{ flexShrink: 0 }} />
              <div>
                <div style={{ fontWeight: 700, fontSize: '13.5px', color: '#f8fafc' }}>
                  9:16 Vertical Crop
                </div>
                <div style={{ fontSize: '11.5px', color: '#cbd5e1' }}>
                  TikTok, Reels & Shorts
                </div>
              </div>
            </label>

            {/* Subject-Centered Auto-Tracking Toggle */}
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '11px',
                minHeight: '56px',
                padding: '12px 14px',
                borderRadius: '12px',
                background:
                  cropVertical && subjectCenter
                    ? 'rgba(74, 222, 128, 0.14)'
                    : 'rgba(15, 23, 42, 0.5)',
                border:
                  cropVertical && subjectCenter
                    ? '1px solid rgba(74, 222, 128, 0.5)'
                    : '1px solid rgba(148, 163, 184, 0.2)',
                opacity: cropVertical ? 1 : 0.55,
                cursor: cropVertical ? 'pointer' : 'not-allowed',
              }}
            >
              <input
                type="checkbox"
                checked={subjectCenter}
                disabled={!cropVertical}
                onChange={(e) => setSubjectCenter(e.target.checked)}
                style={{ width: '18px', height: '18px', accentColor: '#4ade80', flexShrink: 0 }}
              />
              <Focus size={19} color="#4ade80" style={{ flexShrink: 0 }} />
              <div>
                <div style={{ fontWeight: 700, fontSize: '13.5px', color: '#f8fafc' }}>
                  Subject-Centered
                </div>
                <div style={{ fontSize: '11.5px', color: '#cbd5e1' }}>
                  Locks speaker in center
                </div>
              </div>
            </label>

            {/* Clear Voice & Noise Removal Toggle */}
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '11px',
                minHeight: '56px',
                padding: '12px 14px',
                borderRadius: '12px',
                background: cleanVoice
                  ? 'rgba(251, 191, 36, 0.14)'
                  : 'rgba(15, 23, 42, 0.5)',
                border: cleanVoice
                  ? '1px solid rgba(251, 191, 36, 0.5)'
                  : '1px solid rgba(148, 163, 184, 0.2)',
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={cleanVoice}
                onChange={(e) => setCleanVoice(e.target.checked)}
                style={{ width: '18px', height: '18px', accentColor: '#fbbf24', flexShrink: 0 }}
              />
              <AudioLines size={19} color="#fbbf24" style={{ flexShrink: 0 }} />
              <div>
                <div style={{ fontWeight: 700, fontSize: '13.5px', color: '#f8fafc' }}>
                  Clear Voice & Denoise
                </div>
                <div style={{ fontSize: '11.5px', color: '#cbd5e1' }}>
                  Removes background noise
                </div>
              </div>
            </label>

            {/* Captions Toggle */}
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '11px',
                minHeight: '56px',
                padding: '12px 14px',
                borderRadius: '12px',
                background: burnCaptions
                  ? 'rgba(232, 121, 249, 0.14)'
                  : 'rgba(15, 23, 42, 0.5)',
                border: burnCaptions
                  ? '1px solid rgba(232, 121, 249, 0.5)'
                  : '1px solid rgba(148, 163, 184, 0.2)',
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={burnCaptions}
                onChange={(e) => setBurnCaptions(e.target.checked)}
                style={{ width: '18px', height: '18px', accentColor: '#e879f9', flexShrink: 0 }}
              />
              <Captions size={19} color="#e879f9" style={{ flexShrink: 0 }} />
              <div>
                <div style={{ fontWeight: 700, fontSize: '13.5px', color: '#f8fafc' }}>
                  Word-by-Word Captions
                </div>
                <div style={{ fontSize: '11.5px', color: '#cbd5e1' }}>
                  1–2 words • Bottom center
                </div>
              </div>
            </label>
          </div>

          {/* Caption Color Theme Picker */}
          {burnCaptions && (
            <div
              style={{
                padding: '13px 14px',
                borderRadius: '12px',
                background: 'rgba(15, 23, 42, 0.55)',
                border: '1px solid rgba(148, 163, 184, 0.2)',
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '10px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <TypeIcon size={17} color="#fb7185" />
                <span style={{ fontSize: '13.5px', fontWeight: 700, color: '#f8fafc' }}>
                  Caption Style:
                </span>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                {Object.entries(CAPTION_THEMES).map(([key, theme]) => {
                  const active = captionTheme === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setCaptionTheme(key)}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '7px',
                        minHeight: '38px',
                        padding: '7px 11px',
                        borderRadius: '10px',
                        border: active
                          ? '2px solid #e879f9'
                          : '1px solid rgba(148, 163, 184, 0.3)',
                        background: active
                          ? 'rgba(232, 121, 249, 0.22)'
                          : 'rgba(30, 41, 59, 0.85)',
                        color: '#f8fafc',
                        fontSize: '12.5px',
                        fontWeight: 600,
                        cursor: 'pointer',
                      }}
                    >
                      <span
                        style={{
                          width: '13px',
                          height: '13px',
                          borderRadius: '50%',
                          background: theme.swatch,
                          border: '1px solid rgba(255,255,255,0.6)',
                        }}
                      />
                      <span>{theme.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Primary Action Button */}
          <button
            onClick={handleGenerate}
            disabled={isProcessing}
            className="glow-btn"
            style={{
              background: isProcessing
                ? '#475569'
                : 'linear-gradient(90deg, #2563eb 0%, #9333ea 50%, #ec4899 100%)',
              cursor: isProcessing ? 'not-allowed' : 'pointer',
            }}
          >
            {isProcessing ? <Loader2 size={21} className="spin-icon" /> : <Sparkles size={21} />}
            <span>
              {isProcessing
                ? `Rendering ${exportQuality} (${progress}%)...`
                : `Generate ${clipCount} Viral ${clipCount === 1 ? 'Clip' : 'Clips'} (${exportQuality})`}
            </span>
          </button>

          {/* Visual Progress Bar */}
          {isProcessing && (
            <div
              style={{
                width: '100%',
                height: '8px',
                borderRadius: '999px',
                background: 'rgba(15, 23, 42, 0.9)',
                overflow: 'hidden',
                border: '1px solid rgba(148, 163, 184, 0.25)',
              }}
            >
              <div
                style={{
                  width: `${Math.max(5, progress)}%`,
                  height: '100%',
                  background: 'linear-gradient(90deg, #38bdf8, #a855f7, #ec4899)',
                  transition: 'width 0.35s ease',
                }}
              />
            </div>
          )}

          {/* Status Banner */}
          {status && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
                padding: '12px 14px',
                borderRadius: '12px',
                fontSize: '13.5px',
                fontWeight: 600,
                lineHeight: 1.45,
                background:
                  statusType === 'error'
                    ? 'rgba(239, 68, 68, 0.16)'
                    : statusType === 'success'
                    ? 'rgba(34, 197, 94, 0.16)'
                    : 'rgba(56, 189, 248, 0.14)',
                border:
                  statusType === 'error'
                    ? '1px solid rgba(239, 68, 68, 0.45)'
                    : statusType === 'success'
                    ? '1px solid rgba(34, 197, 94, 0.45)'
                    : '1px solid rgba(56, 189, 248, 0.35)',
                color:
                  statusType === 'error'
                    ? '#fca5a5'
                    : statusType === 'success'
                    ? '#86efac'
                    : '#bae6fd',
              }}
            >
              {statusType === 'error' ? (
                <AlertCircle size={18} style={{ flexShrink: 0 }} />
              ) : statusType === 'success' ? (
                <CheckCircle2 size={18} style={{ flexShrink: 0 }} />
              ) : (
                <Loader2 size={18} className="spin-icon" style={{ flexShrink: 0 }} />
              )}
              <span>{status}</span>
            </div>
          )}
        </div>

        {/* Generated Clips Grid */}
        {clips.length > 0 && (
          <section style={{ marginTop: 'clamp(28px, 5vw, 40px)' }}>
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '12px',
                marginBottom: '18px',
              }}
            >
              <h2
                style={{
                  fontSize: 'clamp(19px, 3.5vw, 22px)',
                  fontWeight: 800,
                  color: '#ffffff',
                  margin: 0,
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                }}
              >
                <Sparkles size={21} color="#e879f9" />
                <span>Your Viral Clips ({clips.length})</span>
              </h2>

              {clips.length > 1 && (
                <button
                  type="button"
                  onClick={handleDownloadAll}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '8px',
                    minHeight: '42px',
                    padding: '9px 15px',
                    borderRadius: '10px',
                    border: '1px solid rgba(56, 189, 248, 0.45)',
                    background: 'rgba(14, 165, 233, 0.2)',
                    color: '#7dd3fc',
                    fontSize: '13.5px',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  <Download size={16} />
                  <span>Download All ({clips.length})</span>
                </button>
              )}
            </div>

            <div className="vc-clips-grid">
              {clips.map((clip, idx) => (
                <div key={idx} className="clip-card">
                  <div>
                    <video
                      src={clip.url}
                      controls
                      playsInline
                      preload="metadata"
                      style={{
                        width: '100%',
                        borderRadius: '12px',
                        background: '#000',
                        aspectRatio: cropVertical ? '9 / 16' : '16 / 9',
                        objectFit: 'contain',
                      }}
                    />
                    <div
                      style={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        gap: '6px',
                        marginTop: '12px',
                      }}
                    >
                      <span
                        style={{
                          padding: '3px 9px',
                          borderRadius: '999px',
                          fontSize: '11.5px',
                          fontWeight: 700,
                          background: 'rgba(56, 189, 248, 0.16)',
                          color: '#38bdf8',
                        }}
                      >
                        #{idx + 1} • {clip.durationSeconds}s
                      </span>
                      <span
                        style={{
                          padding: '3px 9px',
                          borderRadius: '999px',
                          fontSize: '11.5px',
                          fontWeight: 700,
                          background: 'rgba(74, 222, 128, 0.16)',
                          color: '#4ade80',
                        }}
                      >
                        {clip.quality} • Focus {clip.focusX}%
                      </span>
                      {clip.voiceEnhanced && (
                        <span
                          style={{
                            padding: '3px 9px',
                            borderRadius: '999px',
                            fontSize: '11.5px',
                            fontWeight: 700,
                            background: 'rgba(251, 191, 36, 0.16)',
                            color: '#fbbf24',
                          }}
                        >
                          Crisp Voice
                        </span>
                      )}
                    </div>

                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        justifyContent: 'space-between',
                        gap: '8px',
                        margin: '8px 0 6px',
                      }}
                    >
                      <h3 style={{ margin: 0, fontSize: '16.5px', color: '#ffffff' }}>
                        {clip.title}
                      </h3>
                      <button
                        type="button"
                        onClick={() => handleCopyCaption(clip, idx)}
                        title="Copy viral title & hashtags"
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          padding: '5px 8px',
                          borderRadius: '8px',
                          border: '1px solid rgba(148, 163, 184, 0.3)',
                          background: 'rgba(15, 23, 42, 0.7)',
                          color: copiedIdx === idx ? '#4ade80' : '#cbd5e1',
                          fontSize: '11.5px',
                          fontWeight: 600,
                          cursor: 'pointer',
                          flexShrink: 0,
                        }}
                      >
                        {copiedIdx === idx ? <Check size={13} /> : <Copy size={13} />}
                        <span>{copiedIdx === idx ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>

                    <p
                      style={{
                        fontSize: '13px',
                        color: '#cbd5e1',
                        margin: '0 0 14px',
                        lineHeight: 1.45,
                      }}
                    >
                      {clip.hookReason}
                    </p>
                  </div>

                  {/* Mobile-Friendly Download + Direct Share Action Row */}
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <a
                      href={clip.url}
                      download={clip.filename}
                      style={{
                        flex: 1,
                        minHeight: '44px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '7px',
                        padding: '10px 12px',
                        background: 'linear-gradient(90deg, #0ea5e9, #6366f1)',
                        color: '#ffffff',
                        textDecoration: 'none',
                        borderRadius: '10px',
                        fontSize: '13.5px',
                        fontWeight: 700,
                      }}
                    >
                      <Download size={16} />
                      <span>Download {clip.quality}</span>
                    </a>

                    <button
                      type="button"
                      onClick={() => handleShareClip(clip)}
                      title="Share clip to WhatsApp, Reels, TikTok or Shorts"
                      style={{
                        minHeight: '44px',
                        padding: '10px 13px',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                        borderRadius: '10px',
                        border: '1px solid rgba(168, 85, 247, 0.5)',
                        background: 'rgba(168, 85, 247, 0.18)',
                        color: '#e9d5ff',
                        fontSize: '13.5px',
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      <Share2 size={16} />
                      <span>Share</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>

      {/* Owner Footer */}
      <footer
        style={{
          maxWidth: '940px',
          width: '100%',
          margin: '42px auto 0',
          paddingTop: '18px',
          borderTop: '1px solid rgba(148, 163, 184, 0.2)',
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '12px',
          fontSize: '13px',
          color: '#cbd5e1',
        }}
      >
        <div>
          © {BRAND_CONFIG.year} <strong style={{ color: '#ffffff' }}>{BRAND_CONFIG.appName}</strong>{' '}
          • Built by <strong style={{ color: '#ffffff' }}>{BRAND_CONFIG.ownerName}</strong>
        </div>

        <button
          type="button"
          onClick={() => setShowPrivacy(true)}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            minHeight: '36px',
            background: 'none',
            border: 'none',
            color: '#38bdf8',
            fontSize: '13px',
            fontWeight: 600,
            cursor: 'pointer',
            padding: 0,
          }}
        >
          <ShieldCheck size={15} />
          <span>Privacy & Terms</span>
        </button>
      </footer>

      {/* Privacy & Terms Modal */}
      {showPrivacy && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(2, 6, 23, 0.84)',
            backdropFilter: 'blur(6px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
            zIndex: 50,
          }}
        >
          <div
            style={{
              maxWidth: '520px',
              width: '100%',
              background: '#1e293b',
              border: '1px solid rgba(148, 163, 184, 0.35)',
              borderRadius: '16px',
              padding: '22px',
              color: '#f8fafc',
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: '12px',
              }}
            >
              <h3 style={{ margin: 0, fontSize: '18px', color: '#ffffff' }}>
                {BRAND_CONFIG.appName} — Privacy & Terms
              </h3>
              <button
                type="button"
                onClick={() => setShowPrivacy(false)}
                style={{
                  background: 'none',
                  border: 'none',
                  color: '#cbd5e1',
                  cursor: 'pointer',
                  padding: '4px',
                }}
              >
                <X size={20} />
              </button>
            </div>
            <p style={{ fontSize: '14px', color: '#e2e8f0', lineHeight: 1.6, margin: '0 0 12px' }}>
              <strong>1. Local Video & Audio Rendering:</strong> All video cutting, cropping, noise
              removal, and caption rendering happens locally inside your web browser.{' '}
              {BRAND_CONFIG.appName} does not store your videos on any external server.
            </p>
            <p style={{ fontSize: '14px', color: '#e2e8f0', lineHeight: 1.6, margin: '0 0 12px' }}>
              <strong>2. Bring Your Own API Key:</strong> Your API key stays strictly inside your
              own browser session (or local storage if you check "Remember key") and is never
              transmitted to {BRAND_CONFIG.ownerName}.
            </p>
            <p style={{ fontSize: '14px', color: '#e2e8f0', lineHeight: 1.6, margin: 0 }}>
              <strong>3. Contact:</strong> For business or support inquiries, contact{' '}
              {BRAND_CONFIG.ownerName} at{' '}
              <a
                href={`mailto:${BRAND_CONFIG.contactEmail}`}
                style={{ color: '#38bdf8', textDecoration: 'underline' }}
              >
                {BRAND_CONFIG.contactEmail}
              </a>
              .
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

//cd ai-video-clipper
//npm run dev