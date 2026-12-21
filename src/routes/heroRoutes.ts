import { Router } from 'express';
import { getHeroImages, updateHeroImages } from '../controllers/heroController.js';

const router = Router();

router.get('/', getHeroImages);
router.put('/', updateHeroImages);

export default router;
