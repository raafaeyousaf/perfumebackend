import { Request, Response } from 'express';
import { query } from '../config/db.js';
import { ensureSchema } from '../scripts/ensureSchema.js';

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

export const getHeroImages = async (_req: Request, res: Response): Promise<void> => {
  try {
    await ensureSchema();
    const result = await query(
      `SELECT slot, desktop_image, mobile_image, updated_at FROM hero_images ORDER BY slot ASC`
    );
    res.json({
      success: true,
      data: result.rows,
    });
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
    await ensureSchema();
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

      const mobileImage =
        image?.mobile_image && isValidImageValue(image.mobile_image)
          ? String(image.mobile_image).trim()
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
        [slot, String(image.desktop_image).trim(), mobileImage]
      );
    }

    const result = await query(
      `SELECT slot, desktop_image, mobile_image, updated_at FROM hero_images ORDER BY slot ASC`
    );

    res.json({
      success: true,
      message: 'Hero images saved successfully',
      data: result.rows,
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
