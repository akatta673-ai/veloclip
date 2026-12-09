import { GoogleGenAI, Type } from '@google/genai';
import { createClient } from '@supabase/supabase-js';

export const config = {
  api: {
    bodyParser: {
      sizeLimit: '4.5mb',
    },
  },
};

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!apiKey) {
    return res.status(500).json({ error: 'Server Gemini API key not configured' });
  }
  if (!supabaseUrl || !serviceRoleKey) {
    return res.status(500).json({ error: 'Server Supabase credentials not configured' });
  }

  try {
    // 1. Verify Supabase Auth JWT from Authorization header
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
      return res.status(401).json({ error: 'Unauthorized: Missing session token' });
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: userData, error: userError } = await supabaseAdmin.auth.getUser(token);
    if (userError || !userData?.user) {
      return res.status(401).json({ error: 'Unauthorized: Invalid or expired session' });
    }

    const userId = userData.user.id;

    // 2. Check user's credit balance on the server
    const { data: profile, error: profileError } = await supabaseAdmin
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .maybeSingle();

    if (profileError || !profile) {
      return res.status(403).json({ error: 'User profile not found' });
    }

    let creditColumn = 'credits';
    let currentCredits = 0;

    if (typeof profile.credits_remaining === 'number') {
      creditColumn = 'credits_remaining';
      currentCredits = profile.credits_remaining;
    } else if (typeof profile.credits === 'number') {
      creditColumn = 'credits';
      currentCredits = profile.credits;
    } else if (typeof profile.credit_balance === 'number') {
      creditColumn = 'credit_balance';
      currentCredits = profile.credit_balance;
    }

    if (currentCredits < 1) {
      return res.status(402).json({ error: 'Insufficient Pro credits (0 remaining)' });
    }

    // 3. Validate payload & run Gemini AI analysis
    const { audioBase64, mimeType = 'audio/mpeg', videoDurationSec, clipCount, durationRange } = req.body;
    if (!audioBase64) {
      return res.status(400).json({ error: 'Missing audioBase64 payload' });
    }

    const ai = new GoogleGenAI({ apiKey: apiKey.trim() });
    const [minDur, maxDur] = String(durationRange || '12-22').split('-').map(Number);

    const prompt = `Analyze this audio track (total video duration: ${Math.floor(videoDurationSec)} seconds) and extract the top ${clipCount} most engaging, viral short-form video segments.
Rules:
1. Each clip duration MUST be between ${minDur} and ${maxDur} seconds, and endTime must not exceed ${Math.floor(videoDurationSec)}.
2. Provide a catchy viral title and virality score (1-100).
3. Break down the exact spoken words inside each clip into rapid 1-to-2 word caption chunks. IMPORTANT: startOffset and endOffset MUST be relative to the start of the clip (starting at 0.0 up to the clip duration, NOT absolute video timestamps).
4. Estimate horizontal speaker focus offset ("subjectOffsetRatio" from 0.25 to 0.75, default 0.5 for center).`;

    const response = await ai.models.generateContent({
      model: 'gemini-3.5-flash-lite',
      contents: [
        {
          inlineData: {
            mimeType,
            data: audioBase64,
          },
        },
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

    const parsed = JSON.parse(response.text);

    // 4. Atomically deduct 1 credit on the server & log ledger entry
    const nextBalance = Math.max(0, currentCredits - 1);
    await supabaseAdmin
      .from('profiles')
      .update({ [creditColumn]: nextBalance })
      .eq('id', userId);

    try {
      await supabaseAdmin.from('credit_ledger').insert({
        user_id: userId,
        delta: -1,
        reason: `Pro AI clip analysis (${parsed.length} clips)`,
      });
    } catch (_) {}

    return res.status(200).json({
      clips: parsed,
      creditsRemaining: nextBalance,
    });
  } catch (err) {
    console.error('Server /api/analyze error:', err);
    return res.status(500).json({ error: err.message || 'Server AI analysis failed' });
  }
}
