import { Router } from 'express';
import multer from 'multer';
import { uploadImage } from '../controllers/mediaController.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 12 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype.startsWith('image/')) {
      cb(null, true);
      return;
    }
    cb(new Error('Only image uploads are allowed'));
  },
});

const router = Router();

router.post('/', upload.single('image'), uploadImage);

export default router;
