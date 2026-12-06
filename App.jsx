import React, { useState, useRef, useEffect } from 'react';
import { FFmpeg } from '@ffmpeg/ffmpeg';
import { toBlobURL } from '@ffmpeg/util';
import { GoogleGenAI, Type, createPartFromUri } from '@google/genai';
import { Analytics } from '@vercel/analytics/react';

const MAX_FILE_SIZE_MB = 800;
const MAX_FILE_BYTES = MAX_FILE_SIZE_MB * 1024 * 1024;

const RESOLUTIONS = {
  '360p': { width: 360, height: 640, label: '360p Fast Preview' },
  '720p': { width: 720, height: 1280, label: '720p HD Social' },
  '1080p': { width: 1080, height: 1920, label: '1080p Full HD' },
};

const CAPTION_STYLES = {
  viralYellow: { name: 'Viral Yellow & White', primary: '#FACC15', secondary: '#FFFFFF' },
  cyberGreen: { name: 'Cyber Green & White', primary: '#4ADE80', secondary: '#FFFFFF' },
  electricCyan: { name: 'Electric Cyan & Yellow', primary: '#22D3EE', secondary: '#FACC15' },
  creatorPink: { name: 'Creator Pink & White', primary: '#F472B6', secondary: '#FFFFFF' },
};

// Render a crisp transparent PNG overlay for a 1-2 word caption chunk (zero external font issues in WASM)
async function renderCaptionPng(text, width, height, color) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  const upperText = String(text || '').trim().toUpperCase();
  if (!upperText) return null;

  const fontSize = Math.round(width * 0.088);
  ctx.font = `900 ${fontSize}px system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const x = width / 2;
  const y = Math.round(height * 0.78);

  // Heavy dark outline + drop shadow for viral TikTok/Reels legibility
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(4, Math.round(fontSize * 0.16));
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.95)';
  ctx.strokeText(upperText, x, y);

  ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
  ctx.shadowBlur = Math.round(fontSize * 0.25);
  ctx.shadowOffsetY = Math.round(fontSize * 0.08);

  ctx.fillStyle = color;
  ctx.fillText(upperText, x, y);

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  const buffer = await blob.arrayBuffer();
  return new Uint8Array(buffer);
}

function ClipCard({ clip, resolution }) {
  return (
    <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden flex flex-col">
      <div className="relative bg-black aspect-[9/16]">
        <video
          src={clip.url}
          controls
          playsInline
          className="w-full h-full object-cover"
        />
      </div>
      <div className="p-3.5 space-y-2 flex-1 flex flex-col justify-between">
        <div>
          <div className="flex items-center justify-between text-xs text-emerald-400 font-semibold">
            <span>Viral Score: {clip.score}/100</span>
            <span>{clip.duration}s</span>
          </div>
          <h3 className="text-sm font-bold text-white mt-1 line-clamp-2">{clip.title}</h3>
        </div>
        <a
          href={clip.url}
          download={`VeloClip_${clip.id}_${resolution}.mp4`}
          className="block w-full text-center py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-bold text-white transition"
        >
          ⬇ Download {resolution} MP4
        </a>
      </div>
    </div>
  );
}

export default function App() {
  const [apiKey, setApiKey] = useState(() => localStorage.getItem('veloclip_gemini_key') || '');
  const [videoFile, setVideoFile] = useState(null);
  const [clipCount, setClipCount] = useState(5);
  const [durationRange, setDurationRange] = useState('12-22');
  const [resolution, setResolution] = useState('720p');
  const [verticalCrop, setVerticalCrop] = useState(true);
  const [subjectCentered, setSubjectCentered] = useState(true);
  const [clearVoice, setClearVoice] = useState(true);
  const [wordCaptions, setWordCaptions] = useState(true);
  const [captionTheme, setCaptionTheme] = useState('viralYellow');

  const [isProcessing, setIsProcessing] = useState(false);
  const [statusText, setStatusText] = useState('');
  const [progress, setProgress] = useState(0);
  const [clips, setClips] = useState([]);
  const [errorMsg, setErrorMsg] = useState('');

  const ffmpegRef = useRef(null);
  const ffmpegLoadedRef = useRef(false);

  useEffect(() => {
    localStorage.setItem('veloclip_gemini_key', apiKey.trim());
  }, [apiKey]);

  // Load Multi-Threaded FFmpeg Core
  const loadFFmpeg = async () => {
    if (ffmpegLoadedRef.current && ffmpegRef.current) return ffmpegRef.current;

    setStatusText('Initializing multi-threaded FFmpeg engine...');
    const ffmpeg = new FFmpeg();
    const baseURL = 'https://unpkg.com/@ffmpeg/core-mt@0.12.6/dist/esm';

    await ffmpeg.load({
      coreURL: await toBlobURL(`${baseURL}/ffmpeg-core.js`, 'text/javascript'),
      wasmURL: await toBlobURL(`${baseURL}/ffmpeg-core.wasm`, 'application/wasm'),
      workerURL: await toBlobURL(`${baseURL}/ffmpeg-core.worker.js`, 'text/javascript'),
    });

    ffmpegRef.current = ffmpeg;
    ffmpegLoadedRef.current = true;
    return ffmpeg;
  };

  // Validate file up to 800 MB
  const handleFileSelect = (e) => {
    setErrorMsg('');
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > MAX_FILE_BYTES) {
      setErrorMsg(`File is ${(file.size / (1024 * 1024)).toFixed(1)} MB. Maximum limit is ${MAX_FILE_SIZE_MB} MB.`);
      return;
    }
    setVideoFile(file);
    setClips([]);
  };

  // Extract lightweight 32kbps mono MP3 audio proxy
  const extractAudioProxy = async (ffmpeg, inputPath) => {
    setStatusText('Extracting ultra-light audio proxy for fast AI analysis...');
    setProgress(12);

    const exitCode = await ffmpeg.exec([
      '-i', inputPath,
      '-vn',
      '-ac', '1',
      '-ar', '16000',
      '-b:a', '32k',
      'proxy_audio.mp3',
    ]);

    if (exitCode !== 0) {
      throw new Error('Could not extract audio track from this video. Make sure the video has audio.');
    }

    const audioData = await ffmpeg.readFile('proxy_audio.mp3');
    await ffmpeg.deleteFile('proxy_audio.mp3');
    return new Blob([audioData.buffer], { type: 'audio/mpeg' });
  };

  // Analyze audio proxy with Gemini Flash Lite
  const analyzeWithGemini = async (audioBlob, videoDurationSec) => {
    setStatusText('AI scanning hooks, viral moments & word-by-word captions...');
    setProgress(28);

    const ai = new GoogleGenAI({ apiKey: apiKey.trim() });
    const uploadedFile = await ai.files.upload({
      file: audioBlob,
      config: { mimeType: 'audio/mpeg' },
    });

    const [minDur, maxDur] = durationRange.split('-').map(Number);

    const prompt = `Analyze this audio track (total video duration: ${Math.floor(videoDurationSec)} seconds) and extract the top ${clipCount} most engaging, viral short-form video segments.
