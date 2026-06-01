const express = require('express');
const pool = require('../db/pool');
const { auth } = require('../middleware/auth');
const router = express.Router();

// GET /api/purchases
router.get('/', auth, async (req, res) => {
  const { from, to, supplier_id } = req.query;
  let query = `SELECT pu.*, p.name as supplier_name
    FROM purchases pu JOIN parties p ON pu.supplier_id = p.id
    WHERE 1=1`;
  const params = [];
  if (from) { params.push(from); query += ` AND pu.purchase_date >= $${params.length}`; }
  if (to) { params.push(to); query += ` AND pu.purchase_date <= $${params.length}`; }
  if (supplier_id) { params.push(supplier_id); query += ` AND pu.supplier_id = $${params.length}`; }
  query += ' ORDER BY pu.purchase_date DESC, pu.id DESC';
  const result = await pool.query(query, params);
  res.json(result.rows);
});

// GET /api/purchases/:id (with items)
router.get('/:id', auth, async (req, res) => {
  const purchase = await pool.query(
    `SELECT pu.*, p.name as supplier_name, p.address as supplier_address, p.pan_vat as supplier_pan
     FROM purchases pu JOIN parties p ON pu.supplier_id = p.id WHERE pu.id = $1`,
    [req.params.id]
  );
  if (!purchase.rows[0]) return res.status(404).json({ error: 'Purchase not found' });

  const items = await pool.query(
    `SELECT pi.*, pr.product_name, pr.generic_name, pr.unit
     FROM purchase_items pi JOIN products pr ON pi.product_id = pr.id
     WHERE pi.purchase_id = $1`,
    [req.params.id]
  );
  res.json({ ...purchase.rows[0], items: items.rows });
});

// POST /api/purchases (create new purchase)
router.post('/', auth, async (req, res) => {
  const { bill_no, supplier_id, purchase_date, items, discount_amount, payment_mode, paid_amount, notes } = req.body;
  if (!bill_no || !supplier_id || !items?.length) {
    return res.status(400).json({ error: 'bill_no, supplier_id and items are required' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Calculate totals
    let subtotal = 0, vat_amount = 0;
    for (const item of items) {
      const lineTotal = item.quantity * item.purchase_rate;
      const lineDiscount = (lineTotal * (item.discount_percent || 0)) / 100;
      const lineVat = ((lineTotal - lineDiscount) * (item.vat_percent || 0)) / 100;
      subtotal += lineTotal;
      vat_amount += lineVat;
    }
    const disc = discount_amount || 0;
    const total_amount = subtotal - disc + vat_amount;

    // Insert purchase header
    const purchaseResult = await client.query(
      `INSERT INTO purchases (bill_no, supplier_id, purchase_date, subtotal, discount_amount, vat_amount, total_amount, paid_amount, payment_mode, notes, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [bill_no, supplier_id, purchase_date || new Date(), subtotal, disc, vat_amount, total_amount, paid_amount || 0, payment_mode || 'credit', notes, req.user.id]
    );
    const purchase = purchaseResult.rows[0];

    // Insert items + update stock
    for (const item of items) {
      const lineSubtotal = item.quantity * item.purchase_rate;
      const lineDiscount = (lineSubtotal * (item.discount_percent || 0)) / 100;
      const lineVat = ((lineSubtotal - lineDiscount) * (item.vat_percent || 0)) / 100;
      const lineTotal = lineSubtotal - lineDiscount + lineVat;

      await client.query(
        `INSERT INTO purchase_items (purchase_id, product_id, batch_no, mfg_date, expiry_date, quantity, free_qty,
         purchase_rate, sale_rate, mrp, vat_percent, vat_amount, discount_percent, discount_amount, total_amount)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
        [purchase.id, item.product_id, item.batch_no, item.mfg_date, item.expiry_date,
         item.quantity, item.free_qty || 0, item.purchase_rate, item.sale_rate || 0, item.mrp || 0,
         item.vat_percent || 0, lineVat,
         item.discount_percent || 0, lineDiscount, lineTotal]
      );

      // Update stock (batch-wise) - add free qty to total
      const totalQty = item.quantity + (item.free_qty || 0);
      await client.query(
        `INSERT INTO stock (product_id, batch_no, mfg_date, expiry_date, purchase_rate, sale_rate, mrp, quantity)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (product_id, batch_no) DO UPDATE
         SET quantity = stock.quantity + $8, expiry_date=$4, purchase_rate=$5, sale_rate=$6, mrp=$7, updated_at=NOW()`,
        [item.product_id, item.batch_no, item.mfg_date, item.expiry_date,
         item.purchase_rate, item.sale_rate || 0, item.mrp || 0, totalQty]
      );
    }

    // Ledger entry for supplier (debit = we owe them)
    await client.query(
      `INSERT INTO ledger (party_id, transaction_date, transaction_type, reference_id, reference_no, debit, narration)
       VALUES ($1,$2,'purchase',$3,$4,$5,$6)`,
      [supplier_id, purchase_date || new Date(), purchase.id, bill_no, total_amount, `Purchase: ${bill_no}`]
    );

    // If partial/full payment, add credit entry
    if (paid_amount && paid_amount > 0) {
      await client.query(
        `INSERT INTO ledger (party_id, transaction_date, transaction_type, reference_id, reference_no, credit, narration)
         VALUES ($1,$2,'payment',$3,$4,$5,$6)`,
        [supplier_id, purchase_date || new Date(), purchase.id, bill_no, paid_amount, `Payment against: ${bill_no}`]
      );
    }

    await client.query('COMMIT');
    res.status(201).json(purchase);
  } catch (err) {
    await client.query('ROLLBACK');
    if (err.code === '23505') return res.status(400).json({ error: 'Bill number already exists' });
    res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
});

// GET /api/purchases/next-bill-no
router.get('/meta/next-bill-no', auth, async (req, res) => {
  const result = await pool.query(
    `SELECT bill_no FROM purchases ORDER BY id DESC LIMIT 1`
  );
  let next = 'P-0001';
  if (result.rows[0]) {
    const last = result.rows[0].bill_no.replace(/\D/g, '');
    const num = parseInt(last || 0) + 1;
    next = `P-${String(num).padStart(4, '0')}`;
  }
  res.json({ bill_no: next });
});

module.exports = router;
