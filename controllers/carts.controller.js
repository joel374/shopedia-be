const db = require("../models");
const { Cart } = db;
const { Op, QueryTypes } = require("sequelize");
const logger = require("../lib/logger");
const { productWithDetails, productWithImages } = require("../lib/queryIncludes");
const { sanitizeInput } = require("../lib/helpers");

/**
 * Calculate total stock from Total_Stocks array
 */
const calculateTotalStock = (totalStocks) => {
  if (!totalStocks || !Array.isArray(totalStocks)) return 0;
  return totalStocks.reduce((sum, stock) => sum + Number(stock.stock || 0), 0);
};

/**
 * Standard cart include configuration
 */
const cartWithProduct = () => ({
  model: db.Product,
  include: [
    { model: db.Image_Url },
    { model: db.Total_Stock },
  ],
});

const cartsController = {
  addToCart: async (req, res) => {
    try {
      const { ProductId, quantity, note } = req.body;

      const findProductinCart = await Cart.findOne({
        where: {
          ProductId,
          UserId: req.user.id,
        },
        include: [cartWithProduct()],
      });

      const findProductById = await db.Product.findByPk(ProductId, {
        include: [
          { model: db.Image_Url },
          { model: db.Total_Stock },
        ],
      });

      if (!findProductById) {
        return res.status(404).json({
          message: "Product not found",
        });
      }

      const totalStock = calculateTotalStock(findProductById.Total_Stocks);

      if (totalStock === 0) {
        return res.status(400).json({
          message: "Insufficient product stock",
        });
      }

      if (!findProductinCart && quantity > totalStock) {
        return res.status(400).json({
          message: "Insufficient product stock",
        });
      }

      if (!findProductinCart) {
        const addProductToCart = await Cart.create({
          UserId: req.user.id,
          ProductId: ProductId,
          note: sanitizeInput(note),
          quantity: quantity,
        });

        const findCart = await Cart.findByPk(addProductToCart.id, {
          include: [cartWithProduct()],
        });

        return res.status(201).json({
          message: "Product added to cart",
          data: findCart,
        });
      }

      const cartTotalStock = calculateTotalStock(findProductinCart.Product.Total_Stocks);
      const cartItemQuantity = findProductinCart.quantity;

      if (cartTotalStock === 0 || cartTotalStock < quantity) {
        return res.status(400).json({
          message: "Insufficient product stock",
        });
      }

      if (cartTotalStock === 0 || cartTotalStock < cartItemQuantity + quantity) {
        return res.status(400).json({
          message: "Insufficient product stock",
        });
      }

      // If product already in cart, update quantity
      await Cart.update(
        {
          quantity: cartItemQuantity + quantity,
          note: sanitizeInput(note),
        },
        {
          where: {
            id: findProductinCart.id,
            UserId: req.user.id,
          },
        }
      );

      const updatedCart = await Cart.findByPk(findProductinCart.id, {
        include: [cartWithProduct()],
      });

      return res.status(200).json({
        message: "Cart updated",
        data: updatedCart,
      });
    } catch (err) {
      logger.error("addToCart error:", err);
      return res.status(500).json({
        message: "Server error",
      });
    }
  },

  addToExistingCart: async (req, res) => {
    try {
      const { ProductId } = req.params;
      const { quantity, note } = req.body;

      const findProductinCart = await Cart.findOne({
        where: {
          ProductId: ProductId,
          UserId: req.user.id,
        },
        include: [cartWithProduct()],
      });

      if (!findProductinCart) {
        return res.status(404).json({
          message: "Product not in cart",
        });
      }

      const totalStockCart = calculateTotalStock(findProductinCart.Product.Total_Stocks);
      const newQuantity = quantity || 1;

      if (findProductinCart.quantity + newQuantity > totalStockCart) {
        return res.status(400).json({
          message: "Insufficient product stock",
        });
      }

      await Cart.update(
        {
          quantity: findProductinCart.quantity + newQuantity,
          note: sanitizeInput(note),
        },
        {
          where: {
            id: findProductinCart.id,
            UserId: req.user.id,
          },
        }
      );

      const findCart = await Cart.findByPk(findProductinCart.id, {
        include: [cartWithProduct()],
      });

      return res.status(200).json({
        message: "Cart item added",
        data: findCart,
      });
    } catch (err) {
      logger.error("addToExistingCart error:", err);
      return res.status(500).json({
        message: "Server error",
      });
    }
  },

  ShowAllMyCartItems: async (req, res) => {
    try {
      // Use parameterized query instead of string interpolation
      const getSelectedCart = await db.sequelize.query(
        `SELECT 
          SUM(stock) as TotalStock, 
          ts.ProductId, 
          c.id as CartId, 
          c.is_checked, 
          c.UserId 
        FROM Total_Stocks ts
        JOIN Carts c ON c.ProductId = ts.ProductId
        GROUP BY c.id
        HAVING TotalStock > 0 AND c.UserId = :userId`,
        {
          replacements: { userId: req.user.id },
          type: QueryTypes.SELECT,
        }
      );

      const cartChecked = getSelectedCart.map((val) => val.is_checked);

      const getAllMyCartItems = await Cart.findAll({
        where: {
          UserId: req.user.id,
        },
        include: [cartWithProduct()],
        order: [["createdAt", "DESC"]],
      });

      const checkedDataCount = await Cart.count({
        where: {
          UserId: req.user.id,
          is_checked: true,
        },
      });

      return res.status(200).json({
        message: "showMyItemCart",
        data: getAllMyCartItems,
        cartChecked: cartChecked,
        checkedDataCount: checkedDataCount,
      });
    } catch (err) {
      logger.error("ShowAllMyCartItems error:", err);
      return res.status(500).json({
        message: "Server error",
      });
    }
  },

  findCartByProductId: async (req, res) => {
    try {
      const { ProductId } = req.params;

      const findProductinCart = await Cart.findOne({
        where: {
          ProductId,
          UserId: req.user.id,
        },
        include: [cartWithProduct()],
      });

      return res.status(200).json({
        message: "Cart item found",
        data: findProductinCart,
      });
    } catch (err) {
      logger.error("findCartByProductId error:", err);
      return res.status(500).json({
        message: "Server error",
      });
    }
  },

  incrementCartItems: async (req, res) => {
    try {
      const { id } = req.params;

      const findCartByid = await Cart.findByPk(id, {
        include: [cartWithProduct()],
      });

      if (!findCartByid) {
        return res.status(404).json({
          message: "Cart item not found",
        });
      }

      const totalStockCart = calculateTotalStock(findCartByid.Product.Total_Stocks);

      if (findCartByid.quantity + 1 > totalStockCart) {
        return res.status(400).json({
          message: "Insufficient product stock",
        });
      }

      await Cart.update(
        { quantity: findCartByid.quantity + 1 },
        {
          where: {
            id: findCartByid.id,
            UserId: req.user.id,
          },
        }
      );

      const findCart = await Cart.findByPk(id, {
        include: [cartWithProduct()],
      });

      return res.status(200).json({
        message: "Increment quantity",
        data: findCart,
      });
    } catch (err) {
      logger.error("incrementCartItems error:", err);
      return res.status(500).json({
        message: "Server error",
      });
    }
  },

  decrementCartItems: async (req, res) => {
    try {
      const { id } = req.params;

      const findCartByid = await Cart.findByPk(id);

      if (!findCartByid) {
        return res.status(404).json({
          message: "Cart item not found",
        });
      }

      if (findCartByid.quantity <= 1) {
        return res.status(200).json({
          message: "Cannot decrement",
        });
      }

      await Cart.update(
        { quantity: findCartByid.quantity - 1 },
        {
          where: {
            id: findCartByid.id,
            UserId: req.user.id,
          },
        }
      );

      const findCart = await Cart.findByPk(id, {
        include: [cartWithProduct()],
      });

      return res.status(200).json({
        message: "Decrement quantity",
        data: findCart,
      });
    } catch (err) {
      logger.error("decrementCartItems error:", err);
      return res.status(500).json({
        message: "Server error",
      });
    }
  },

  deleteProductFromCart: async (req, res) => {
    try {
      const { id } = req.params;

      await Cart.destroy({
        where: {
          id: id,
          UserId: req.user.id,
        },
      });

      return res.status(200).json({
        message: "Deleted item from cart",
      });
    } catch (err) {
      logger.error("deleteProductFromCart error:", err);
      return res.status(500).json({
        message: "Server error",
      });
    }
  },

  deleteAllCartItems: async (req, res) => {
    try {
      await Cart.destroy({
        where: {
          UserId: req.user.id,
          is_checked: true,
        },
      });

      return res.status(200).json({
        message: "Deleted All Items From Cart",
      });
    } catch (err) {
      logger.error("deleteAllCartItems error:", err);
      return res.status(500).json({
        message: "Server error",
      });
    }
  },

  checkCartItems: async (req, res) => {
    try {
      const { id } = req.params;

      const findCartByid = await Cart.findByPk(id);

      if (!findCartByid) {
        return res.status(404).json({
          message: "Cart item not found",
        });
      }

      const newCheckedStatus = !findCartByid.is_checked;

      await Cart.update(
        { is_checked: newCheckedStatus },
        {
          where: {
            id: findCartByid.id,
            UserId: req.user.id,
          },
        }
      );

      const updatedCart = await Cart.findByPk(id, {
        include: [
          {
            model: db.Product,
            include: [{ model: db.Image_Url }],
          },
        ],
      });

      return res.status(200).json({
        message: newCheckedStatus ? "Cart Item Checked" : "Cart Item Unchecked",
        data: updatedCart,
      });
    } catch (err) {
      logger.error("checkCartItems error:", err);
      return res.status(500).json({
        message: "Server error",
      });
    }
  },

  checkAllCartItems: async (req, res) => {
    try {
      // Use parameterized query
      const getSelectedCart = await db.sequelize.query(
        `SELECT 
          SUM(stock) as TotalStock, 
          ts.ProductId, 
          c.id as CartId, 
          c.is_checked, 
          c.UserId 
        FROM Total_Stocks ts
        JOIN Carts c ON c.ProductId = ts.ProductId
        GROUP BY c.id
        HAVING TotalStock > 0 AND c.UserId = :userId`,
        {
          replacements: { userId: req.user.id },
          type: QueryTypes.SELECT,
        }
      );

      const cartIdArr = getSelectedCart.map((val) => val.CartId);
      const cartChecked = getSelectedCart.map((val) => val.is_checked);

      // If all are checked, uncheck all. Otherwise, check all.
      const newCheckedStatus = cartChecked.includes(0);

      await Cart.update(
        { is_checked: newCheckedStatus },
        {
          where: {
            id: { [Op.in]: cartIdArr },
            UserId: req.user.id,
          },
        }
      );

      const updatedCarts = await Cart.findAll({
        where: {
          id: { [Op.in]: cartIdArr },
          UserId: req.user.id,
        },
        include: [
          {
            model: db.Product,
            include: [{ model: db.Image_Url }],
          },
        ],
      });

      return res.status(200).json({
        message: newCheckedStatus ? "All Cart Items Checked" : "All Cart Items Unchecked",
        data: updatedCarts,
      });
    } catch (err) {
      logger.error("checkAllCartItems error:", err);
      return res.status(500).json({
        message: "Server error",
      });
    }
  },

  getTotalPrice: async (req, res) => {
    try {
      const { id } = req.user;

      // Use parameterized query
      const getTotalPrice = await db.sequelize.query(
        `SELECT 
          SUM(p.price * c.quantity) as totalPrice, 
          SUM(c.quantity) as totalQuantity 
        FROM Carts c
        JOIN Products p ON c.ProductId = p.id
        WHERE c.is_checked = :isChecked AND c.UserId = :userId`,
        {
          replacements: { isChecked: true, userId: id },
          type: QueryTypes.SELECT,
        }
      );

      const totalPrice = getTotalPrice[0] || { totalPrice: 0, totalQuantity: 0 };

      return res.status(200).json({
        message: "Get Cart Total",
        data: totalPrice,
      });
    } catch (err) {
      logger.error("getTotalPrice error:", err);
      return res.status(500).json({
        message: "Server error",
      });
    }
  },

  addCartNote: async (req, res) => {
    try {
      const { id } = req.params;
      const { note } = req.body;

      await Cart.update(
        { note: sanitizeInput(note) },
        {
          where: {
            id: id,
            UserId: req.user.id,
          },
        }
      );

      const updateCartNote = await Cart.findByPk(id);

      return res.status(200).json({
        message: "Cart note updated",
        data: updateCartNote,
      });
    } catch (err) {
      logger.error("addCartNote error:", err);
      return res.status(500).json({
        message: "Server error",
      });
    }
  },
};

module.exports = cartsController;
