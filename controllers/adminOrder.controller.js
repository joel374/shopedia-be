const db = require("../models");
const emailer = require("../lib/emailer");
const fs = require("fs");
const path = require("path");
const handlebars = require("handlebars");
const { Op } = require("sequelize");
const moment = require("moment");
const schedule = require("node-schedule");
const logger = require("../lib/logger");
const { calcDistance, isStockIncreased, sanitizeInput, parsePagination } = require("../lib/helpers");

/**
 * Get admin transaction includes
 */
const getAdminTransactionIncludes = () => [
  { model: db.User },
  { model: db.Order_status },
  { model: db.Payment_status },
  { model: db.Warehouse },
];

/**
 * Build dynamic filter for transactions
 */
const buildTransactionFilter = (query) => {
  const { PaymentStatusId, OrderStatusId, WarehouseId, payment_method, transaction_name } = query;
  const where = {};

  if (transaction_name) {
    where.transaction_name = { [Op.like]: `%${sanitizeInput(transaction_name)}%` };
  }

  if (Number(PaymentStatusId)) where.PaymentStatusId = Number(PaymentStatusId);
  if (Number(OrderStatusId)) where.OrderStatusId = Number(OrderStatusId);
  if (Number(WarehouseId)) where.WarehouseId = Number(WarehouseId);
  if (payment_method) where.payment_method = sanitizeInput(payment_method);

  return where;
};

/**
 * Batch fetch stock data for multiple products
 */
const batchFetchStock = async (productIds, warehouseId) => {
  const stocks = await db.Total_Stock.findAll({
    where: {
      ProductId: { [Op.in]: productIds },
      WarehouseId: warehouseId,
    },
  });

  const stockMap = new Map();
  stocks.forEach(stock => {
    stockMap.set(stock.ProductId, stock.stock);
  });

  return stockMap;
};

/**
 * Batch update stock data
 */
const batchUpdateStock = async (updates, warehouseId, transaction = null) => {
  const promises = updates.map(({ productId, newStock }) =>
    db.Total_Stock.update(
      { stock: newStock },
      { 
        where: { ProductId: productId, WarehouseId: warehouseId },
        transaction 
      }
    )
  );
  await Promise.all(promises);
};

/**
 * Create journal entries in batch
 */
const batchCreateJournals = async (entries, transaction = null) => {
  for (const entry of entries) {
    const journal = await db.Type_Journal.create({
      name: entry.name,
      type: isStockIncreased(entry.stockBefore, entry.stockAfter),
      stock_after: entry.stockAfter,
      ProductId: entry.productId,
    }, { transaction });

    await db.Journal.create({
      stock_before: entry.stockBefore,
      stock_after: entry.stockAfter,
      ProductId: entry.productId,
      TypeJournalId: journal.id,
    }, { transaction });
  }
};

/**
 * Find closest warehouse using Haversine distance
 */
const findClosestWarehouses = async (sourceWarehouse, excludeId) => {
  const warehouses = await db.Warehouse.findAll({
    where: {
      id: { [Op.ne]: excludeId },
    },
  });

  return warehouses
    .map(wh => ({
      warehouse: wh,
      distance: calcDistance(
        sourceWarehouse.latitude,
        sourceWarehouse.longitude,
        wh.latitude,
        wh.longitude
      ),
    }))
    .sort((a, b) => a.distance - b.distance);
};

