const db = require("../models");
const moment = require("moment");
const { Op, QueryTypes } = require("sequelize");
const { Cart, Transaction, TransactionItem } = db;
const logger = require("../lib/logger");
const { 
  productWithDetails, 
  transactionItemWithProduct, 
  fullTransactionDetails 
} = require("../lib/queryIncludes");
const { sanitizeInput, parsePagination } = require("../lib/helpers");

/**
 * Reusable transaction list includes
 */
const getTransactionListIncludes = () => [
  {
    model: TransactionItem,
    include: [
      {
        model: db.Product,
        include: [
          { model: db.Image_Url },
          { model: db.Total_Stock },
        ],
      },
    ],
  },
  { model: db.Order_status },
  { model: db.Address },
];

/**
 * Build transaction IDs query using parameterized queries
 */
const getTransactionIdsByKeywordAndStatus = async (userId, keyword, status) => {
  const sanitizedKeyword = sanitizeInput(keyword || '');
  const sanitizedStatus = sanitizeInput(status || '');
  
  let query = `
    SELECT DISTINCT t.id as TransactionId 
    FROM Transactions t
    JOIN TransactionItems ti ON ti.TransactionId = t.id
    JOIN Products p ON p.id = ti.ProductId
    LEFT JOIN Order_statuses os ON t.OrderStatusId = os.id
    WHERE t.UserId = :userId AND t.is_paid = true
  `;
  
  const replacements = { userId };
  
  if (sanitizedKeyword) {
    query += ` AND (p.product_name LIKE :keyword OR t.transaction_name LIKE :keyword)`;
    replacements.keyword = `%${sanitizedKeyword}%`;
  }
  
  if (sanitizedStatus === 'On Going') {
    query += ` AND t.OrderStatusId IN (1, 2, 3, 4)`;
  } else if (sanitizedStatus) {
    query += ` AND os.order_status_name LIKE :status`;
    replacements.status = `%${sanitizedStatus}%`;
  }
  
  const results = await db.sequelize.query(query, {
    replacements,
    type: QueryTypes.SELECT,
  });
  
  return results.map(r => r.TransactionId);
};

