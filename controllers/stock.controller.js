const db = require("../models");
const { Op } = require("sequelize");
const logger = require("../lib/logger");
const { isStockIncreased, sanitizeInput, parsePagination } = require("../lib/helpers");

const stockController = {
  getAllWarehouse: async (req, res) => {
    try {
      const { _limit, _page, _sortBy, _sortDir, offset } = parsePagination(req.query);
      const { warehouse_name = "" } = req.query;

      const findAdminById = await db.User.findByPk(req.user.id);

      if (!findAdminById || findAdminById.RoleId !== 3) {
        return res.status(403).json({
          success: false,
          message: "User unauthorized",
        });
      }

      const whereClause = {};
      if (warehouse_name) {
        whereClause.warehouse_name = {
          [Op.like]: `%${sanitizeInput(warehouse_name)}%`,
        };
      }

      const response = await db.Warehouse.findAndCountAll({
        limit: _limit,
        offset: offset,
        order: [[_sortBy, _sortDir]],
        include: [{ model: db.User }],
        where: Object.keys(whereClause).length > 0 ? whereClause : undefined,
      });

      return res.status(200).json({
        success: true,
        message: warehouse_name ? "Find Warehouse By Name" : "Find All Warehouse",
        data: response.rows,
        dataCount: response.count,
      });
    } catch (error) {
      logger.error("getAllWarehouse error:", error);
      return res.status(500).json({
        success: false,
        message: "Server Error",
      });
    }
  },

  getAllStockProductByWarehouse: async (req, res) => {
    try {
      const { _limit, _page, _sortBy, _sortDir, offset } = parsePagination(req.query);
      const { product_name = "", CategoryId = "" } = req.query;
      const { id } = req.params;

      const findAdminById = await db.User.findByPk(req.user.id);

      if (!findAdminById || (findAdminById.RoleId !== 3 && findAdminById.RoleId !== 2)) {
        return res.status(403).json({
          success: false,
          message: "User unauthorized",
        });
      }

      const productWhere = {};
      if (product_name) {
        productWhere.product_name = {
          [Op.like]: `%${sanitizeInput(product_name)}%`,
        };
      }
      if (Number(CategoryId)) {
        productWhere.CategoryId = Number(CategoryId);
      }

      // Determine the correct order configuration
      let orderConfig;
      if (["product_name", "CategoryId", "createdAt"].includes(_sortBy)) {
        orderConfig = [[{ model: db.Product }, _sortBy, _sortDir]];
      } else {
        orderConfig = [[_sortBy, _sortDir]];
      }

      const response = await db.Total_Stock.findAndCountAll({
        limit: _limit,
        offset: offset,
        subQuery: false,
        include: [
          {
            model: db.Product,
            include: [{ model: db.Category }, { model: db.Image_Url }],
            where: Object.keys(productWhere).length > 0 ? productWhere : undefined,
          },
        ],
        order: orderConfig,
        where: {
          WarehouseId: id,
        },
      });

      return res.status(200).json({
        success: true,
        message: "Find All Product Stock",
        data: response.rows,
        dataCount: response.count,
      });
    } catch (error) {
      logger.error("getAllStockProductByWarehouse error:", error);
      return res.status(500).json({
        success: false,
        message: "Server Error",
      });
    }
  },

  editProductStock: async (req, res) => {
    const dbTransaction = await db.sequelize.transaction();

    try {
      const { id } = req.params;
      const { stock } = req.body;

      const findAdminById = await db.User.findByPk(req.user.id);

      if (!findAdminById || (findAdminById.RoleId !== 3 && findAdminById.RoleId !== 2)) {
        await dbTransaction.rollback();
        return res.status(403).json({
          success: false,
          message: "User unauthorized",
        });
      }

      const findBeforeStock = await db.Total_Stock.findByPk(id, { transaction: dbTransaction });

      if (!findBeforeStock) {
        await dbTransaction.rollback();
        return res.status(404).json({
          success: false,
          message: "Stock record not found",
        });
      }

      const stockBefore = findBeforeStock.stock;

      await db.Total_Stock.update(
        { stock: Number(stock) },
        {
          where: { id },
          transaction: dbTransaction,
        }
      );

      const findData = await db.Total_Stock.findByPk(id, { transaction: dbTransaction });
      const stockAfter = findData.stock;

      // Create journal entry
      const journal = await db.Type_Journal.create(
        {
          name: "Update Stock",
          type: isStockIncreased(stockBefore, stockAfter),
          stock_after: stockAfter,
          ProductId: findData.ProductId,
        },
        { transaction: dbTransaction }
      );

      await db.Journal.create(
        {
          stock_before: stockBefore,
          stock_after: stockAfter,
          ProductId: findData.ProductId,
          TypeJournalId: journal.id,
        },
        { transaction: dbTransaction }
      );

      await dbTransaction.commit();

      return res.status(200).json({
        success: true,
        message: "Stock Updated",
        data: findData,
      });
    } catch (error) {
      await dbTransaction.rollback();
      logger.error("editProductStock error:", error);
      return res.status(500).json({
        success: false,
        message: "Server Error",
      });
    }
  },

  deleteStock: async (req, res) => {
    const dbTransaction = await db.sequelize.transaction();

    try {
      const { id } = req.params;

      const findAdminById = await db.User.findByPk(req.user.id);

      if (!findAdminById || (findAdminById.RoleId !== 3 && findAdminById.RoleId !== 2)) {
        await dbTransaction.rollback();
        return res.status(403).json({
          success: false,
          message: "User unauthorized",
        });
      }

      const findBeforeStock = await db.Total_Stock.findByPk(id, { transaction: dbTransaction });

      if (!findBeforeStock) {
        await dbTransaction.rollback();
        return res.status(404).json({
          success: false,
          message: "Stock record not found",
        });
      }

      const stockBefore = findBeforeStock.stock;

      await db.Total_Stock.update(
        { stock: 0 },
        {
          where: { id },
          transaction: dbTransaction,
        }
      );

      const findData = await db.Total_Stock.findByPk(id, { transaction: dbTransaction });

      // Create journal entry
      const journal = await db.Type_Journal.create(
        {
          name: "Delete Stock",
          type: isStockIncreased(stockBefore, 0),
          stock_after: 0,
          ProductId: findData.ProductId,
        },
        { transaction: dbTransaction }
      );

      await db.Journal.create(
        {
          stock_before: stockBefore,
          stock_after: 0,
          ProductId: findData.ProductId,
          TypeJournalId: journal.id,
        },
        { transaction: dbTransaction }
      );

      await dbTransaction.commit();

      return res.status(200).json({
        success: true,
        message: "Stock Deleted",
        data: findData,
      });
    } catch (error) {
      await dbTransaction.rollback();
      logger.error("deleteStock error:", error);
      return res.status(500).json({
        success: false,
        message: "Server Error",
      });
    }
  },

  getAllCategory: async (req, res) => {
    try {
      const response = await db.Category.findAll();

      return res.status(200).json({
        success: true,
        message: "Find All Category",
        data: response,
      });
    } catch (error) {
      logger.error("getAllCategory error:", error);
      return res.status(500).json({
        success: false,
        message: "Server Error",
      });
    }
  },
};

module.exports = stockController;
