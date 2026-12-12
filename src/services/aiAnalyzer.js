import { GoogleGenAI, Type, createPartFromUri } from '@google/genai';

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const dataUrl = reader.result || '';
      const base64 = String(dataUrl).split(',')[1] || '';
      resolve(base64);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

export async function analyzeAudioWithProBackend({
  accessToken,
  audioBlob,
  videoDurationSec,
  clipCount,
  durationRange,
}) {
  const audioBase64 = await blobToBase64(audioBlob);

  const response = await fetch('/api/analyze', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      audioBase64,
      mimeType: audioBlob.type || 'audio/mpeg',
      videoDurationSec,
      clipCount,
      durationRange,
    }),
  });

  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error || 'Pro AI analysis failed on server');
  }

  return {
    clips: normalizeClipSegments(data.clips, videoDurationSec),
    creditsRemaining: typeof data.creditsRemaining === 'number' ? data.creditsRemaining : null,
  };
}

export async function analyzeAudioWithBYOK({ apiKey, audioBlob, videoDurationSec, clipCount, durationRange }) {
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
3. Break down the exact spoken words inside each clip into rapid 1-to-2 word caption chunks. IMPORTANT: startOffset and endOffset MUST be relative to the start of the clip (starting at 0.0 up to the clip duration, NOT absolute video timestamps).
4. Estimate horizontal speaker focus offset ("subjectOffsetRatio" from 0.25 to 0.75, default 0.5 for center).`;

  try {
        const models = ['gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.8-flash'];
    let response;
    for (const model of models) {
      try {
        response = await ai.models.generateContent({
          model,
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
                if (response) break;
      } catch (err) {
        const msg = String(err?.message || '');
        const isBusy = err?.status === 503 || msg.includes('503') || msg.includes('UNAVAILABLE');
        if (!isBusy || model === models[models.length - 1]) throw err;
      }
    }


    const parsed = JSON.parse(response.text);
    return normalizeClipSegments(parsed, videoDurationSec);
  } finally {
    try {
      await ai.files.delete({ name: uploadedFile.name });
    } catch (_) {}
  }
}

export function normalizeClipSegments(rawClips, videoDurationSec) {
  return (rawClips || []).map((clip, idx) => {
    const safeStart = Math.max(0, Math.min(Number(clip.startTime) || 0, Math.max(0, videoDurationSec - 5)));
    const safeEnd = Math.min(videoDurationSec, Math.max(safeStart + 5, Number(clip.endTime) || safeStart + 15));
    const clipDuration = safeEnd - safeStart;

    const rawCaptions = Array.isArray(clip.captions) ? clip.captions : [];
    const isAbsolute = rawCaptions.length > 0 && Number(rawCaptions[0].startOffset) >= safeStart && safeStart > 2;

    const normalizedCaptions = rawCaptions
      .map((c, cIdx) => {
        const s = Number(c.startOffset) || 0;
        const e = Number(c.endOffset) || 0;
        return {
          id: `${idx}-${cIdx}`,
          text: String(c.text || '').trim(),
          startOffset: Math.max(0, isAbsolute ? s - safeStart : s),
          endOffset: Math.min(clipDuration, isAbsolute ? e - safeStart : e),
        };
      })
      .filter((c) => c.text && c.endOffset > c.startOffset);

    return {
      id: idx + 1,
      title: clip.title || `Viral Clip #${idx + 1}`,
      score: clip.score || 90,
      startTime: Number(safeStart.toFixed(1)),
      endTime: Number(safeEnd.toFixed(1)),
      duration: clipDuration.toFixed(1),
      subjectOffsetRatio: clip.subjectOffsetRatio || 0.5,
      captions: normalizedCaptions,
      url: null,
      isRendering: false,
    };
  });
}