const transactionsController = {
  checkoutCartItems: async (req, res) => {
    try {
      const getCheckedCartItems = await Cart.findAll({
        where: {
          UserId: req.user.id,
          is_checked: true,
        },
        include: [productWithDetails()],
        order: [["createdAt", "DESC"]],
      });

      return res.status(200).json({
        message: "showMyItemCart",
        data: getCheckedCartItems,
      });
    } catch (err) {
      logger.error("checkoutCartItems error:", err);
      return res.status(500).json({
        message: "Server error",
      });
    }
  },

  createNewTransaction: async (req, res) => {
    const transaction = await db.sequelize.transaction();
    
    try {
      const {
        payment_method,
        shipping_fee,
        total_price,
        AddressId,
        courir_duration,
        WarehouseId,
      } = req.body;

      // Get checked cart items using Sequelize ORM (not raw SQL)
      const getCheckedCartItems = await Cart.findAll({
        where: {
          UserId: req.user.id,
          is_checked: true,
        },
        include: [productWithDetails()],
        order: [["createdAt", "DESC"]],
        transaction,
      });

      if (getCheckedCartItems.length === 0) {
        await transaction.rollback();
        return res.status(400).json({
          message: "No items in cart",
        });
      }

      // Use parameterized query for stock check
      const getTotal = await db.sequelize.query(
        `SELECT 
          SUM(ts.stock) as totalStock, 
          p.id as ProductId, 
          p.product_name, 
          c.is_checked, 
          c.UserId, 
          c.quantity 
        FROM Products p
        JOIN Total_Stocks ts ON p.id = ts.ProductId
        JOIN Carts c ON p.id = c.ProductId
        WHERE c.is_checked = :isChecked AND c.UserId = :userId
        GROUP BY c.id`,
        {
          replacements: { isChecked: true, userId: req.user.id },
          type: QueryTypes.SELECT,
          transaction,
        }
      );

      // Validate stock availability
      for (const item of getTotal) {
        if (Number(item.totalStock) < item.quantity) {
          await transaction.rollback();
          return res.status(400).json({
            message: `Insufficient product stock: ${item.product_name}`,
          });
        }
      }

      // Calculate totals
      let totalPrice = 0;
      let totalQuantity = 0;

      const transactionItems = getCheckedCartItems.map((cart) => {
        const qty = cart.quantity;
        totalQuantity += Number(qty);
        totalPrice += cart.Product.price * qty;

        return {
          CartId: cart.id,
          ProductId: cart.ProductId,
          note: cart.note,
          quantity: qty,
          price_per_item: cart.Product.price,
        };
      });

      const payment_date = moment().format("YYYY-MM-DD HH:mm:ss");
      const expDate = moment().add(1, "days").format("YYYY-MM-DD HH:mm:ss");

      // Create transaction
      const createTransactionResult = await Transaction.create({
        total_price: total_price,
        total_quantity: totalQuantity,
        UserId: req.user.id,
        shipping_fee: shipping_fee,
        payment_method: `${sanitizeInput(payment_method)} Virtual Account`,
        payment_expired_date: expDate,
        OrderStatusId: 0,
        PaymentStatusId: 1,
        AddressId: AddressId,
        courir_duration: courir_duration,
        payment_date: payment_date,
        WarehouseId: WarehouseId,
      }, { transaction });

      // Update transaction name
      await Transaction.update(
        { transaction_name: `SPJWCD202212${createTransactionResult.id}` },
        { where: { id: createTransactionResult.id }, transaction }
      );

      // Bulk create transaction items
      await TransactionItem.bulkCreate(
        transactionItems.map((item) => ({
          ...item,
          TransactionId: createTransactionResult.id,
        })),
        { transaction }
      );

      // Delete cart items
      await Cart.destroy({
        where: {
          UserId: req.user.id,
          is_checked: true,
        },
        transaction,
      });

      await transaction.commit();

      // Fetch created transaction
      const findCreatedTransaction = await Transaction.findByPk(
        createTransactionResult.id,
        {
          include: [
            {
              model: TransactionItem,
              include: [{ model: db.Product }],
            },
          ],
        }
      );

      return res.status(201).json({
        message: "Transaction created",
        data: findCreatedTransaction,
      });
    } catch (err) {
      await transaction.rollback();
      logger.error("createNewTransaction error:", err);
      return res.status(500).json({
        message: "Server error",
      });
    }
  },

  getTransactionByTransactionName: async (req, res) => {
    try {
      const { transaction_name } = req.query;

      const findTransactionByTransactionName = await Transaction.findOne({
        where: {
          transaction_name: sanitizeInput(transaction_name),
          UserId: req.user.id,
        },
        include: [
          {
            model: TransactionItem,
            include: [{ model: db.Product }],
          },
          { model: db.Address },
        ],
      });

      return res.status(200).json({
        message: "Get transaction by name",
        data: findTransactionByTransactionName,
      });
    } catch (err) {
      logger.error("getTransactionByTransactionName error:", err);
      return res.status(500).json({
        message: "Server error",
      });
    }
  },

  paymentProofUpload: async (req, res) => {
    try {
      const { transaction_name } = req.params;

      if (req.file) {
        req.body.payment_proof = req.file.filename;
      }

      const { payment_proof } = req.body;

      await Transaction.update(
        {
          payment_proof: payment_proof,
          PaymentStatusId: 2,
          OrderStatusId: 1,
          is_paid: true,
        },
        {
          where: {
            transaction_name: sanitizeInput(transaction_name),
            UserId: req.user.id,
          },
        }
      );

      const findPaymentProof = await Transaction.findOne({
        where: {
          transaction_name: sanitizeInput(transaction_name),
          UserId: req.user.id,
        },
      });

      return res.status(200).json({
        message: "Payment proof uploaded",
        data: findPaymentProof,
      });
    } catch (err) {
      logger.error("paymentProofUpload error:", err);
      return res.status(500).json({
        message: "Server error",
      });
    }
  },

  setPaymentExpired: async (req, res) => {
    try {
      const { transaction_name } = req.params;

      await Transaction.update(
        {
          PaymentStatusId: 4,
          is_paid: null,
        },
        {
          where: {
            transaction_name: sanitizeInput(transaction_name),
            UserId: req.user.id,
          },
        }
      );

      return res.status(200).json({
        message: "Payment expired",
      });
    } catch (err) {
      logger.error("setPaymentExpired error:", err);
      return res.status(500).json({
        message: "Server error",
      });
    }
  },

  getAllMyTransaction: async (req, res) => {
    try {
      const { _sortBy = "id", _sortDir = "ASC" } = req.query;

      const MyTransactionList = await Transaction.findAndCountAll({
        order: [[sanitizeInput(_sortBy), _sortDir === "DESC" ? "DESC" : "ASC"]],
        include: [
          {
            model: TransactionItem,
            include: [
              {
                model: db.Product,
                include: [{ model: db.Image_Url }],
              },
            ],
          },
          { model: db.Order_status },
        ],
        where: {
          UserId: req.user.id,
        },
      });

      return res.status(200).json({
        message: "Get all my transactions",
        data: MyTransactionList.rows,
        dataCount: MyTransactionList.count,
      });
    } catch (err) {
      logger.error("getAllMyTransaction error:", err);
      return res.status(500).json({
        message: "Server error",
      });
    }
  },

  getMyTransactionList: async (req, res) => {
    try {
      const { _limit, _page, _sortBy, _sortDir, offset } = parsePagination(req.query);
      const { status = "", keyword = "" } = req.query;

      let transactionIds = null;
      
      // Use parameterized queries for search
      if (keyword || status) {
        transactionIds = await getTransactionIdsByKeywordAndStatus(
          req.user.id, 
          keyword, 
          status
        );
        
        if (transactionIds.length === 0) {
          return res.status(200).json({
            message: "Get Transaction List",
            data: [],
            dataCount: 0,
          });
        }
      }

      const whereClause = {
        is_paid: true,
        UserId: req.user.id,
      };

      if (transactionIds) {
        whereClause.id = { [Op.in]: transactionIds };
      }

      const MyTransactionList = await Transaction.findAndCountAll({
        limit: _limit,
        offset: offset,
        order: [[_sortBy, _sortDir]],
        include: getTransactionListIncludes(),
        where: whereClause,
        distinct: true,
      });

      return res.status(200).json({
        message: "Get Transaction List",
        data: MyTransactionList.rows,
        dataCount: MyTransactionList.count,
      });
    } catch (err) {
      logger.error("getMyTransactionList error:", err);
      return res.status(500).json({
        message: "Server error",
      });
    }
  },

  getUnpaidTransaction: async (req, res) => {
    try {
      const { _sortBy = "id", _sortDir = "DESC" } = req.query;

      const MyTransactionList = await Transaction.findAndCountAll({
        order: [[sanitizeInput(_sortBy), _sortDir === "DESC" ? "DESC" : "ASC"]],
        include: getTransactionListIncludes(),
        where: {
          is_paid: false,
          UserId: req.user.id,
        },
      });

      return res.status(200).json({
        message: "Get unpaid transactions",
        data: MyTransactionList.rows,
        dataCount: MyTransactionList.count,
      });
    } catch (err) {
      logger.error("getUnpaidTransaction error:", err);
      return res.status(500).json({
        message: "Server error",
      });
    }
  },

  finishTransactionHandler: async (req, res) => {
    try {
      const { transaction_name } = req.params;

      await Transaction.update(
        { OrderStatusId: 5 },
        {
          where: {
            transaction_name: sanitizeInput(transaction_name),
            UserId: req.user.id,
          },
        }
      );

      const MyTransactionList = await Transaction.findAll({
        include: [
          {
            model: TransactionItem,
            include: [
              {
                model: db.Product,
                include: [{ model: db.Image_Url }],
              },
            ],
          },
          { model: db.Order_status },
        ],
        where: {
          UserId: req.user.id,
        },
      });

      return res.status(200).json({
        message: "Order finished",
        data: MyTransactionList,
      });
    } catch (err) {
      logger.error("finishTransactionHandler error:", err);
      return res.status(500).json({
        message: "Server error",
      });
    }
  },

  cancelUnpaidTransactionHandler: async (req, res) => {
    try {
      const { transaction_name } = req.params;

      await Transaction.update(
        {
          OrderStatusId: 0,
          PaymentStatusId: 5,
          is_paid: null,
        },
        {
          where: {
            transaction_name: sanitizeInput(transaction_name),
            UserId: req.user.id,
          },
        }
      );

      return res.status(200).json({
        message: "You have successfully canceled this transaction",
      });
    } catch (err) {
      logger.error("cancelUnpaidTransactionHandler error:", err);
      return res.status(500).json({
        message: "Server error",
      });
    }
  },

  cancelPaidTransactionHandler: async (req, res) => {
    try {
      const { transaction_name } = req.params;

      await Transaction.update(
        {
          OrderStatusId: 6,
          PaymentStatusId: 5,
        },
        {
          where: {
            transaction_name: sanitizeInput(transaction_name),
            UserId: req.user.id,
          },
        }
      );

      const MyTransactionList = await Transaction.findAll({
        include: [
          {
            model: TransactionItem,
            include: [
              {
                model: db.Product,
                include: [{ model: db.Image_Url }],
              },
            ],
          },
          { model: db.Order_status },
        ],
        where: {
          UserId: req.user.id,
        },
      });

      return res.status(200).json({
        message: "You have successfully canceled this transaction",
        data: MyTransactionList,
      });
    } catch (err) {
      logger.error("cancelPaidTransactionHandler error:", err);
      return res.status(500).json({
        message: "Server error",
      });
    }
  },
};

module.exports = transactionsController;
