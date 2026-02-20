import express from 'express';
import Invoice from '../models/Invoice.js';
import Product from '../models/Product.js';

const router = express.Router();

/**
 * GET /api/dashboard
 * Returns { todaySales, monthlySales, lowStockCount }.
 * Optional: date=YYYY-MM-DD (client's "today") and tzOffset=minutes (getTimezoneOffset())
 * so "today" and "this month" match the user's timezone.
 */
router.get('/', async (req, res) => {
  try {
    const tzOffsetMinutes = req.query.tzOffset != null ? parseInt(req.query.tzOffset, 10) : 0;
    const tzOffsetMs = tzOffsetMinutes * 60 * 1000;

    let todayStart, todayEnd, monthStart, monthEnd;
    if (req.query.date && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)) {
      const [y, m, d] = req.query.date.split('-').map(Number);
      todayStart = new Date(Date.UTC(y, m - 1, d, 0, 0, 0, 0) + tzOffsetMs);
      todayEnd = new Date(todayStart.getTime() + 24 * 60 * 60 * 1000);
      monthStart = new Date(Date.UTC(y, m - 1, 1, 0, 0, 0, 0) + tzOffsetMs);
      monthEnd = new Date(Date.UTC(y, m, 1, 0, 0, 0, 0) + tzOffsetMs);
    } else {
      const now = new Date();
      todayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0));
      todayEnd = new Date(todayStart.getTime() + 24 * 60 * 60 * 1000);
      monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));
      monthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0, 0));
    }

    const [todayResult, monthResult, lowStockResult] = await Promise.all([
      Invoice.aggregate([
        { $match: { createdAt: { $gte: todayStart, $lt: todayEnd } } },
        { $group: { _id: null, total: { $sum: '$totalAmount' } } },
      ]),
      Invoice.aggregate([
        { $match: { createdAt: { $gte: monthStart, $lt: monthEnd } } },
        { $group: { _id: null, total: { $sum: '$totalAmount' } } },
      ]),
      Product.aggregate([
        { $match: { $expr: { $lte: ['$quantity', { $ifNull: ['$lowStockLevel', 0] }] } } },
        { $count: 'count' },
      ]),
    ]);

    const todaySales = todayResult[0]?.total ?? 0;
    const monthlySales = monthResult[0]?.total ?? 0;
    const lowStockCount = lowStockResult[0]?.count ?? 0;

    res.json({
      todaySales,
      monthlySales,
      lowStockCount,
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

export default router;
