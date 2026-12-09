import { createClient } from '@supabase/supabase-js';

export default async function handler(req, res) {
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const adminPin = process.env.ADMIN_APPROVAL_PIN;

  if (!supabaseUrl || !serviceRoleKey || !adminPin) {
    return res.status(500).json({ error: 'Admin or Supabase server config missing' });
  }

  const providedPin = String(req.headers['x-admin-pin'] || '').trim();
  if (!providedPin || providedPin !== adminPin.trim()) {
    return res.status(401).json({ error: 'Invalid Admin PIN' });
  }

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // GET: Fetch recent payment requests
  if (req.method === 'GET') {
    const { data, error } = await supabaseAdmin
      .from('payment_requests')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(50);

    if (error) {
      return res.status(500).json({ error: error.message });
    }
    return res.status(200).json({ requests: data || [] });
  }

  // POST: Approve or Reject a payment request
  if (req.method === 'POST') {
    const { requestId, action } = req.body || {};
    if (!requestId || !['approve', 'reject'].includes(action)) {
      return res.status(400).json({ error: 'Invalid requestId or action' });
    }

    const { data: paymentReq, error: fetchErr } = await supabaseAdmin
      .from('payment_requests')
      .select('*')
      .eq('id', requestId)
      .maybeSingle();

    if (fetchErr || !paymentReq) {
      return res.status(404).json({ error: 'Payment request not found' });
    }

    if (paymentReq.status !== 'pending') {
      return res.status(400).json({ error: `Request is already ${paymentReq.status}` });
    }

    if (action === 'reject') {
      const { error: rejErr } = await supabaseAdmin
        .from('payment_requests')
        .update({ status: 'rejected', reviewed_at: new Date().toISOString() })
        .eq('id', requestId);

      if (rejErr) return res.status(500).json({ error: rejErr.message });
      return res.status(200).json({ success: true, status: 'rejected' });
    }

    // Approve & credit user's profile
    const creditsToAdd = Number(paymentReq.credits || 0);
    const userId = paymentReq.user_id;

    const { data: profile } = await supabaseAdmin
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .maybeSingle();

    if (profile) {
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

      const { error: updErr } = await supabaseAdmin
        .from('profiles')
        .update({ [creditColumn]: currentCredits + creditsToAdd })
        .eq('id', userId);

      if (updErr) return res.status(500).json({ error: updErr.message });
    }

    await supabaseAdmin
      .from('payment_requests')
      .update({ status: 'approved', reviewed_at: new Date().toISOString() })
      .eq('id', requestId);

    try {
      await supabaseAdmin.from('credit_ledger').insert({
        user_id: userId,
        delta: creditsToAdd,
        reason: `${paymentReq.payment_method.toUpperCase()} top-up +${creditsToAdd} credits (TID: ${paymentReq.transaction_id})`,
      });
    } catch (_) {}

    return res.status(200).json({ success: true, status: 'approved', credited: creditsToAdd });
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
