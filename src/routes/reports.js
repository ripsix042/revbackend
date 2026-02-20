import express from 'express';
import Invoice from '../models/Invoice.js';

const router = express.Router();

/**
 * GET /api/reports/monthly?month=1&year=2025&tzOffset=minutes
 * Returns { totalSales, totalProfit, totalInvoices } for the given month/year.
 * tzOffset (optional): client getTimezoneOffset() so the month is in user's timezone.
 */
router.get('/monthly', async (req, res) => {
  try {
    const month = parseInt(req.query.month, 10);
    const year = parseInt(req.query.year, 10);
    if (
      Number.isNaN(month) ||
      month < 1 ||
      month > 12 ||
      Number.isNaN(year) ||
      year < 2000
    ) {
      return res.status(400).json({
        error: 'Valid month (1-12) and year are required',
      });
    }

    const tzOffsetMinutes = req.query.tzOffset != null ? parseInt(req.query.tzOffset, 10) : 0;
    const tzOffsetMs = tzOffsetMinutes * 60 * 1000;
    const start = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0) + tzOffsetMs);
    const end = new Date(Date.UTC(year, month, 1, 0, 0, 0, 0) + tzOffsetMs);

    const result = await Invoice.aggregate([
      { $match: { createdAt: { $gte: start, $lt: end } } },
      {
        $facet: {
          summary: [
            {
              $group: {
                _id: null,
                totalSales: { $sum: '$totalAmount' },
                totalInvoices: { $sum: 1 },
              },
            },
          ],
          forProfit: [
            { $unwind: '$items' },
            {
              $lookup: {
                from: 'products',
                localField: 'items.productId',
                foreignField: '_id',
                as: 'product',
              },
            },
            { $unwind: { path: '$product', preserveNullAndEmptyArrays: true } },
            {
              $group: {
                _id: null,
                totalProfit: {
                  $sum: {
                    $multiply: [
                      { $subtract: ['$items.price', { $ifNull: ['$product.costPrice', 0] }] },
                      '$items.quantity',
                    ],
                  },
                },
              },
            },
          ],
        },
      },
    ]);

    const summary = result[0]?.summary?.[0];
    const profitDoc = result[0]?.forProfit?.[0];
    const totalSales = summary?.totalSales ?? 0;
    const totalInvoices = summary?.totalInvoices ?? 0;
    const totalProfit = profitDoc?.totalProfit ?? 0;

    res.json({
      totalSales,
      totalProfit,
      totalInvoices,
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

export default router;