const adminOrderController = {
  waitingConfirmation: async (req, res) => {
    try {
      const { _limit, _page, _sortBy, _sortDir, offset } = parsePagination(req.query);
      const { username = "" } = req.query;

      const transactionFilter = buildTransactionFilter(req.query);
      
      let userFilter = {};
      if (username) {
        userFilter = {
          username: { [Op.like]: `%${sanitizeInput(username)}%` },
        };
      }

      const response = await db.Transaction.findAndCountAll({
        limit: _limit,
        offset: offset,
        order: [[_sortBy, _sortDir]],
        include: [
          {
            model: db.User,
            where: Object.keys(userFilter).length > 0 ? userFilter : undefined,
            required: Object.keys(userFilter).length > 0,
          },
          { model: db.Order_status },
          { model: db.Payment_status },
          { model: db.Warehouse },
        ],
        where: transactionFilter,
        distinct: true,
      });

      return res.status(200).json({
        message: "Waiting Confirmation",
        data: response.rows,
        dataCount: response.count,
      });
    } catch (error) {
      logger.error("waitingConfirmation error:", error);
      return res.status(500).json({
        message: "Server Error",
      });
    }
  },

  findOrderStatus: async (req, res) => {
    try {
      const response = await db.Order_status.findAll();
      return res.status(200).json({
        message: "Find all order status",
        data: response,
      });
    } catch (error) {
      logger.error("findOrderStatus error:", error);
      return res.status(500).json({
        message: "Server Error",
      });
    }
  },

  findPaymentStatus: async (req, res) => {
    try {
      const response = await db.Payment_status.findAll();
      return res.status(200).json({
        message: "Find all payment status",
        data: response,
      });
    } catch (error) {
      logger.error("findPaymentStatus error:", error);
      return res.status(500).json({
        message: "Server Error",
      });
    }
  },

  findWarehouse: async (req, res) => {
    try {
      const response = await db.Warehouse.findAll();
      return res.status(200).json({
        message: "Find all warehouse",
        data: response,
      });
    } catch (error) {
      logger.error("findWarehouse error:", error);
      return res.status(500).json({
        message: "Server Error",
      });
    }
  },

  approvePayment: async (req, res) => {
    const dbTransaction = await db.sequelize.transaction();

    try {
      const { id } = req.params;

      const findTransaction = await db.Transaction.findOne({
        include: [{ model: db.Warehouse }],
        where: { id },
        transaction: dbTransaction,
      });

      if (!findTransaction) {
        await dbTransaction.rollback();
        return res.status(400).json({ message: "Transaction not found" });
      }

      if (!findTransaction.payment_proof) {
        await dbTransaction.rollback();
        return res.status(400).json({ message: "Payment Proof not found" });
      }

      // Update transaction status
      await db.Transaction.update(
        { OrderStatusId: 2, PaymentStatusId: 3 },
        { where: { id }, transaction: dbTransaction }
      );

      // Find all transaction items
      const findItems = await db.TransactionItem.findAll({
        where: { TransactionId: id },
        transaction: dbTransaction,
      });

      const productIds = findItems.map(item => item.ProductId);
      const quantities = findItems.map(item => item.quantity);

      // Batch fetch current stock (fixes N+1 problem)
      const currentStockMap = await batchFetchStock(productIds, findTransaction.WarehouseId);

      // Check which products need mutation (insufficient stock)
      const needsMutation = [];
      const stockDifference = [];

      productIds.forEach((productId, index) => {
        const currentStock = currentStockMap.get(productId) || 0;
        const neededQty = quantities[index];
        const remaining = currentStock - neededQty;

        if (remaining < 0) {
          needsMutation.push({
            productId,
            quantity: quantities[index],
            deficit: Math.abs(remaining),
          });
          stockDifference.push(Math.abs(remaining));
        }
      });

      // If mutation needed, find closest warehouse
      if (needsMutation.length > 0) {
        const closestWarehouses = await findClosestWarehouses(
          findTransaction.Warehouse,
          findTransaction.WarehouseId
        );

        if (closestWarehouses.length === 0) {
          await dbTransaction.rollback();
          return res.status(400).json({ message: "No other warehouses available" });
        }

        const closestWarehouse = closestWarehouses[0].warehouse;

        // Check stock in closest warehouse
        const closestStockMap = await batchFetchStock(
          needsMutation.map(m => m.productId),
          closestWarehouse.id
        );

        // Validate sufficient stock in closest warehouse
        for (const item of needsMutation) {
          const availableStock = closestStockMap.get(item.productId) || 0;
          if (availableStock < item.deficit) {
            await dbTransaction.rollback();
            return res.status(400).json({
              message: `Warehouse ${closestWarehouse.warehouse_name} out of stock for product`,
            });
          }
        }

        // Process mutations
        const journalEntries = [];

        for (const item of needsMutation) {
          const closestStock = closestStockMap.get(item.productId) || 0;
          const newClosestStock = closestStock - item.deficit;
          const currentStock = currentStockMap.get(item.productId) || 0;
          const newCurrentStock = currentStock + item.deficit;

          // Create mutation record
          await db.Mutation.create({
            from_warehouse: findTransaction.WarehouseId,
            to_warehouse: closestWarehouse.id,
            quantity: item.deficit,
            mutation_status: "Approve",
            ProductId: item.productId,
            TransactionId: id,
          }, { transaction: dbTransaction });

          // Update closest warehouse stock
          await db.Total_Stock.update(
            { stock: newClosestStock },
            {
              where: {
                WarehouseId: closestWarehouse.id,
                ProductId: item.productId,
              },
              transaction: dbTransaction,
            }
          );

          // Update current warehouse stock
          await db.Total_Stock.update(
            { stock: newCurrentStock },
            {
              where: {
                WarehouseId: findTransaction.WarehouseId,
                ProductId: item.productId,
              },
              transaction: dbTransaction,
            }
          );

          // Prepare journal entries
          journalEntries.push({
            name: "Mutation Stock",
            stockBefore: closestStock,
            stockAfter: newClosestStock,
            productId: item.productId,
          });

          journalEntries.push({
            name: "Mutation Stock",
            stockBefore: currentStock,
            stockAfter: newCurrentStock,
            productId: item.productId,
          });

          // Update the map for final deduction
          currentStockMap.set(item.productId, newCurrentStock);
        }

        await batchCreateJournals(journalEntries, dbTransaction);
      }

      // Final stock deduction
      const finalJournalEntries = [];

      for (let i = 0; i < productIds.length; i++) {
        const productId = productIds[i];
        const quantity = quantities[i];
        const currentStock = currentStockMap.get(productId) || 0;
        const newStock = currentStock - quantity;

        await db.Total_Stock.update(
          { stock: newStock },
          {
            where: {
              ProductId: productId,
              WarehouseId: findTransaction.WarehouseId,
            },
            transaction: dbTransaction,
          }
        );

        finalJournalEntries.push({
          name: "Order Stock",
          stockBefore: currentStock,
          stockAfter: newStock,
          productId: productId,
        });
      }

      await batchCreateJournals(finalJournalEntries, dbTransaction);

      await dbTransaction.commit();

      // Fetch approved transaction for email
      const findApprovedTransaction = await db.Transaction.findOne({
        where: { id },
        include: [{ model: db.User }, { model: db.Warehouse }],
      });

      // Send email
      const totalBill = findApprovedTransaction.total_price;
      const paymentDate = moment(findApprovedTransaction.payment_date).format(
        "dddd, DD MMMM YYYY, HH:mm:ss"
      );
      const transactionLink = `${process.env.DOMAIN_NAME}/transaction-list`;

      try {
        const rawHTML = fs.readFileSync(
          path.resolve(__dirname, ".././templates/approvePayment.html"),
          "utf-8"
        );

        const compiledHTML = handlebars.compile(rawHTML);
        const htmlResult = compiledHTML({
          username: findApprovedTransaction.User.username,
          totalBill: totalBill.toLocaleString(),
          paymentMethod: findApprovedTransaction.payment_method,
          dateAndTime: `${paymentDate} WIB`,
          transactionListLink: transactionLink,
          shopediaLink: process.env.DOMAIN_NAME,
        });

        await emailer({
          to: findApprovedTransaction.User.email,
          html: htmlResult,
          subject: "Payment Verified",
          text: "Thank You",
        });
      } catch (emailError) {
        logger.error("Email sending failed:", emailError);
        // Don't fail the request if email fails
      }

      return res.status(200).json({
        message: "Payment Approved",
        data: findApprovedTransaction,
      });
    } catch (error) {
      await dbTransaction.rollback();
      logger.error("approvePayment error:", error);
      return res.status(500).json({
        message: "Server Error",
      });
    }
  },

  rejectPayment: async (req, res) => {
    try {
      const { id } = req.params;
      const { message } = req.body;

      const findTransaction = await db.Transaction.findOne({
        where: { id },
        include: [{ model: db.User }],
      });

      if (!findTransaction) {
        return res.status(400).json({
          message: "Transaction not found",
        });
      }

      await db.Transaction.update(
        {
          PaymentStatusId: 1,
          is_paid: false, // Fixed typo: was "fasle"
        },
        { where: { id } }
      );

      const uploadLink = `${process.env.DOMAIN_NAME}/payment/thank-you/shopedia/${findTransaction.transaction_name}`;

      try {
        const rawHTML = fs.readFileSync(
          path.resolve(__dirname, ".././templates/rejectTransaction.html"),
          "utf-8"
        );

        const compiledHTML = handlebars.compile(rawHTML);
        const htmlResult = compiledHTML({
          username: findTransaction.User.username,
          uploadLink,
          message: sanitizeInput(message),
        });

        await emailer({
          to: findTransaction.User.email,
          html: htmlResult,
          subject: "Reject Payment",
          text: "Please reupload your payment proof",
        });
      } catch (emailError) {
        logger.error("Email sending failed:", emailError);
      }

      return res.status(200).json({
        message: "Payment Rejected",
        data: findTransaction,
      });
    } catch (error) {
      logger.error("rejectPayment error:", error);
      return res.status(500).json({
        message: "Server Error",
      });
    }
  },

  sendOrder: async (req, res) => {
    try {
      const { id } = req.params;

      const findTransaction = await db.Transaction.findOne({
        where: { id },
        include: [{ model: db.User }],
      });

      if (!findTransaction) {
        return res.status(400).json({
          message: "Transaction not found",
        });
      }

      await db.Transaction.update(
        { OrderStatusId: 3 },
        { where: { id } }
      );

      // Schedule auto-completion after 7 days
      const dueDateConfirm = moment()
        .add(7, "days")
        .format("YYYY-MM-DD HH:mm:ss");

      schedule.scheduleJob(
        new Date(dueDateConfirm),
        async () => {
          try {
            await db.Transaction.update(
              { OrderStatusId: 5 },
              { where: { id } }
            );
          } catch (err) {
            logger.error("Scheduled job failed:", err);
          }
        }
      );

      try {
        const rawHTML = fs.readFileSync(
          path.resolve(__dirname, ".././templates/orderSend.html"),
          "utf-8"
        );

        const compiledHTML = handlebars.compile(rawHTML);
        const htmlResult = compiledHTML({
          username: findTransaction.User.username,
          shopediaLink: process.env.DOMAIN_NAME,
        });

        await emailer({
          to: findTransaction.User.email,
          html: htmlResult,
          subject: "Order Send",
          text: "Your order has been sent",
        });
      } catch (emailError) {
        logger.error("Email sending failed:", emailError);
      }

      return res.status(200).json({
        message: "Order Send",
      });
    } catch (error) {
      logger.error("sendOrder error:", error);
      return res.status(500).json({
        message: "Server Error",
      });
    }
  },

  cancelOrder: async (req, res) => {
    const dbTransaction = await db.sequelize.transaction();

    try {
      const { id } = req.params;

      const findTransaction = await db.Transaction.findOne({
        where: {
          id,
          OrderStatusId: 2,
        },
        include: [{ model: db.TransactionItem }, { model: db.User }],
        transaction: dbTransaction,
      });

      if (!findTransaction) {
        await dbTransaction.rollback();
        return res.status(400).json({
          message: "Transaction invalid",
        });
      }

      await db.Transaction.update(
        { OrderStatusId: 6 },
        { where: { id }, transaction: dbTransaction }
      );

      const productIds = findTransaction.TransactionItems.map(item => item.ProductId);
      const quantities = findTransaction.TransactionItems.map(item => item.quantity);

      // Batch fetch current stock
      const currentStockMap = await batchFetchStock(productIds, findTransaction.WarehouseId);

      // Prepare stock returns and journal entries
      const journalEntries = [];

      for (let i = 0; i < productIds.length; i++) {
        const productId = productIds[i];
        const quantity = quantities[i];
        const currentStock = currentStockMap.get(productId) || 0;
        const newStock = currentStock + quantity;

        await db.Total_Stock.update(
          { stock: newStock },
          {
            where: {
              WarehouseId: findTransaction.WarehouseId,
              ProductId: productId,
            },
            transaction: dbTransaction,
          }
        );

        journalEntries.push({
          name: "Cancel Stock",
          stockBefore: currentStock,
          stockAfter: newStock,
          productId: productId,
        });
      }

      await batchCreateJournals(journalEntries, dbTransaction);

      await dbTransaction.commit();

      // Send email
      try {
        const rawHTML = fs.readFileSync(
          path.resolve(__dirname, ".././templates/orderCancel.html"),
          "utf-8"
        );

        const compiledHTML = handlebars.compile(rawHTML);
        const htmlResult = compiledHTML({
          username: findTransaction.User.username,
          shopediaLink: process.env.DOMAIN_NAME,
        });

        await emailer({
          to: findTransaction.User.email,
          html: htmlResult,
          subject: "Cancel Order",
          text: "Your order has been cancelled",
        });
      } catch (emailError) {
        logger.error("Email sending failed:", emailError);
      }

      return res.status(200).json({
        message: "Order Canceled",
        data: findTransaction,
      });
    } catch (error) {
      await dbTransaction.rollback();
      logger.error("cancelOrder error:", error);
      return res.status(500).json({
        message: "Server Error",
      });
    }
  },

  deliverOrder: async (req, res) => {
    try {
      const { id } = req.params;

      const findTransaction = await db.Transaction.findOne({
        where: {
          id,
          OrderStatusId: 3,
        },
        include: [{ model: db.User }],
      });

      if (!findTransaction) {
        return res.status(400).json({
          message: "Transaction not found",
        });
      }

      await db.Transaction.update(
        { OrderStatusId: 4 },
        { where: { id } }
      );

      try {
        const rawHTML = fs.readFileSync(
          path.resolve(__dirname, ".././templates/orderDelivered.html"),
          "utf-8"
        );

        const compiledHTML = handlebars.compile(rawHTML);
        const htmlResult = compiledHTML({
          username: findTransaction.User.username,
          shopediaLink: process.env.DOMAIN_NAME,
        });

        await emailer({
          to: findTransaction.User.email,
          html: htmlResult,
          subject: "Order Delivered",
          text: "Your order has been delivered",
        });
      } catch (emailError) {
        logger.error("Email sending failed:", emailError);
      }

      return res.status(200).json({
        message: "Order Delivered",
      });
    } catch (error) {
      logger.error("deliverOrder error:", error);
      return res.status(500).json({
        message: "Server Error",
      });
    }
  },
};

module.exports = adminOrderController;
