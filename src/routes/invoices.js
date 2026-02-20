import express from 'express';
import Invoice from '../models/Invoice.js';
import Product from '../models/Product.js';
import Counter from '../models/Counter.js';

const router = express.Router();

// Get all invoices (optional: page, limit, from=ISO, to=ISO)
// When page/limit omitted, returns plain array for backward compat.
router.get('/', async (req, res) => {
  try {
    const hasPagination = req.query.page != null || req.query.limit != null;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(500, Math.max(1, parseInt(req.query.limit, 10) || 100));
    const from = req.query.from ? new Date(req.query.from) : null;
    const to = req.query.to ? new Date(req.query.to) : null;

    const filter = {};
    if (from && !Number.isNaN(from.getTime())) filter.createdAt = { ...filter.createdAt, $gte: from };
    if (to && !Number.isNaN(to.getTime())) filter.createdAt = { ...filter.createdAt, $lte: to };

    if (!hasPagination) {
      const invoices = await Invoice.find(filter)
        .populate('items.productId')
        .sort({ createdAt: -1 })
        .lean();
      return res.json(invoices);
    }

    const [invoices, total] = await Promise.all([
      Invoice.find(filter)
        .populate('items.productId')
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Invoice.countDocuments(filter),
    ]);

    res.json({
      data: invoices,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get invoice by ID
router.get('/:id', async (req, res) => {
  try {
    const invoice = await Invoice.findById(req.params.id)
      .populate('items.productId');
    if (!invoice) {
      return res.status(404).json({ error: 'Invoice not found' });
    }
    res.json(invoice);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Create invoice (validates items, resolves product names, decrements stock)
router.post('/', async (req, res) => {
  try {
    const { totalAmount, totalItems, items } = req.body;
    if (typeof totalAmount !== 'number' || totalAmount < 0) {
      return res.status(400).json({ error: 'Valid totalAmount is required' });
    }
    if (typeof totalItems !== 'number' || totalItems < 0) {
      return res.status(400).json({ error: 'Valid totalItems is required' });
    }
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'At least one item is required' });
    }

    const invoiceItems = [];
    for (const row of items) {
      const productId = row.productId;
      const quantity = Number(row.quantity);
      const price = Number(row.price);
      if (!productId || quantity <= 0 || Number.isNaN(quantity) || price < 0 || Number.isNaN(price)) {
        return res.status(400).json({ error: 'Each item must have productId, quantity > 0, and price >= 0' });
      }
      const product = await Product.findById(productId);
      if (!product) {
        return res.status(400).json({ error: `Product not found: ${productId}` });
      }
      if (product.quantity < quantity) {
        return res.status(400).json({ error: `Insufficient stock for ${product.name}: have ${product.quantity}, need ${quantity}` });
      }
      invoiceItems.push({
        productId: product._id,
        productName: product.name,
        quantity,
        price,
      });
    }

    const counter = await Counter.findByIdAndUpdate(
      'invoice',
      { $inc: { seq: 1 } },
      { new: true, upsert: true }
    );
    const invoiceNumber = `INV-${String(counter.seq).padStart(6, '0')}`;

    const invoice = new Invoice({
      invoiceNumber,
      totalAmount,
      totalItems,
      items: invoiceItems,
    });
    await invoice.save();

    // Decrement product quantities
    for (const item of invoiceItems) {
      await Product.findByIdAndUpdate(item.productId, {
        $inc: { quantity: -item.quantity },
        updatedAt: new Date(),
      });
    }

    const populated = await Invoice.findById(invoice._id).populate('items.productId');
    res.status(201).json(populated);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// Delete invoice (restore product quantities, then delete)
router.delete('/:id', async (req, res) => {
  try {
    const invoice = await Invoice.findById(req.params.id);
    if (!invoice) {
      return res.status(404).json({ error: 'Invoice not found' });
    }
    // Restore product quantities
    for (const item of invoice.items) {
      const productId = item.productId && item.productId._id ? item.productId._id : item.productId;
      if (productId) {
        await Product.findByIdAndUpdate(productId, {
          $inc: { quantity: item.quantity },
          updatedAt: new Date(),
        });
      }
    }
    await Invoice.findByIdAndDelete(req.params.id);
    res.json({ message: 'Invoice deleted' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Bulk sync
router.post('/sync', async (req, res) => {
  try {
    const { invoices, deviceId } = req.body;
    const results = [];

    for (const invoiceData of invoices) {
      if (invoiceData._id) {
        const invoice = await Invoice.findByIdAndUpdate(
          invoiceData._id,
          { ...invoiceData, syncedAt: new Date(), deviceId },
          { new: true, upsert: true }
        );
        results.push(invoice);
      } else {
        const invoice = new Invoice({ ...invoiceData, deviceId });
        await invoice.save();
        results.push(invoice);
      }
    }

    res.json({ success: true, invoices: results });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

export default router;
