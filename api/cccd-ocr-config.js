/**
 * P19 server-side OCR capability announcement.
 * No credential, document content or personal data is returned or cached.
 */
module.exports = function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store, private, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method !== 'GET') return res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
  const enabled = Boolean(process.env.FPT_OCR_API_KEY);
  return res.status(200).json({
    enabled,
    provider: enabled ? 'FPT AI eKYC' : null,
    turnstileSiteKey: enabled ? String(process.env.TURNSTILE_SITE_KEY || '') : '',
    version: 'P20',
  });
};
