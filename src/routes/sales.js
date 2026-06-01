const express = require('express');
const pool = require('../db/pool');
const { auth } = require('../middleware/auth');
const router = express.Router();

// GET /api/sales
router.get('/', auth, async (req, res) => {
  const { from, to, customer_id } = req.query;
  let query = `SELECT s.*, COALESCE(p.name, s.customer_name, 'Walk-in') as customer_display
    FROM sales s LEFT JOIN parties p ON s.customer_id = p.id WHERE 1=1`;
  const params = [];
  if (from) { params.push(from); query += ` AND s.sale_date >= $${params.length}`; }
  if (to) { params.push(to); query += ` AND s.sale_date <= $${params.length}`; }
  if (customer_id) { params.push(customer_id); query += ` AND s.customer_id = $${params.length}`; }
  query += ' ORDER BY s.sale_date DESC, s.id DESC';
  const result = await pool.query(query, params);
  res.json(result.rows);
});

// GET /api/sales/:id
router.get('/:id', auth, async (req, res) => {
  const sale = await pool.query(
    `SELECT s.*, COALESCE(p.name, s.customer_name, 'Walk-in') as customer_display,
     p.address as customer_address, p.pan_vat as customer_pan,
     c.name as company_name, c.address as company_address, c.pan_vat as company_pan
     FROM sales s
     LEFT JOIN parties p ON s.customer_id = p.id
     LEFT JOIN company c ON true
     WHERE s.id = $1`,
    [req.params.id]
  );
  if (!sale.rows[0]) return res.status(404).json({ error: 'Sale not found' });

  const items = await pool.query(
    `SELECT si.*, pr.product_name, pr.generic_name, pr.unit
     FROM sale_items si JOIN products pr ON si.product_id = pr.id
     WHERE si.sale_id = $1`,
    [req.params.id]
  );
  res.json({ ...sale.rows[0], items: items.rows });
});

// POST /api/sales (create new sale)
router.post('/', auth, async (req, res) => {
  const { bill_no, customer_id, customer_name, sale_date, items, discount_amount, payment_mode, paid_amount, bill_type, notes } = req.body;
  if (!bill_no || !items?.length) {
    return res.status(400).json({ error: 'bill_no and items are required' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Validate stock availability and expiry for each item
    for (const item of items) {
      const stockResult = await client.query(
        'SELECT id, quantity, expiry_date FROM stock WHERE id = $1 FOR UPDATE',
        [item.stock_id]
      );
      const stock = stockResult.rows[0];
      if (!stock) throw new Error(`Stock batch not found for item`);
      if (stock.quantity < item.quantity) throw new Error(`Insufficient stock for batch ${item.batch_no}`);

      const today = new Date();
      const expiry = new Date(stock.expiry_date);
      if (expiry <= today) throw new Error(`Product batch ${item.batch_no} has expired`);
    }

    // Calculate totals
    let subtotal = 0, vat_amount = 0;
    for (const item of items) {
      subtotal += item.quantity * item.sale_rate;
      vat_amount += (item.quantity * item.sale_rate * (item.vat_percent || 0)) / 100;
    }
    const disc = discount_amount || 0;
    const total_amount = subtotal - disc + vat_amount;
    const normalizedPaidAmount = paid_amount === undefined || paid_amount === null || paid_amount === ''
      ? (payment_mode === 'credit' ? 0 : total_amount)
      : Number(paid_amount);
    if (Number.isNaN(normalizedPaidAmount) || normalizedPaidAmount < 0) {
      throw new Error('Paid amount must be 0 or more');
    }
    if (normalizedPaidAmount > total_amount) {
      throw new Error('Paid amount cannot be greater than total amount');
    }
    const outstandingAmount = total_amount - normalizedPaidAmount;
    if (outstandingAmount > 0 && !customer_id) {
      throw new Error('Select a customer when paid amount is less than total');
    }

    // Insert sale header
    const saleResult = await client.query(
      `INSERT INTO sales (bill_no, customer_id, customer_name, sale_date, subtotal, discount_amount, vat_amount,
       total_amount, paid_amount, payment_mode, bill_type, notes, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
      [bill_no, customer_id || null, customer_name || null, sale_date || new Date(),
       subtotal, disc, vat_amount, total_amount, normalizedPaidAmount,
       payment_mode || 'cash', bill_type || 'tax_invoice', notes, req.user.id]
    );
    const sale = saleResult.rows[0];

    // Insert items and deduct stock
    for (const item of items) {
      const lineTotal = (item.quantity * item.sale_rate) - (item.discount_amount || 0) +
        ((item.quantity * item.sale_rate * (item.vat_percent || 0)) / 100);

      await client.query(
        `INSERT INTO sale_items (sale_id, product_id, stock_id, batch_no, expiry_date, quantity, sale_rate,
         mrp, vat_percent, vat_amount, discount_percent, discount_amount, total_amount)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [sale.id, item.product_id, item.stock_id, item.batch_no, item.expiry_date, item.quantity,
         item.sale_rate, item.mrp || 0, item.vat_percent || 0,
         ((item.quantity * item.sale_rate * (item.vat_percent || 0)) / 100),
         item.discount_percent || 0, item.discount_amount || 0, lineTotal]
      );

      // Deduct from stock
      await client.query(
        'UPDATE stock SET quantity = quantity - $1, updated_at = NOW() WHERE id = $2',
        [item.quantity, item.stock_id]
      );
    }

    // Ledger tracks only the unpaid balance for the customer.
    if (customer_id && outstandingAmount > 0) {
      await client.query(
        `INSERT INTO ledger (party_id, transaction_date, transaction_type, reference_id, reference_no, debit, narration)
         VALUES ($1,$2,'sale',$3,$4,$5,$6)`,
        [customer_id, sale_date || new Date(), sale.id, bill_no, outstandingAmount, `Sale outstanding: ${bill_no}`]
      );
    }

    await client.query('COMMIT');
    res.status(201).json(sale);
  } catch (err) {
    await client.query('ROLLBACK');
    if (err.code === '23505') return res.status(400).json({ error: 'Bill number already exists' });
    res.status(400).json({ error: err.message });
  } finally {
    client.release();
  }
});

// GET /api/sales/meta/next-bill-no
router.get('/meta/next-bill-no', auth, async (req, res) => {
  const result = await pool.query('SELECT bill_no FROM sales ORDER BY id DESC LIMIT 1');
  let next = 'S-0001';
  if (result.rows[0]) {
    const last = result.rows[0].bill_no.replace(/\D/g, '');
    const num = parseInt(last || 0) + 1;
    next = `S-${String(num).padStart(4, '0')}`;
  }
  res.json({ bill_no: next });
});

// GET /api/sales/stock/available/:product_id (get available batches for a product)
router.get('/stock/available/:product_id', auth, async (req, res) => {
  const result = await pool.query(
    `SELECT s.*, p.product_name, p.unit, p.vat_percent
     FROM stock s JOIN products p ON s.product_id = p.id
     WHERE s.product_id = $1 AND s.quantity > 0
     AND s.expiry_date > CURRENT_DATE
     ORDER BY s.expiry_date ASC`,
    [req.params.product_id]
  );
  res.json(result.rows);
});

module.exports = router;
