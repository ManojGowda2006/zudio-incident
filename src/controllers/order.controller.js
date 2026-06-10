const pool = require('../db')

// get all orders for the logged in user
const getOrderHistory = async (req, res) => {
  try {
    const userId = req.user.userId
    const offset = parseInt(req.query.offset || '0', 10)

    const historyResult = await pool.query(
      `SELECT o.id AS order_id, o.total_amount, o.discount, o.shipping_address, o.status, o.created_at,
              oi.id AS order_item_id, oi.quantity, oi.unit_price AS unit_price_at_purchase,
              p.name AS product_name, p.image_url
       FROM orders o
       JOIN order_items oi ON oi.order_id = o.id
       JOIN products p ON p.id = oi.product_id
       WHERE o.user_id = $1
       ORDER BY o.created_at DESC
       LIMIT 20 OFFSET $2`,
      [userId, offset]
    )

    const orderMap = new Map()

    for (const row of historyResult.rows) {
      if (!orderMap.has(row.order_id)) {
        orderMap.set(row.order_id, {
          id: row.order_id,
          total_amount: row.total_amount,
          discount: row.discount,
          shipping_address: row.shipping_address,
          status: row.status,
          created_at: row.created_at,
          items: [],
        })
      }

      orderMap.get(row.order_id).items.push({
        id: row.order_item_id,
        quantity: row.quantity,
        unit_price_at_purchase: row.unit_price_at_purchase,
        product: {
          name: row.product_name,
          image_url: row.image_url,
        },
      })
    }

    res.json({ orders: [...orderMap.values()] })
  } catch (err) {
    console.error('getOrderHistory error:', err.message)
    res.status(500).json({ error: 'Failed to fetch order history' })
  }
}

// update order status — admin only
const updateOrderStatus = async (req, res) => {
  try {
    const { id } = req.params
    const { status } = req.body

    const validStatuses = ['pending', 'confirmed', 'shipped', 'delivered', 'cancelled']
    if (!validStatuses.includes(status)) {
      return res.status(400).json({ error: 'Invalid status value' })
    }

    const result = await pool.query(
      'UPDATE orders SET status = $1, updated_at = NOW() WHERE id = $2 RETURNING *',
      [status, id]
    )

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Order not found' })
    }

    res.json({ message: 'Order status updated', order: result.rows[0] })
  } catch (err) {
    console.error('updateOrderStatus error:', err.message)
    res.status(500).json({ error: 'Failed to update order status' })
  }
}

module.exports = { getOrderHistory, updateOrderStatus }
