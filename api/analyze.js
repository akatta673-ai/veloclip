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
  const supabaseKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.VITE_SUPABASE_PUBLISHABLE_KEY;

  if (!apiKey) {
    return res.status(500).json({ error: 'Server Gemini API key not configured' });
  }
  if (!supabaseUrl || !supabaseKey) {
    return res.status(500).json({ error: 'Server Supabase credentials not configured' });
  }

  try {
    // 1. Verify Supabase Auth JWT from Authorization header
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
      return res.status(401).json({ error: 'Unauthorized: Missing session token' });
    }

    // Attach user's Authorization header so RLS policies for auth.uid() work with any key format
    const supabaseServer = createClient(supabaseUrl, supabaseKey, {
      auth: { autoRefreshToken: false, persistSession: false },
      global: {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
    });

    const { data: userData, error: userError } = await supabaseServer.auth.getUser(token);
    if (userError || !userData?.user) {
      return res.status(401).json({ error: 'Unauthorized: Invalid or expired session' });
    }

    const userId = userData.user.id;

    // 2. Look up user's profile (authorized as user via JWT or bypassed via legacy service_role)
    let profile = null;
    let matchColumn = 'id';

    const byId = await supabaseServer
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .maybeSingle();

    if (byId.error) {
      return res.status(500).json({ error: `Database profile lookup error: ${byId.error.message}` });
    }

    if (byId.data) {
      profile = byId.data;
      matchColumn = 'id';
    } else {
      const byUserId = await supabaseServer
        .from('profiles')
        .select('*')
        .eq('user_id', userId)
        .maybeSingle();

      if (byUserId.data) {
        profile = byUserId.data;
        matchColumn = 'user_id';
      }
    }

    let creditColumn = 'credits';
    let currentCredits = 0;

    if (profile) {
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
    } else {
      const { data: ledgerRows } = await supabaseServer
        .from('credit_ledger')
        .select('amount, delta, credits')
        .eq('user_id', userId);

      if (Array.isArray(ledgerRows) && ledgerRows.length > 0) {
        currentCredits = ledgerRows.reduce((sum, row) => {
          const val = row.amount ?? row.delta ?? row.credits ?? 0;
          return sum + Number(val || 0);
        }, 0);
      } else {
        return res.status(403).json({ error: 'User profile not found' });
      }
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

    // 4. Deduct 1 credit & log ledger entry
    const nextBalance = Math.max(0, currentCredits - 1);

    if (profile) {
      await supabaseServer
        .from('profiles')
        .update({ [creditColumn]: nextBalance })
        .eq(matchColumn, userId);
    }

    try {
      await supabaseServer.from('credit_ledger').insert({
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
