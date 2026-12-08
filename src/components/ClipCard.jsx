import React, { useState } from 'react';
import { Download, Edit3, RefreshCw, Check, Sparkles } from 'lucide-react';

export default function ClipCard({ clip, resolution, onUpdateClip, onReRenderClip }) {
  const [isEditing, setIsEditing] = useState(false);

  const handleCaptionChange = (capIndex, newText) => {
    const updatedCaptions = clip.captions.map((c, idx) =>
      idx === capIndex ? { ...c, text: newText } : c
    );
    onUpdateClip(clip.id, { captions: updatedCaptions });
  };

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden flex flex-col shadow-lg">
      <div className="relative bg-black aspect-[9/16]">
        {clip.url ? (
          <video
            src={clip.url}
            controls
            playsInline
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center text-slate-400 text-xs p-4 text-center gap-2">
            <RefreshCw className="w-6 h-6 animate-spin text-indigo-400" />
            <span>Rendering {resolution} MP4...</span>
          </div>
        )}
      </div>

      <div className="p-3.5 space-y-3 flex-1 flex flex-col justify-between">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs font-semibold">
            <span className="inline-flex items-center gap-1 text-emerald-400">
              <Sparkles className="w-3.5 h-3.5" /> Score: {clip.score}/100
            </span>
            <span className="text-slate-400">
              {clip.startTime}s – {clip.endTime}s ({clip.duration}s)
            </span>
          </div>
          <h3 className="text-sm font-bold text-white line-clamp-2">{clip.title}</h3>
        </div>

        {/* Inline Caption Editor Drawer */}
        {isEditing && (
          <div className="bg-slate-950 border border-slate-800 rounded-xl p-2.5 space-y-2 max-h-44 overflow-y-auto">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>Edit Burned-In Captions</span>
              <button
                type="button"
                onClick={() => setIsEditing(false)}
                className="text-emerald-400 hover:underline inline-flex items-center gap-1"
              >
                <Check className="w-3 h-3" /> Done
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {clip.captions.map((cap, idx) => (
                <input
                  key={cap.id || idx}
                  type="text"
                  value={cap.text}
                  onChange={(e) => handleCaptionChange(idx, e.target.value)}
                  className="bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs text-amber-300 font-semibold w-24 focus:outline-none focus:border-indigo-500"
                />
              ))}
            </div>
            <button
              type="button"
              disabled={clip.isRendering}
              onClick={() => {
                setIsEditing(false);
                onReRenderClip(clip);
              }}
              className="w-full py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-bold text-white flex items-center justify-center gap-1.5 transition"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${clip.isRendering ? 'animate-spin' : ''}`} />
              {clip.isRendering ? 'Re-Burning Captions...' : 'Apply & Re-Render Clip'}
            </button>
          </div>
        )}

        <div className="space-y-2 pt-1">
          {clip.captions?.length > 0 && !isEditing && (
            <button
              type="button"
              onClick={() => setIsEditing(true)}
              className="w-full py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 flex items-center justify-center gap-1.5 transition"
            >
              <Edit3 className="w-3.5 h-3.5 text-amber-400" /> Edit Caption Words
            </button>
          )}

          {clip.url && (
            <a
              href={clip.url}
              download={`VeloClip_${clip.id}_${resolution}.mp4`}
              className="w-full py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-bold text-white flex items-center justify-center gap-1.5 transition"
            >
              <Download className="w-3.5 h-3.5" /> Download {resolution} MP4
            </a>
          )}
        </div>
      </div>
    </div>
  );
}
