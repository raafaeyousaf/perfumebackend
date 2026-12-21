import { Request, Response } from 'express';
import crypto from 'crypto';
import { query } from '../config/db.js';

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_URL = 'https://www.googleapis.com/oauth2/v3/userinfo';

const getLiveDomain = () =>
  (process.env.APP_DOMAIN || 'thepperfumestory.com').replace(/^https?:\/\//, '').replace(/\/$/, '');

const getFrontendUrl = () => {
  if (process.env.FRONTEND_URL) {
    return process.env.FRONTEND_URL.replace(/\/$/, '');
  }
  if (process.env.NODE_ENV === 'production') {
    return `https://${getLiveDomain()}`;
  }
  return 'http://localhost:5173';
};

const getRedirectUri = () => {
  if (process.env.GOOGLE_REDIRECT_URI) {
    return process.env.GOOGLE_REDIRECT_URI;
  }
  if (process.env.NODE_ENV === 'production') {
    return `${getFrontendUrl()}/api/auth/google/callback`;
  }
  return 'http://localhost:5000/api/auth/google/callback';
};

const randomToken = () => crypto.randomBytes(24).toString('hex');

const safeRedirect = (value: unknown): string => {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith('//')) return '';
  return trimmed;
};

const loginPageUrl = (params: Record<string, string>) => {
  const url = new URL('/accounts/login', `${getFrontendUrl()}/`);
  Object.entries(params).forEach(([key, value]) => {
    if (value) url.searchParams.set(key, value);
  });
  return url.toString();
};

