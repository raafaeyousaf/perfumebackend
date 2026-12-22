import { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { query } from '../config/db.js';
import {
  UPLOAD_DIR,
  ensureOptimizedVariant,
  isSafeMediaFileName,
  isSafeMediaHash,
  persistImageBuffer,
  resolveImageSource,
} from '../services/mediaService.js';

const sendImageFile = async (res: Response, filePath: string, width?: number): Promise<void> => {
  if (!fs.existsSync(filePath)) {
    res.status(404).json({ success: false, message: 'Image not found' });
    return;
  }
  const outputPath = await ensureOptimizedVariant(filePath, width);
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.setHeader('Content-Type', 'image/webp');
  res.sendFile(outputPath);
};

const parseWidth = (value: unknown): number | undefined => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
};

const serveResolvedImage = async (res: Response, value: string, width?: number): Promise<void> => {
  const resolved = await resolveImageSource(value);
  if (resolved.kind === 'file') {
    await sendImageFile(res, resolved.path, width);
    return;
  }
  if (resolved.kind === 'redirect') {
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.redirect(302, resolved.url);
    return;
  }
  res.status(404).json({ success: false, message: 'Image not found' });
};

export const serveStoredFile = async (req: Request, res: Response): Promise<void> => {
  try {
    const filename = String(req.params.filename || '');
    if (!isSafeMediaFileName(filename)) {
      res.status(400).json({ success: false, message: 'Invalid image filename' });
      return;
    }
    const filePath = path.join(UPLOAD_DIR, filename);
    await sendImageFile(res, filePath, parseWidth(req.query.w));
  } catch (error: any) {
    console.error('Error serving stored image:', error);
    res.status(500).json({ success: false, message: 'Failed to serve image' });
  }
};

export const serveStoredAsset = async (req: Request, res: Response): Promise<void> => {
  try {
    const hash = String(req.params.hash || '');
    if (!isSafeMediaHash(hash)) {
      res.status(400).json({ success: false, message: 'Invalid image id' });
      return;
    }
    const filePath = path.join(UPLOAD_DIR, `${hash.toLowerCase()}.webp`);
    await sendImageFile(res, filePath, parseWidth(req.query.w));
  } catch (error: any) {
    console.error('Error serving stored asset:', error);
    res.status(500).json({ success: false, message: 'Failed to serve image' });
  }
};

export const serveProductImage = async (req: Request, res: Response): Promise<void> => {
  try {
    const productId = Number(req.params.id);
    const kind = String(req.params.kind || (req.params.index !== undefined ? 'gallery' : 'main'));
    if (!Number.isInteger(productId) || productId <= 0) {
      res.status(400).json({ success: false, message: 'Invalid product id' });
      return;
    }

    const result = await query(`SELECT main_image, hover_image, gallery FROM products WHERE id = $1`, [productId]);
    if (result.rows.length === 0) {
      res.status(404).json({ success: false, message: 'Product not found' });
      return;
    }

    const row = result.rows[0];
    let value = '';
    if (kind === 'hover') value = row.hover_image || row.main_image;
    else if (kind === 'gallery') {
      const index = Number(req.params.index);
      const gallery = Array.isArray(row.gallery) ? row.gallery : [];
      value = typeof gallery[index] === 'string' ? gallery[index] : '';
    } else {
      value = row.main_image;
    }

    await serveResolvedImage(res, value, parseWidth(req.query.w));
  } catch (error: any) {
    console.error('Error serving product image:', error);
    res.status(500).json({ success: false, message: 'Failed to serve product image' });
  }
};

export const serveHeroImage = async (req: Request, res: Response): Promise<void> => {
  try {
    const slot = Number(req.params.slot);
    const variant = String(req.params.variant || 'desktop');
    if (![1, 2, 3].includes(slot)) {
      res.status(400).json({ success: false, message: 'Invalid hero slot' });
      return;
    }

    const result = await query(`SELECT desktop_image, mobile_image FROM hero_images WHERE slot = $1`, [slot]);
    if (result.rows.length === 0) {
      res.status(404).json({ success: false, message: 'Hero image not found' });
      return;
    }

    const row = result.rows[0];
    const value = variant === 'mobile' ? row.mobile_image || row.desktop_image : row.desktop_image;
    await serveResolvedImage(res, value, parseWidth(req.query.w));
  } catch (error: any) {
    console.error('Error serving hero image:', error);
    res.status(500).json({ success: false, message: 'Failed to serve hero image' });
  }
};

const writeProgressLine = (res: Response, payload: Record<string, unknown>) => {
  res.write(`${JSON.stringify(payload)}\n`);
  if (typeof (res as any).flush === 'function') {
    (res as any).flush();
  }
};

export const uploadImage = async (req: Request, res: Response): Promise<void> => {
  const wantsStream = String(req.headers.accept || '').includes('application/x-ndjson');

  try {
    const file = req.file;
    if (!file?.buffer) {
      res.status(400).json({ success: false, message: 'Image file is required' });
      return;
    }

    const maxWidth = Number(req.body?.maxWidth) || 1600;
    const safeMaxWidth = Math.min(Math.max(maxWidth, 800), 2400);
    const fit = String(req.body?.fit || 'product') === 'width' ? 'width' : 'product';

    if (!wantsStream) {
      const url = await persistImageBuffer(file.buffer, safeMaxWidth, undefined, fit);
      res.status(201).json({
        success: true,
        url,
        bytes: file.size,
      });
      return;
    }

    res.status(200);
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof (res as any).flushHeaders === 'function') {
      (res as any).flushHeaders();
    }

    writeProgressLine(res, { percent: 4, stage: 'Image received' });

    const url = await persistImageBuffer(file.buffer, safeMaxWidth, (progress) => {
      writeProgressLine(res, progress);
    }, fit);

    writeProgressLine(res, {
      success: true,
      percent: 100,
      stage: 'Done',
      url,
      bytes: file.size,
    });
    res.end();
  } catch (error: any) {
    console.error('Error uploading image:', error);
    if (wantsStream && !res.headersSent) {
      res.status(500);
      res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    }
    if (wantsStream && res.headersSent) {
      writeProgressLine(res, { success: false, message: 'Failed to upload image', error: error.message });
      res.end();
      return;
    }
    res.status(500).json({ success: false, message: 'Failed to upload image', error: error.message });
  }
};
