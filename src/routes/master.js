const express = require('express');
const pool = require('../db/pool');
const { auth, adminOnly } = require('../middleware/auth');
const router = express.Router();

// ── COMPANY ──────────────────────────────────────────────────
router.get('/company', auth, async (req, res) => {
  const result = await pool.query('SELECT * FROM company LIMIT 1');
  res.json(result.rows[0] || {});
});

router.put('/company', auth, adminOnly, async (req, res) => {
  const { name, pan_vat, address, city, phone, email, fiscal_year_start } = req.body;
  try {
    const existing = await pool.query('SELECT id FROM company LIMIT 1');
    let result;
    if (existing.rows.length > 0) {
      result = await pool.query(
        `UPDATE company SET name=$1, pan_vat=$2, address=$3, city=$4, phone=$5, email=$6,
         fiscal_year_start=$7, updated_at=NOW() WHERE id=$8 RETURNING *`,
        [name, pan_vat, address, city, phone, email, fiscal_year_start, existing.rows[0].id]
      );
    } else {
      result = await pool.query(
        `INSERT INTO company (name, pan_vat, address, city, phone, email, fiscal_year_start)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [name, pan_vat, address, city, phone, email, fiscal_year_start]
      );
    }
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── PARTIES ──────────────────────────────────────────────────
router.get('/parties', auth, async (req, res) => {
  const { type, search } = req.query;
  let query = `SELECT p.*, 
    COALESCE((SELECT SUM(debit) - SUM(credit) FROM ledger WHERE party_id = p.id), 0) as current_balance
    FROM parties p WHERE p.is_active = true`;
  const params = [];
  if (type) { params.push(type); query += ` AND (p.party_type = $${params.length} OR p.party_type = 'both')`; }
  if (search) { params.push(`%${search}%`); query += ` AND p.name ILIKE $${params.length}`; }
  query += ' ORDER BY p.name';
  const result = await pool.query(query, params);
  res.json(result.rows);
});

router.get('/parties/:id', auth, async (req, res) => {
  const result = await pool.query('SELECT * FROM parties WHERE id = $1', [req.params.id]);
  if (!result.rows[0]) return res.status(404).json({ error: 'Party not found' });
  res.json(result.rows[0]);
});

router.post('/parties', auth, async (req, res) => {
  const { party_type, name, address, city, mobile, email, pan_vat, credit_days, credit_limit, opening_balance, opening_balance_type } = req.body;
  if (!name || !party_type) return res.status(400).json({ error: 'Name and party_type required' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const balance = Number(opening_balance || 0);
    const balanceType = opening_balance_type === 'credit' ? 'credit' : 'debit';
    const result = await client.query(
      `INSERT INTO parties (party_type, name, address, city, mobile, email, pan_vat, credit_days, credit_limit, opening_balance, opening_balance_type)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [party_type, name, address, city, mobile, email, pan_vat, credit_days || 0, credit_limit || 0, balance, balanceType]
    );
    const party = result.rows[0];
    if (balance > 0) {
      // Party balances are calculated as SUM(debit) - SUM(credit), so opening balance increases debit.
      await client.query(
        `INSERT INTO ledger (party_id, transaction_date, transaction_type, debit, credit, narration)
         VALUES ($1, CURRENT_DATE, 'opening_balance', $2, $3, $4)`,
        [
          party.id,
          balance,
          0,
          `Opening balance: ${name}`
        ]
      );
    }
    await client.query('COMMIT');
    res.status(201).json(result.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
});

router.put('/parties/:id', auth, async (req, res) => {
  const { party_type, name, address, city, mobile, email, pan_vat, credit_days, credit_limit } = req.body;
  try {
    const result = await pool.query(
      `UPDATE parties SET party_type=$1, name=$2, address=$3, city=$4, mobile=$5, email=$6,
       pan_vat=$7, credit_days=$8, credit_limit=$9, updated_at=NOW()
       WHERE id=$10 RETURNING *`,
      [party_type, name, address, city, mobile, email, pan_vat, credit_days, credit_limit, req.params.id]
    );
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── CATEGORIES ───────────────────────────────────────────────
router.get('/categories', auth, async (req, res) => {
  const result = await pool.query('SELECT * FROM categories ORDER BY name');
  res.json(result.rows);
});

router.post('/categories', auth, adminOnly, async (req, res) => {
  const { name, description } = req.body;
  try {
    const result = await pool.query(
      'INSERT INTO categories (name, description) VALUES ($1, $2) RETURNING *',
      [name, description]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    if (err.code === '23505') return res.status(400).json({ error: 'Category already exists' });
    res.status(500).json({ error: err.message });
  }
});

// ── MANUFACTURERS ─────────────────────────────────────────────
router.get('/manufacturers', auth, async (req, res) => {
  const result = await pool.query('SELECT * FROM manufacturers ORDER BY name');
  res.json(result.rows);
});

router.post('/manufacturers', auth, async (req, res) => {
  const { name, country } = req.body;
  try {
    const result = await pool.query(
      'INSERT INTO manufacturers (name, country) VALUES ($1, $2) ON CONFLICT (name) DO UPDATE SET country=$2 RETURNING *',
      [name, country]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── PRODUCTS ─────────────────────────────────────────────────
router.get('/products', auth, async (req, res) => {
  const { search, category_id } = req.query;
  let query = `SELECT p.*, c.name as category_name, m.name as manufacturer_name,
    COALESCE(SUM(s.quantity), 0) as current_stock
    FROM products p
    LEFT JOIN categories c ON p.category_id = c.id
    LEFT JOIN manufacturers m ON p.manufacturer_id = m.id
    LEFT JOIN stock s ON p.id = s.product_id AND s.quantity > 0
    WHERE p.is_active = true`;
  const params = [];
  if (search) { params.push(`%${search}%`); query += ` AND (p.product_name ILIKE $${params.length} OR p.generic_name ILIKE $${params.length})`; }
  if (category_id) { params.push(category_id); query += ` AND p.category_id = $${params.length}`; }
  query += ' GROUP BY p.id, c.name, m.name ORDER BY p.product_name';
  const result = await pool.query(query, params);
  res.json(result.rows);
});

router.get('/products/:id', auth, async (req, res) => {
  const result = await pool.query(
    `SELECT p.*, c.name as category_name, m.name as manufacturer_name FROM products p
     LEFT JOIN categories c ON p.category_id = c.id
     LEFT JOIN manufacturers m ON p.manufacturer_id = m.id
     WHERE p.id = $1`, [req.params.id]
  );
  if (!result.rows[0]) return res.status(404).json({ error: 'Product not found' });
  res.json(result.rows[0]);
});

router.post('/products', auth, async (req, res) => {
  const {
    product_name, generic_name, manufacturer_id, category_id, unit, purchase_rate, sale_rate, mrp,
    vat_percent, minimum_stock, barcode, hsn_code, opening_expiry_date, opening_quantity,
    opening_purchase_rate, opening_batch_no
  } = req.body;
  if (!product_name) return res.status(400).json({ error: 'Product name required' });
  const productUnit = unit || 'Pcs';
  const openingQty = Number(opening_quantity || 0);
  const openingRate = Number(opening_purchase_rate || 0);
  if (openingQty > 0 && !opening_expiry_date) {
    return res.status(400).json({ error: 'Expiry date required for old stock' });
  }
  if (openingQty > 0 && !opening_batch_no) {
    return res.status(400).json({ error: 'Batch number required for old stock' });
  }
  if (openingQty > 0 && openingRate <= 0) {
    return res.status(400).json({ error: 'Purchase rate required for old stock' });
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `INSERT INTO products (product_name, generic_name, manufacturer_id, category_id, unit, purchase_rate, sale_rate, mrp, vat_percent, minimum_stock, barcode, hsn_code)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
      [product_name, generic_name, manufacturer_id || null, category_id || null, productUnit, purchase_rate || 0, sale_rate || 0, mrp || 0, vat_percent || 0, minimum_stock || 0, barcode, hsn_code]
    );
    const product = result.rows[0];
    if (openingQty > 0) {
      await client.query(
        `INSERT INTO stock (product_id, batch_no, expiry_date, purchase_rate, sale_rate, mrp, quantity)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [product.id, opening_batch_no, opening_expiry_date, openingRate, sale_rate || 0, mrp || 0, openingQty]
      );
    }
    await client.query('COMMIT');
    res.status(201).json(result.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
});

router.put('/products/:id', auth, async (req, res) => {
  const { product_name, generic_name, manufacturer_id, category_id, unit, purchase_rate, sale_rate, mrp, vat_percent, minimum_stock, barcode } = req.body;
  try {
    const result = await pool.query(
      `UPDATE products SET product_name=$1, generic_name=$2, manufacturer_id=$3, category_id=$4,
       unit=$5, purchase_rate=$6, sale_rate=$7, mrp=$8, vat_percent=$9, minimum_stock=$10,
       barcode=$11, updated_at=NOW() WHERE id=$12 RETURNING *`,
      [product_name, generic_name, manufacturer_id, category_id, unit, purchase_rate, sale_rate, mrp, vat_percent, minimum_stock, barcode, req.params.id]
    );
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