Rules:
1. Each clip duration MUST be between ${minDur} and ${maxDur} seconds, and endTime must not exceed ${Math.floor(videoDurationSec)}.
2. Provide a catchy viral title and virality score (1-100).
3. Break down the exact spoken words inside each clip into rapid 1-to-2 word caption chunks with exact startOffset and endOffset (in seconds relative to the clip start, starting at 0.0).
4. Estimate horizontal speaker focus offset ("subjectOffsetRatio" from 0.25 to 0.75, default 0.5 for center).`;

    const response = await ai.models.generateContent({
      model: 'gemini-3.5-flash-lite',
      contents: [
        createPartFromUri(uploadedFile.uri, uploadedFile.mimeType),
        prompt,
      ],
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              score: { type: Type.NUMBER },
              startTime: { type: Type.NUMBER },
              endTime: { type: Type.NUMBER },
              subjectOffsetRatio: { type: Type.NUMBER },
              captions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    text: { type: Type.STRING },
                    startOffset: { type: Type.NUMBER },
                    endOffset: { type: Type.NUMBER },
                  },
                  required: ['text', 'startOffset', 'endOffset'],
                },
              },
            },
            required: ['title', 'score', 'startTime', 'endTime', 'captions'],
          },
        },
      },
    });

    try {
      await ai.files.delete({ name: uploadedFile.name });
    } catch (_) {}

    return JSON.parse(response.text);
  };

  // Get exact video duration
  const getVideoDuration = (file) =>
    new Promise((resolve) => {
      const tempVideo = document.createElement('video');
      tempVideo.preload = 'metadata';
      tempVideo.onloadedmetadata = () => {
        URL.revokeObjectURL(tempVideo.src);
        resolve(tempVideo.duration || 60);
      };
      tempVideo.onerror = () => resolve(60);
      tempVideo.src = URL.createObjectURL(file);
    });

  // Main high-speed processing pipeline with burned-in captions
  const handleGenerateClips = async () => {
    if (!apiKey.trim()) {
      setErrorMsg('Please paste your Google AI Studio API key first.');
      return;
    }
    if (!videoFile) {
      setErrorMsg('Please select a video file (up to 800 MB).');
      return;
    }

    setIsProcessing(true);
    setErrorMsg('');
    setClips([]);
    setProgress(5);

    let ffmpeg = null;
    const mountDir = '/worker_input';
    const activeTheme = CAPTION_STYLES[captionTheme];

    try {
      const videoDuration = await getVideoDuration(videoFile);
      ffmpeg = await loadFFmpeg();

      setStatusText(`Mounting ${(videoFile.size / (1024 * 1024)).toFixed(1)} MB video via zero-RAM stream...`);
      try {
        await ffmpeg.createDir(mountDir);
      } catch (_) {}
      await ffmpeg.mount('WORKERFS', { files: [videoFile] }, mountDir);

      const inputPath = `${mountDir}/${videoFile.name}`;

      // Step 1: Extract lightweight audio proxy & analyze with Gemini
      const audioProxyBlob = await extractAudioProxy(ffmpeg, inputPath);
      const detectedClips = await analyzeWithGemini(audioProxyBlob, videoDuration);

      if (!detectedClips || detectedClips.length === 0) {
        throw new Error('AI could not detect valid segments. Try a video with clear speech.');
      }

      // Step 2: Render each clip with burned-in 1-2 word captions
      const { width: targetW, height: targetH } = RESOLUTIONS[resolution];
      const generatedResults = [];

      for (let i = 0; i < detectedClips.length; i++) {
        const clip = detectedClips[i];
        const safeStart = Math.max(0, Math.min(clip.startTime, Math.max(0, videoDuration - 5)));
        const clipDuration = Math.max(5, Math.min(25, clip.endTime - safeStart, videoDuration - safeStart));
        const pct = 40 + Math.round(((i + 1) / detectedClips.length) * 58);

        setStatusText(`Rendering clip ${i + 1} of ${detectedClips.length} with burned-in captions...`);
        setProgress(pct);

        // Base video crop + scale chain
        const baseFilters = [];
        if (verticalCrop) {
          const ratio = subjectCentered ? Math.max(0.2, Math.min(0.8, clip.subjectOffsetRatio || 0.5)) : 0.5;
          baseFilters.push(`crop=trunc(ih*9/16/2)*2:trunc(ih/2)*2:trunc((iw-ih*9/16)*${ratio.toFixed(2)}/2)*2:0`);
        }
        baseFilters.push(`scale=${targetW}:${targetH}:flags=fast_bilinear`);

        // Prepare transparent PNG overlays for each caption chunk so they burn directly into the MP4
        const validCaptions = wordCaptions && Array.isArray(clip.captions)
          ? clip.captions.filter((c) => c.text && Number(c.endOffset) > Number(c.startOffset))
          : [];

        const pngFiles = [];
        const extraInputs = [];
        let filterComplex = `[0:v]${baseFilters.join(',')}[v0]`;
        let prevLabel = 'v0';

        for (let cIdx = 0; cIdx < validCaptions.length; cIdx++) {
          const cap = validCaptions[cIdx];
          const pngBytes = await renderCaptionPng(cap.text, targetW, targetH, activeTheme.primary);
          if (!pngBytes) continue;

          const pngName = `cap_${i}_${cIdx}.png`;
          await ffmpeg.writeFile(pngName, pngBytes);
          pngFiles.push(pngName);

          const inputIndex = pngFiles.length; // 0 is main video, 1..N are caption PNGs
          extraInputs.push('-i', pngName);

          const startT = Math.max(0, Number(cap.startOffset)).toFixed(2);
          const endT = Math.min(clipDuration, Number(cap.endOffset)).toFixed(2);
          const nextLabel = `v${inputIndex}`;

          filterComplex += `;[${prevLabel}][${inputIndex}:v]overlay=0:0:enable='between(t,${startT},${endT})'[${nextLabel}]`;
          prevLabel = nextLabel;
        }

        const audioFilters = clearVoice
          ? ['-af', 'highpass=f=85,lowpass=f=8000,dynaudnorm=f=150:g=15']
          : [];

        const outputName = `veloclip_${i + 1}.mp4`;

        const ffmpegArgs = [
          '-ss', safeStart.toFixed(2),
          '-t', clipDuration.toFixed(2),
          '-i', inputPath,
          ...extraInputs,
        ];

        if (pngFiles.length > 0) {
          ffmpegArgs.push('-filter_complex', filterComplex, '-map', `[${prevLabel}]`, '-map', '0:a?');
        } else {
          ffmpegArgs.push('-vf', baseFilters.join(','));
        }

        ffmpegArgs.push(
          ...audioFilters,
          '-c:v', 'libx264',
          '-preset', 'ultrafast',
          '-crf', '24',
          '-threads', '2',
          '-pix_fmt', 'yuv420p',
          '-c:a', 'aac',
          '-b:a', '128k',
          '-movflags', '+faststart',
          outputName
        );

        const exitCode = await ffmpeg.exec(ffmpegArgs);

        // Clean up temporary caption PNGs immediately
        for (const pngName of pngFiles) {
          try {
            await ffmpeg.deleteFile(pngName);
          } catch (_) {}
        }

        if (exitCode !== 0) {
          throw new Error(`FFmpeg encoding failed (code ${exitCode}). Try selecting 720p quality.`);
        }

        const renderedData = await ffmpeg.readFile(outputName);
        if (!renderedData || renderedData.byteLength < 1024) {
          throw new Error('Rendered clip was empty (0 KB). Try 720p quality or a shorter segment.');
        }

        const blobUrl = URL.createObjectURL(new Blob([renderedData.buffer], { type: 'video/mp4' }));
        await ffmpeg.deleteFile(outputName);

        generatedResults.push({
          id: i + 1,
          title: clip.title,
          score: clip.score || 92,
          startTime: safeStart.toFixed(1),
          endTime: (safeStart + clipDuration).toFixed(1),
          duration: clipDuration.toFixed(1),
          url: blobUrl,
        });

        setClips([...generatedResults]);
      }

      setStatusText(`Completed! ${generatedResults.length} HD clips with burned-in captions ready.`);
      setProgress(100);
    } catch (err) {
      console.error(err);
      setErrorMsg(err.message || 'Processing failed. Check your API key and video format.');
    } finally {
      if (ffmpeg) {
        try {
          await ffmpeg.unmount(mountDir);
        } catch (_) {}
      }
      setIsProcessing(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#09090f] text-slate-100 px-4 py-6 md:py-10 font-sans">
      <div className="max-w-4xl mx-auto space-y-6">
        {/* Header */}
        <header className="text-center space-y-2">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-500/10 border border-indigo-500/30 text-indigo-300 text-xs font-medium">
            ⚡ Multi-Threaded 800 MB Engine • Browser-Side 1080p AI Studio
          </div>
          <h1 className="text-3xl md:text-5xl font-extrabold tracking-tight bg-gradient-to-r from-indigo-400 via-purple-400 to-pink-400 bg-clip-text text-transparent">
            VeloClip
          </h1>
          <p className="text-slate-400 text-sm md:text-base max-w-xl mx-auto">
            Turn long videos (up to 800 MB) into subject-centered 9:16 TikToks, Reels & Shorts with crystal-clear voice and burned-in word-by-word captions.
          </p>
        </header>

        {/* API Key Bar */}
        <section className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 md:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-sm font-semibold text-slate-200">🔑 Use Your Own Google AI Studio API Key</label>
            <a
              href="https://aistudio.google.com/apikey"
              target="_blank"
              rel="noreferrer"
              className="text-xs px-2.5 py-1 rounded-lg bg-indigo-600/20 text-indigo-300 hover:bg-indigo-600/30 border border-indigo-500/30"
            >
              Get a free API key ↗
            </a>
          </div>
          <input
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder="Paste your AIza... Gemini API key here (saved locally in your browser)"
            className="w-full bg-slate-950 border border-slate-700 rounded-xl px-4 py-2.5 text-sm text-slate-100 focus:outline-none focus:border-indigo-500"
          />
        </section>

        {/* Controls Grid */}
        <section className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 md:p-6 space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {/* Video Upload up to 800 MB */}
            <label className="cursor-pointer bg-slate-950 hover:bg-slate-900 border border-dashed border-indigo-500/50 rounded-xl p-3.5 flex flex-col justify-between transition">
              <span className="text-xs font-semibold text-indigo-300">1. Select Video (Max 800 MB)</span>
              <span className="text-xs text-slate-400 truncate mt-1">
                {videoFile ? `${videoFile.name} (${(videoFile.size / (1024 * 1024)).toFixed(1)} MB)` : 'Tap to choose MP4 / MOV'}
              </span>
              <input type="file" accept="video/mp4,video/quicktime,video/webm" onChange={handleFileSelect} className="hidden" />
            </label>

            {/* Clip Count (1-20) */}
            <div className="bg-slate-950 border border-slate-800 rounded-xl p-3.5 space-y-1.5">
              <label className="text-xs font-semibold text-amber-300">2. Clips (1–20)</label>
              <select
                value={clipCount}
                onChange={(e) => setClipCount(Number(e.target.value))}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
              >
                {[1, 3, 5, 8, 10, 15, 20].map((n) => (
                  <option key={n} value={n}>{n} Viral Clips</option>
                ))}
              </select>
            </div>

            {/* Duration (12s-22s) */}
            <div className="bg-slate-950 border border-slate-800 rounded-xl p-3.5 space-y-1.5">
              <label className="text-xs font-semibold text-emerald-300">3. Duration (12s–22s)</label>
              <select
                value={durationRange}
                onChange={(e) => setDurationRange(e.target.value)}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
              >
                <option value="12-16">12s – 16s (Fast Hook)</option>
                <option value="12-22">12s – 22s (Auto Viral)</option>
                <option value="18-22">18s – 22s (Story Arc)</option>
              </select>
            </div>

            {/* Output Quality */}
            <div className="bg-slate-950 border border-slate-800 rounded-xl p-3.5 space-y-1.5">
              <label className="text-xs font-semibold text-cyan-300">4. Quality (360p–1080p)</label>
              <select
                value={resolution}
                onChange={(e) => setResolution(e.target.value)}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
              >
                {Object.entries(RESOLUTIONS).map(([key, val]) => (
                  <option key={key} value={key}>{val.label}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Feature Toggles */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
            <label className="flex items-center gap-2 bg-slate-950 border border-slate-800 rounded-xl p-3 cursor-pointer">
              <input type="checkbox" checked={verticalCrop} onChange={(e) => setVerticalCrop(e.target.checked)} className="accent-indigo-500" />
              <span>9:16 Vertical Crop</span>
            </label>
            <label className="flex items-center gap-2 bg-slate-950 border border-slate-800 rounded-xl p-3 cursor-pointer">
              <input type="checkbox" checked={subjectCentered} onChange={(e) => setSubjectCentered(e.target.checked)} className="accent-emerald-500" />
              <span>Subject-Centered</span>
            </label>
            <label className="flex items-center gap-2 bg-slate-950 border border-slate-800 rounded-xl p-3 cursor-pointer">
              <input type="checkbox" checked={clearVoice} onChange={(e) => setClearVoice(e.target.checked)} className="accent-amber-500" />
              <span>Clear Voice & Denoise</span>
            </label>
            <label className="flex items-center gap-2 bg-slate-950 border border-slate-800 rounded-xl p-3 cursor-pointer">
              <input type="checkbox" checked={wordCaptions} onChange={(e) => setWordCaptions(e.target.checked)} className="accent-pink-500" />
              <span>1–2 Word Captions</span>
            </label>
          </div>

          {/* Caption Style Selector */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-slate-400 font-medium mr-1">Caption Style:</span>
            {Object.entries(CAPTION_STYLES).map(([key, theme]) => (
              <button
                key={key}
                type="button"
                onClick={() => setCaptionTheme(key)}
                className={`px-3 py-1.5 rounded-full border transition ${
                  captionTheme === key
                    ? 'bg-indigo-600/25 border-indigo-400 text-white'
                    : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                <span style={{ color: theme.primary }}>●</span> {theme.name}
              </button>
            ))}
          </div>

          {/* Error Banner */}
          {errorMsg && (
            <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/40 text-red-300 text-xs">
              ⚠️ {errorMsg}
            </div>
          )}

          {/* Progress Bar */}
          {isProcessing && (
            <div className="space-y-2">
              <div className="flex justify-between text-xs text-indigo-300">
                <span>{statusText}</span>
                <span>{progress}%</span>
              </div>
              <div className="w-full h-2.5 bg-slate-800 rounded-full overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-indigo-500 to-pink-500 transition-all duration-300"
                  style={{ width: `${progress}%` }}
                />
              </div>
            </div>
          )}

          {/* Action Button */}
          <button
            type="button"
            onClick={handleGenerateClips}
            disabled={isProcessing}
            className="w-full py-3.5 rounded-xl font-bold text-sm md:text-base bg-gradient-to-r from-indigo-600 via-purple-600 to-pink-600 hover:opacity-95 disabled:opacity-50 transition shadow-lg shadow-indigo-500/20"
          >
            {isProcessing ? '⚡ Turbo Processing Video...' : '🚀 Generate Viral Clips'}
          </button>
        </section>

        {/* Rendered Clips Grid */}
        {clips.length > 0 && (
          <section className="space-y-4">
            <h2 className="text-lg font-bold text-slate-100">🎬 Ready Viral Clips ({clips.length})</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {clips.map((clip) => (
                <ClipCard
                  key={clip.id}
                  clip={clip}
                  resolution={resolution}
                />
              ))}
            </div>
          </section>
        )}
      </div>
      <Analytics />
    </div>
  );
}

//cd ai-video-clipper
//npm run dev