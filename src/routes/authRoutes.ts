import { Router } from 'express';
import { login, register, sendOtp, verifyOtp } from '../controllers/authController.js';
import {
  startGoogleAuth,
  handleGoogleCallback,
  completeGoogleAuth,
} from '../controllers/googleAuthController.js';

const router = Router();

// Standard Auth
router.post('/login', login);
router.post('/register', register);

// Google OAuth
router.get('/google', startGoogleAuth);
router.get('/google/callback', handleGoogleCallback);
router.get('/google/complete', completeGoogleAuth);

// OTP Email Auth (Sender: contact@thepperfumestory.com)
router.post('/send-otp', sendOtp);
router.post('/verify-otp', verifyOtp);

export default router;