const ensureGoogleAuthTables = async () => {
  await query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS google_id VARCHAR(255);`);
  await query(`
    CREATE TABLE IF NOT EXISTS oauth_states (
      state VARCHAR(64) PRIMARY KEY,
      redirect TEXT,
      expires_at TIMESTAMP WITH TIME ZONE NOT NULL
    );
  `);
  await query(`
    CREATE TABLE IF NOT EXISTS oauth_tickets (
      ticket VARCHAR(64) PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TIMESTAMP WITH TIME ZONE NOT NULL
    );
  `);
};

export const startGoogleAuth = async (req: Request, res: Response): Promise<void> => {
  try {
    const clientId = process.env.GOOGLE_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET;

    if (!clientId || !clientSecret) {
      res.redirect(loginPageUrl({ google_error: 'Google login is not configured yet.' }));
      return;
    }

    await ensureGoogleAuthTables();
    await query(`DELETE FROM oauth_states WHERE expires_at < NOW()`);

    const state = randomToken();
    const redirect = safeRedirect(req.query.redirect);
    await query(
      `INSERT INTO oauth_states (state, redirect, expires_at) VALUES ($1, $2, NOW() + INTERVAL '10 minutes')`,
      [state, redirect]
    );

    const googleUrl = new URL(GOOGLE_AUTH_URL);
    googleUrl.searchParams.set('client_id', clientId);
    googleUrl.searchParams.set('redirect_uri', getRedirectUri());
    googleUrl.searchParams.set('response_type', 'code');
    googleUrl.searchParams.set('scope', 'openid email profile');
    googleUrl.searchParams.set('state', state);
    googleUrl.searchParams.set('prompt', 'select_account');
    googleUrl.searchParams.set('access_type', 'online');

    res.redirect(googleUrl.toString());
  } catch (error: any) {
    console.error('Error starting Google auth:', error);
    res.redirect(loginPageUrl({ google_error: 'Could not start Google login.' }));
  }
};

export const handleGoogleCallback = async (req: Request, res: Response): Promise<void> => {
  const fallbackRedirect = safeRedirect(req.query.redirect);

  try {
    const clientId = process.env.GOOGLE_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const oauthError = typeof req.query.error === 'string' ? req.query.error : '';

    if (oauthError) {
      res.redirect(loginPageUrl({ google_error: 'Google login was cancelled.', redirect: fallbackRedirect }));
      return;
    }

    if (!clientId || !clientSecret || !code || !state) {
      res.redirect(loginPageUrl({ google_error: 'Google login failed. Please try again.', redirect: fallbackRedirect }));
      return;
    }

    await ensureGoogleAuthTables();

    const stateResult = await query(
      `DELETE FROM oauth_states WHERE state = $1 AND expires_at > NOW() RETURNING redirect`,
      [state]
    );

    if (stateResult.rows.length === 0) {
      res.redirect(loginPageUrl({ google_error: 'Google login expired. Please try again.' }));
      return;
    }

    const redirect = safeRedirect(stateResult.rows[0].redirect);

    const tokenRes = await fetch(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: getRedirectUri(),
        grant_type: 'authorization_code',
      }),
    });

    const tokenJson: any = await tokenRes.json();
    if (!tokenRes.ok || !tokenJson.access_token) {
      console.error('Google token exchange failed:', tokenJson?.error || tokenRes.status);
      res.redirect(loginPageUrl({ google_error: 'Google login failed. Please try again.', redirect }));
      return;
    }

    const profileRes = await fetch(GOOGLE_USERINFO_URL, {
      headers: { Authorization: `Bearer ${tokenJson.access_token}` },
    });
    const profile: any = await profileRes.json();

    const email = typeof profile.email === 'string' ? profile.email.trim().toLowerCase() : '';
    const googleId = typeof profile.sub === 'string' ? profile.sub : '';
    const name =
      (typeof profile.name === 'string' && profile.name.trim()) ||
      (email ? email.split('@')[0] : 'Google User');

    if (!profileRes.ok || !email || !googleId || profile.email_verified === false) {
      res.redirect(loginPageUrl({ google_error: 'Google account email could not be verified.', redirect }));
      return;
    }

    const existing = await query(
      `SELECT id, name, email, role, google_id FROM users WHERE LOWER(email) = LOWER($1) OR google_id = $2 LIMIT 1`,
      [email, googleId]
    );

    let user = existing.rows[0];

    if (user) {
      if (!user.google_id) {
        await query(`UPDATE users SET google_id = $1 WHERE id = $2`, [googleId, user.id]);
      }
    } else {
      const created = await query(
        `INSERT INTO users (name, email, password, role, google_id)
         VALUES ($1, $2, $3, 'buyer', $4)
         RETURNING id, name, email, role, google_id`,
        [name.slice(0, 100), email, `google-${randomToken()}`, googleId]
      );
      user = created.rows[0];
    }

    const ticket = randomToken();
    await query(`DELETE FROM oauth_tickets WHERE expires_at < NOW()`);
    await query(
      `INSERT INTO oauth_tickets (ticket, user_id, expires_at) VALUES ($1, $2, NOW() + INTERVAL '5 minutes')`,
      [ticket, user.id]
    );

    res.redirect(loginPageUrl({ google_ticket: ticket, redirect }));
  } catch (error: any) {
    console.error('Error handling Google callback:', error);
    res.redirect(loginPageUrl({ google_error: 'Google login failed. Please try again.', redirect: fallbackRedirect }));
  }
};

export const completeGoogleAuth = async (req: Request, res: Response): Promise<void> => {
  try {
    const ticket = typeof req.query.ticket === 'string' ? req.query.ticket.trim() : '';
    if (!ticket) {
      res.status(400).json({ success: false, message: 'Google login ticket is required.' });
      return;
    }

    await ensureGoogleAuthTables();

    const ticketResult = await query(
      `DELETE FROM oauth_tickets WHERE ticket = $1 AND expires_at > NOW() RETURNING user_id`,
      [ticket]
    );

    if (ticketResult.rows.length === 0) {
      res.status(400).json({ success: false, message: 'Google login expired. Please try again.' });
      return;
    }

    const userResult = await query(
      `SELECT id, name, email, role FROM users WHERE id = $1`,
      [ticketResult.rows[0].user_id]
    );

    if (userResult.rows.length === 0) {
      res.status(404).json({ success: false, message: 'Google account was not found.' });
      return;
    }

    const user = userResult.rows[0];
    res.json({
      success: true,
      message: 'Logged in with Google successfully',
      user,
      token: `${user.role}-token-${user.id}-${Date.now()}`,
    });
  } catch (error: any) {
    console.error('Error completing Google auth:', error);
    res.status(500).json({
      success: false,
      message: 'Server error during Google login.',
    });
  }
};
