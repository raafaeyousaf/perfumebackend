import { Router } from 'express';
import { serveHeroImage, serveProductImage, serveStoredAsset, serveStoredFile } from '../controllers/mediaController.js';

const router = Router();

router.get('/file/:filename', serveStoredFile);
router.get('/asset/:hash', serveStoredAsset);
router.get('/product/:id/gallery/:index', serveProductImage);
router.get('/product/:id/:kind', serveProductImage);
router.get('/hero/:slot/:variant', serveHeroImage);

export default router;
