import express from 'express';
import Product from '../models/Product.js';

const router = express.Router();

// Get all products (optional: page, limit, lowStock=true, search=name)
// When page/limit omitted, returns plain array for backward compat.
router.get('/', async (req, res) => {
  try {
    const hasPagination = req.query.page != null || req.query.limit != null;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(500, Math.max(1, parseInt(req.query.limit, 10) || 100));
    const lowStock = req.query.lowStock === 'true' || req.query.lowStock === '1';
    const search = (req.query.search || '').trim();

    const filter = {};
    if (lowStock) {
      filter.$expr = { $lte: ['$quantity', { $ifNull: ['$lowStockLevel', 0] }] };
    }
    if (search) {
      filter.name = { $regex: search, $options: 'i' };
    }

    if (!hasPagination) {
      const products = await Product.find(filter).sort({ name: 1 }).lean();
      return res.json(products);
    }

    const [products, total] = await Promise.all([
      Product.find(filter).sort({ name: 1 }).skip((page - 1) * limit).limit(limit).lean(),
      Product.countDocuments(filter),
    ]);

    res.json({
      data: products,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get one product by id (MongoDB _id)
router.get('/:id', async (req, res) => {
  try {
    const product = await Product.findById(req.params.id);
    if (!product) {
      return res.status(404).json({ error: 'Product not found' });
    }
    res.json(product);
  } catch (error) {
    if (error.name === 'CastError') {
      return res.status(400).json({ error: 'Invalid product id' });
    }
    res.status(500).json({ error: error.message });
  }
});

// Create product (validate required fields)
router.post('/', async (req, res) => {
  try {
    const { name, costPrice, sellingPrice, quantity, lowStockLevel } = req.body;
    if (!name || (typeof name === 'string' && name.trim() === '')) {
      return res.status(400).json({ error: 'Product name is required' });
    }
    const numCost = Number(costPrice);
    const numSelling = Number(sellingPrice);
    const numQty = Number(quantity);
    if (Number.isNaN(numCost) || numCost < 0) {
      return res.status(400).json({ error: 'Valid costPrice is required' });
    }
    if (Number.isNaN(numSelling) || numSelling < 0) {
      return res.status(400).json({ error: 'Valid sellingPrice is required' });
    }
    if (Number.isNaN(numQty) || numQty < 0) {
      return res.status(400).json({ error: 'Valid quantity is required' });
    }
    const product = new Product({
      name: String(name).trim(),
      costPrice: numCost,
      sellingPrice: numSelling,
      quantity: Math.floor(numQty),
      lowStockLevel: typeof lowStockLevel === 'number' && !Number.isNaN(lowStockLevel) ? Math.floor(lowStockLevel) : 0,
    });
    await product.save();
    res.status(201).json(product);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// Update product (partial update allowed)
router.put('/:id', async (req, res) => {
  try {
    const updates = { ...req.body, updatedAt: new Date() };
    delete updates._id;
    delete updates.createdAt;
    const product = await Product.findByIdAndUpdate(
      req.params.id,
      updates,
      { new: true, runValidators: true }
    );
    if (!product) {
      return res.status(404).json({ error: 'Product not found' });
    }
    res.json(product);
  } catch (error) {
    if (error.name === 'CastError') {
      return res.status(400).json({ error: 'Invalid product id' });
    }
    res.status(400).json({ error: error.message });
  }
});

// Delete product
router.delete('/:id', async (req, res) => {
  try {
    const product = await Product.findByIdAndDelete(req.params.id);
    if (!product) {
      return res.status(404).json({ error: 'Product not found' });
    }
    res.json({ message: 'Product deleted' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Bulk sync
router.post('/sync', async (req, res) => {
  try {
    const { products, deviceId } = req.body;
    const results = [];

    for (const productData of products) {
      if (productData._id) {
        // Update existing
        const product = await Product.findByIdAndUpdate(
          productData._id,
          { ...productData, syncedAt: new Date(), deviceId },
          { new: true, upsert: true }
        );
        results.push(product);
      } else {
        // Create new
        const product = new Product({ ...productData, deviceId });
        await product.save();
        results.push(product);
      }
    }

    res.json({ success: true, products: results });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

export default router;
