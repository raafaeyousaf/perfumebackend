import express from 'express';
import cors from 'cors';
import compression from 'compression';
import dotenv from 'dotenv';
import productRoutes from './routes/productRoutes.js';
import authRoutes from './routes/authRoutes.js';
import categoryRoutes from './routes/categoryRoutes.js';
import orderRoutes from './routes/orderRoutes.js';
import heroRoutes from './routes/heroRoutes.js';
import mediaRoutes from './routes/mediaRoutes.js';
import uploadRoutes from './routes/uploadRoutes.js';
import { query } from './config/db.js';
import { ensureSchema } from './scripts/ensureSchema.js';
import { ensureUploadDirs, migrateStoredImages } from './services/mediaService.js';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;

const allowedOrigins = process.env.CORS_ORIGIN
  ? process.env.CORS_ORIGIN.split(',').map((o) => o.trim())
  : ['*'];

app.use(
  compression({
    filter: (req, res) => {
      if (req.path.startsWith('/api/uploads')) return false;
      return compression.filter(req, res);
    },
  })
);

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes('*') || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(null, true);
    },
    credentials: true,
  })
);

app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ extended: true, limit: '25mb' }));

app.get('/api/health', async (_req, res) => {
  try {
    const dbTest = await query('SELECT NOW()');
    res.json({
      status: 'online',
      message: 'THE PERFUME STORY API is healthy',
      database: 'connected',
      timestamp: dbTest.rows[0].now,
    });
  } catch (err: any) {
    res.status(500).json({
      status: 'degraded',
      message: 'Database connection issue',
      error: err.message,
    });
  }
});

app.use('/api/auth', authRoutes);
app.use('/api/categories', categoryRoutes);
app.use('/api/products', productRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/hero', heroRoutes);
app.use('/api/media', mediaRoutes);
app.use('/api/uploads', uploadRoutes);

app.use((_req, res) => {
  res.status(404).json({ success: false, message: 'API route not found' });
});

ensureSchema()
  .then(() => {
    ensureUploadDirs();
    console.log('Database schema verified: tables created or updated.');
    app.listen(PORT, () => {
      console.log(`=========================================`);
      console.log(`🌸 THE PERFUME STORY BACKEND RUNNING 🌸`);
      console.log(`Port: ${PORT}`);
      console.log(`Categories: http://localhost:${PORT}/api/categories`);
      console.log(`Products:   http://localhost:${PORT}/api/products`);
      console.log(`Orders:     http://localhost:${PORT}/api/orders`);
      console.log(`Hero:       http://localhost:${PORT}/api/hero`);
      console.log(`Auth:       http://localhost:${PORT}/api/auth/login`);
      console.log(`=========================================`);
      migrateStoredImages().catch((err) => {
        console.error('Image migration failed:', err);
      });
    });
  })
  .catch((err) => {
    console.error('Failed to ensure database schema before starting server:', err);
    process.exit(1);
  });
