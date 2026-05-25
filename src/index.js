const express = require('express');
const cors = require('cors');
require('dotenv').config();

const app = express();

// ── MIDDLEWARE ────────────────────────────────────────────────
app.use(cors({
  origin: process.env.FRONTEND_URL || '*',
  credentials: true,
}));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Request logger (simple)
app.use((req, res, next) => {
  console.log(`${new Date().toISOString()} ${req.method} ${req.path}`);
  next();
});

// ── ROUTES ────────────────────────────────────────────────────
app.use('/api/auth',      require('./routes/auth'));
app.use('/api/master',    require('./routes/master'));
app.use('/api/purchases', require('./routes/purchases'));
app.use('/api/sales',     require('./routes/sales'));
app.use('/api',           require('./routes/reports'));  // inventory, ledger, dashboard, vat, expenses

// ── HEALTH CHECK ──────────────────────────────────────────────
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    app: 'Ayush & Ashish Medicine Distributors API',
    time: new Date().toISOString(),
  });
});

// ── ROOT ──────────────────────────────────────────────────────
app.get('/', (req, res) => {
  res.json({
    message: '💊 Ayush & Ashish Medicine Distributors - Backend API',
    version: '1.0.0',
    endpoints: {
      auth:      '/api/auth',
      master:    '/api/master (company, parties, products, categories)',
      purchases: '/api/purchases',
      sales:     '/api/sales',
      inventory: '/api/stock',
      ledger:    '/api/ledger',
      payments:  '/api/payments',
      expenses:  '/api/expenses',
      vat:       '/api/vat',
      dashboard: '/api/dashboard',
      reports:   '/api/profit-loss',
    }
  });
});

// ── ERROR HANDLER ─────────────────────────────────────────────
app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  res.status(500).json({ error: 'Internal server error' });
});

// ── START ─────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`\n💊 Ayush & Ashish Medicine API running on port ${PORT}`);
  console.log(`   Health check: http://localhost:${PORT}/health\n`);
});

module.exports = app;
