import { Request, Response } from 'express';
import { query } from '../config/db.js';
import { getCache, setCache, invalidateCachePrefix } from '../services/cacheService.js';
import { isDataUrl, persistIncomingImage, toPublicMediaUrl } from '../services/mediaService.js';

const isValidImageValue = (value: unknown): value is string => {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  return (
    trimmed.startsWith('data:image/') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('/')
  );
};

const toPublicHeroRow = (row: any) => ({
  ...row,
  desktop_image: isDataUrl(row?.desktop_image) ? `/api/media/hero/${row.slot}/desktop` : toPublicMediaUrl(row.desktop_image),
  mobile_image: isDataUrl(row?.mobile_image) ? `/api/media/hero/${row.slot}/mobile` : toPublicMediaUrl(row.mobile_image),
});

export const getHeroImages = async (_req: Request, res: Response): Promise<void> => {
  try {
    const cached = getCache('hero:all');
    if (cached) {
      res.setHeader('Cache-Control', 'no-cache');
      res.json(cached);
      return;
    }

    const result = await query(
      `SELECT slot, desktop_image, mobile_image, updated_at FROM hero_images ORDER BY slot ASC`
    );
    const payload = {
      success: true,
      data: result.rows.map(toPublicHeroRow),
    };
    setCache('hero:all', payload, 30000);
    res.setHeader('Cache-Control', 'no-cache');
    res.json(payload);
  } catch (error: any) {
    console.error('Error fetching hero images:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch hero images',
      error: error.message,
    });
  }
};

export const updateHeroImages = async (req: Request, res: Response): Promise<void> => {
  try {
    const images = Array.isArray(req.body?.images) ? req.body.images : [];

    if (images.length === 0) {
      res.status(400).json({
        success: false,
        message: 'At least one hero image is required',
      });
      return;
    }

    for (const image of images) {
      const slot = Number(image?.slot);
      if (![1, 2, 3].includes(slot)) {
        res.status(400).json({
          success: false,
          message: 'Hero image slot must be 1, 2, or 3',
        });
        return;
      }

      if (!isValidImageValue(image?.desktop_image)) {
        res.status(400).json({
          success: false,
          message: `Hero Image ${slot} requires a valid desktop image`,
        });
        return;
      }

      const desktopImage = await persistIncomingImage(String(image.desktop_image).trim(), 2000, 'width');
      const mobileImage =
        image?.mobile_image && isValidImageValue(image.mobile_image)
          ? await persistIncomingImage(String(image.mobile_image).trim(), 1200, 'width')
          : null;

      await query(
        `
        INSERT INTO hero_images (slot, desktop_image, mobile_image, updated_at)
        VALUES ($1, $2, $3, CURRENT_TIMESTAMP)
        ON CONFLICT (slot) DO UPDATE SET
          desktop_image = EXCLUDED.desktop_image,
          mobile_image = EXCLUDED.mobile_image,
          updated_at = CURRENT_TIMESTAMP;
        `,
        [slot, desktopImage, mobileImage]
      );
    }

    invalidateCachePrefix('hero:');

    const result = await query(
      `SELECT slot, desktop_image, mobile_image, updated_at FROM hero_images ORDER BY slot ASC`
    );

    res.json({
      success: true,
      message: 'Hero images saved successfully',
      data: result.rows.map(toPublicHeroRow),
    });
  } catch (error: any) {
    console.error('Error updating hero images:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to update hero images',
      error: error.message,
    });
  }
};
